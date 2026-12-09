"""Live-documentbrug: het werkblad dat open staat in het app-venster, leesbaar en bewerkbaar voor een MCP-client.

Het venster (app.js) stuurt bij elke wijziging een momentopname (push) en haalt elke seconde
bewerkingen op (take). Een MCP-client leest de momentopname (snapshot) en dient bewerkingen in
(submit); submit wacht tot het venster ze toegepast heeft (ack) en geeft dan het resultaat terug.
Alles in het geheugen van de lokale server, niets op schijf.
"""
import itertools
import threading
import time

ALIVE = 5.0          # s: zo lang na de laatste poll geldt een venster als open
OPS = ("set", "insert", "delete", "run", "activate")


def tab_matches(t, q):
    """Tabblad zoeken op code (begin van het id, min. 4 tekens, hoofdletters om het even) of exacte naam."""
    q = str(q or "").strip()
    tid = str(t.get("id") or "").lower()
    return bool(q) and (t.get("name") == q or (len(q) >= 4 and tid.startswith(q.lower())))


class DocBridge:
    def __init__(self):
        self.cv = threading.Condition()
        self.snaps = {}           # venster -> {"active": id, "tabs": [{id, name, groups: [{type, code, out}]}]}
        self.client = None        # venster dat de laatste momentopname stuurde (het 'actieve')
        self.pushed = 0.0
        self.seen = {}            # client -> tijd van laatste poll
        self.ops = []             # wachtende bewerkingen
        self.done = {}            # op-id -> resultaat van het venster
        self.ids = itertools.count(1)

    def _alive(self, client):
        return client is not None and time.time() - self.seen.get(client, 0) < ALIVE

    # --- kant van het venster
    def push(self, client, snap):
        with self.cv:
            self.snaps[client] = snap if isinstance(snap, dict) else {}
            self.client, self.pushed = client, time.time()
            self.seen[client] = time.time()

    def take(self, client):
        with self.cv:
            self.seen[client] = time.time()
            if len(self.seen) > 50:
                self.seen = {c: t for c, t in self.seen.items() if time.time() - t < 60}
                self.snaps = {c: s for c, s in self.snaps.items() if c in self.seen}
            mine = [o for o in self.ops if o["client"] == client]
            self.ops = [o for o in self.ops if o["client"] != client]
            return mine

    def ack(self, op_id, result):
        with self.cv:
            if len(self.done) > 100:     # late bevestigingen van verlopen bewerkingen
                self.done.clear()
            self.done[op_id] = result
            self.cv.notify_all()

    # --- kant van de MCP-client
    def _clients(self):
        """Open vensters, het actieve eerst."""
        cs = [c for c in self.snaps if self._alive(c)]
        cs.sort(key=lambda c: c != self.client)
        return cs

    def snapshot(self):
        """Alle tabbladen van alle open vensters (een tabblad dat in twee vensters staat: één keer)."""
        with self.cv:
            cs = self._clients()
            if not cs:
                return {"open": False, "age": None, "doc": None}
            tabs, ids = [], set()
            for c in cs:
                for t in self.snaps[c].get("tabs") or []:
                    if isinstance(t, dict) and t.get("id") not in ids:
                        ids.add(t.get("id")); tabs.append(t)
            return {"open": True, "age": round(time.time() - self.pushed, 1),
                    "doc": {"active": self.snaps[cs[0]].get("active"), "tabs": tabs}}

    def _target(self, tab):
        cs = self._clients()
        if not tab:
            return cs[0] if cs else None
        for c in cs:
            if any(isinstance(t, dict) and tab_matches(t, tab) for t in self.snaps[c].get("tabs") or []):
                return c
        return None

    def submit(self, op, wait=10.0):
        """Bewerking naar het actieve venster sturen en op het resultaat wachten."""
        if op.get("op") not in OPS:
            return {"ok": False, "error": f"unknown op {op.get('op')!r}"}
        with self.cv:
            if not self._clients():
                return {"ok": False, "error": "no mini-Maple window is open (or it stopped responding)"}
            client = self._target(op.get("tab"))
            if client is None:
                return {"ok": False, "error": f"no open worksheet with code or name {op.get('tab')!r}"}
            op_id = next(self.ids)
            self.ops.append({**op, "id": op_id, "client": client})
            end = time.time() + max(1.0, min(float(wait), 300.0))
            while op_id not in self.done:
                left = end - time.time()
                if left <= 0:
                    self.ops = [o for o in self.ops if o["id"] != op_id]
                    return {"ok": False, "error": "timed out waiting for the mini-Maple window"}
                self.cv.wait(left)
            return self.done.pop(op_id)
