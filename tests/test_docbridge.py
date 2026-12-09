"""Live-documentbrug: server-endpoints, docclient en mcp_live, met een nagebootst app-venster."""
import json
import threading
import time
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

import pytest


@pytest.fixture
def app(monkeypatch):
    from minimaple.web import server
    monkeypatch.setattr(server, "UI_TOKEN", "ui-tok")
    monkeypatch.setattr(server, "SECRET", "sec-ret")
    monkeypatch.setattr(server, "DOC", server.DocBridge())
    srv = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_address[1]}"
    monkeypatch.setenv("MINIMAPLE_SECRET", "sec-ret")
    monkeypatch.setenv("MINIMAPLE_URL", base)
    yield base
    srv.shutdown()


def call(base, path, body=None, headers=None):
    req = urllib.request.Request(base + path, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", **(headers or {})},
                                 method="GET" if body is None else "POST")
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, None


class FakeWindow:
    """Doet wat app.js doet: momentopname sturen, bewerkingen ophalen, toepassen, bevestigen."""
    UI = {"X-MM-Token": "ui-tok"}

    def __init__(self, base):
        self.base, self.stop = base, False
        self.tabs = [{"id": "t1", "name": "Naamloos 2", "groups": [{"type": "input", "code": "x := 2;", "out": "x := 2"}]}]
        self.push()
        threading.Thread(target=self.loop, daemon=True).start()

    def push(self):
        call(self.base, "/api/doc/push", {"client": "c1", "doc": {"active": "t1", "tabs": self.tabs}}, self.UI)

    def loop(self):
        while not self.stop:
            _, d = call(self.base, "/api/doc/ops?client=c1", headers=self.UI)
            for op in d["ops"]:
                gs, i = self.tabs[0]["groups"], int(op.get("index") or 0)
                if op["op"] == "set":
                    gs[i - 1]["code"] = op["code"]; res = {"ok": True, "tab": "Naamloos 2", "index": i}
                elif op["op"] == "insert":
                    gs.insert(i - 1, {"type": op["type"], "code": op["code"]}); res = {"ok": True, "tab": "Naamloos 2", "index": i}
                elif op["op"] == "run":
                    res = {"ok": True, "index": i, "out": "4", "error": False}
                else:
                    res = {"ok": False, "error": "nope"}
                self.push()
                call(self.base, "/api/doc/ack", {"id": op["id"], "result": res}, self.UI)
            time.sleep(0.05)


def test_auth(app):
    assert call(app, "/api/doc")[0] == 403                                        # geen geheim
    assert call(app, "/api/doc", headers={"X-MM-Secret": "sec-ret", "Origin": "http://evil"})[0] == 403
    assert call(app, "/api/doc/ops?client=c", headers={"X-MM-Token": "fout"})[0] == 403
    assert call(app, "/api/doc/push", {"client": "c", "doc": {}}, {"X-MM-Secret": "sec-ret"})[0] == 403  # MCP mag niet pushen
    assert call(app, "/api/doc/op", {"op": {"op": "set"}}, {"X-MM-Token": "ui-tok"})[0] == 403          # UI mag geen op indienen
    with urllib.request.urlopen(app + "/") as r:
        assert b'name="mm-token" content="ui-tok"' in r.read()


def test_no_window(app):
    from minimaple import docclient
    with pytest.raises(docclient.DocError, match="no mini-Maple window"):
        docclient.doc_get()
    st, d = call(app, "/api/doc/op", {"op": {"op": "set", "index": 1, "code": "y"}}, {"X-MM-Secret": "sec-ret"})
    assert st == 200 and not d["ok"]


def test_roundtrip(app):
    from minimaple import docclient
    w = FakeWindow(app)
    try:
        assert "'Naamloos 2'" in docclient.doc_list()
        got = docclient.doc_get()
        assert "[1] input" in got and "> x := 2;" in got and "= x := 2" in got
        assert "updated" in docclient.doc_set_cell(1, "x := 3;")
        assert w.tabs[0]["groups"][0]["code"] == "x := 3;"
        docclient.doc_insert(2, "# Kop", type="text")
        assert "[2] text" in docclient.doc_get("Naamloos 2")
        assert "4" in docclient.doc_run(1)
        with pytest.raises(docclient.DocError, match="nope"):
            docclient.doc_delete(1)
        with pytest.raises(docclient.DocError, match="no worksheet"):
            docclient.doc_get("bestaat niet")
    finally:
        w.stop = True


def test_mcp_live_protocol(app):
    from minimaple import mcp_live
    r = mcp_live.handle({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}})
    assert r["result"]["serverInfo"]["name"] == "minimaple-live"
    assert mcp_live.handle({"jsonrpc": "2.0", "method": "notifications/initialized"}) is None
    names = {t["name"] for t in mcp_live.handle({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})["result"]["tools"]}
    assert {"doc_get", "doc_set_cell", "doc_insert", "doc_run"} <= names
    w = FakeWindow(app)
    try:
        r = mcp_live.handle({"jsonrpc": "2.0", "id": 3, "method": "tools/call",
                             "params": {"name": "doc_set_cell", "arguments": {"index": "1", "code": "z;"}}})
        assert not r["result"]["isError"] and w.tabs[0]["groups"][0]["code"] == "z;"
    finally:
        w.stop = True


def test_code_routing_two_windows(app):
    """Twee vensters: een bewerking met werkbladcode gaat naar het venster dat dat werkblad heeft."""
    from minimaple import docclient, doc
    w1 = FakeWindow(app)                                   # client c1, tab t1 'Naamloos 2'
    other = {"id": "ab12cd34ef56", "name": "WIMO", "groups": [{"type": "input", "code": "1+1;"}]}
    UI = {"X-MM-Token": "ui-tok"}
    call(app, "/api/doc/push", {"client": "c2", "doc": {"active": other["id"], "tabs": [other]}}, UI)
    got = []

    def win2():
        for _ in range(100):
            _, d = call(app, "/api/doc/ops?client=c2", headers=UI)
            for op in d["ops"]:
                got.append(op)
                call(app, "/api/doc/ack", {"id": op["id"], "result": {"ok": True, "tab": "WIMO", "index": 1}}, UI)
            if got:
                return
            time.sleep(0.05)
    threading.Thread(target=win2, daemon=True).start()
    try:
        lst = docclient.doc_list()
        assert "AB12CD 'WIMO'" in lst and "'Naamloos 2'" in lst
        assert "Worksheet AB12CD 'WIMO'" in docclient.doc_get("ab12cd")       # code, hoofdletters om het even
        docclient.doc_set_cell(1, "2+2;", "AB12CD")
        assert got and got[0]["tab"] == "AB12CD" and got[0]["code"] == "2+2;"
        assert w1.tabs[0]["groups"][0]["code"] == "x := 2;"                 # venster 1 niet aangeraakt
        with pytest.raises(docclient.DocError, match="no open worksheet"):
            docclient.doc_set_cell(1, "x", "FFFF99")
        assert doc.main(["get", "ab12"]) == 0 and doc.main(["get", "zzzz"]) == 1
    finally:
        w1.stop = True
