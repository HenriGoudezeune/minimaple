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


class DocBridge:
    def __init__(self):
        self.cv = threading.Condition()
        self.snap = None          # {"active": id, "tabs": [{id, name, groups: [{type, code, out}]}]}
        self.client = None        # venster dat de laatste momentopname stuurde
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
            self.snap, self.client, self.pushed = snap, client, time.time()
            self.seen[client] = time.time()

    def take(self, client):
        with self.cv:
            self.seen[client] = time.time()
            if len(self.seen) > 50:
                self.seen = {c: t for c, t in self.seen.items() if time.time() - t < 60}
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
    def snapshot(self):
        with self.cv:
            return {"open": self._alive(self.client), "age": round(time.time() - self.pushed, 1) if self.pushed else None,
                    "doc": self.snap}

    def submit(self, op, wait=10.0):
        """Bewerking naar het actieve venster sturen en op het resultaat wachten."""
        if op.get("op") not in OPS:
            return {"ok": False, "error": f"unknown op {op.get('op')!r}"}
        with self.cv:
            if not self._alive(self.client):
                return {"ok": False, "error": "no mini-Maple window is open (or it stopped responding)"}
            op_id = next(self.ids)
            self.ops.append({**op, "id": op_id, "client": self.client})
            end = time.time() + max(1.0, min(float(wait), 300.0))
            while op_id not in self.done:
                left = end - time.time()
                if left <= 0:
                    self.ops = [o for o in self.ops if o["id"] != op_id]
                    return {"ok": False, "error": "timed out waiting for the mini-Maple window"}
                self.cv.wait(left)
            return self.done.pop(op_id)
