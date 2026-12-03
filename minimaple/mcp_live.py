"""stdio MCP-server voor het open werkblad van de mini-Maple-app. Alleen stdlib, zodat hij ook draait met de
Python van de geïnstalleerde app:  <app>\\runtime\\python.exe -m minimaple.mcp_live

Tools: zie minimaple/docclient.py (doc_list, doc_get, doc_set_cell, doc_insert, doc_delete, doc_run, doc_activate).
"""
import inspect
import json
import sys

from . import docclient

PROTOCOL = "2025-06-18"
_TYPES = {int: "integer", str: "string"}


def _schema(f):
    props, req = {}, []
    for name, p in inspect.signature(f).parameters.items():
        props[name] = {"type": _TYPES.get(p.annotation, "string")}
        if p.default is inspect.Parameter.empty:
            req.append(name)
        else:
            props[name]["default"] = p.default
    return {"type": "object", "properties": props, "required": req}


TOOLS = {f.__name__: f for f in docclient.TOOLS}
LIST = [{"name": n, "description": inspect.getdoc(f), "inputSchema": _schema(f)} for n, f in TOOLS.items()]


def handle(msg):
    """Eén JSON-RPC-bericht -> antwoord (dict) of None voor notificaties."""
    mid, method, params = msg.get("id"), msg.get("method"), msg.get("params") or {}
    if mid is None:
        return None
    if method == "initialize":
        res = {"protocolVersion": params.get("protocolVersion") or PROTOCOL,
               "capabilities": {"tools": {}},
               "serverInfo": {"name": "minimaple-live", "version": "1"},
               "instructions": "Read and edit the worksheet the user has open in the mini-Maple app. "
                               "Start with doc_get; cells are numbered from 1."}
    elif method == "ping":
        res = {}
    elif method == "tools/list":
        res = {"tools": LIST}
    elif method == "tools/call":
        f = TOOLS.get(params.get("name"))
        if f is None:
            return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32602, "message": "unknown tool"}}
        args = params.get("arguments") or {}
        try:
            sig = inspect.signature(f)
            args = {k: (int(v) if sig.parameters[k].annotation is int else v) for k, v in args.items() if k in sig.parameters}
            res = {"content": [{"type": "text", "text": f(**args)}], "isError": False}
        except (docclient.DocError, TypeError, ValueError) as e:
            res = {"content": [{"type": "text", "text": f"error: {e}"}], "isError": True}
    else:
        return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": f"method not found: {method}"}}
    return {"jsonrpc": "2.0", "id": mid, "result": res}


def main():
    inp = sys.stdin.buffer
    out = sys.stdout.buffer
    for line in inp:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except ValueError:
            resp = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "parse error"}}
        else:
            resp = handle(msg) if isinstance(msg, dict) else None
        if resp is not None:
            out.write(json.dumps(resp).encode() + b"\n")
            out.flush()


if __name__ == "__main__":
    main()
