"""Client voor de live-documentbrug (/api/doc*) van een draaiende mini-Maple-app. Alleen stdlib.

Vindt de app via instance.json (poort + geheim, geschreven door de launcher) of via de omgevingsvariabelen
MINIMAPLE_URL en MINIMAPLE_SECRET (ontwikkelmodus: `MINIMAPLE_SECRET=... python -m minimaple.web`).
De functies hieronder zijn de MCP-tools; ze geven tekst terug en gooien DocError bij een fout.
"""
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path


class DocError(Exception):
    pass


def _appdir():
    if os.name == "nt":
        return Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "mini-Maple"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "mini-Maple"
    return Path(os.environ.get("XDG_STATE_HOME") or Path.home() / ".local" / "state") / "mini-Maple"


def _conn():
    if os.environ.get("MINIMAPLE_SECRET"):
        port = os.environ.get("MINIMAPLE_PORT", "8750")
        return os.environ.get("MINIMAPLE_URL") or f"http://127.0.0.1:{port}", os.environ["MINIMAPLE_SECRET"]
    try:
        info = json.loads((_appdir() / "instance.json").read_text(encoding="utf-8"))
        return f"http://127.0.0.1:{int(info['port'])}", str(info["secret"])
    except (OSError, ValueError, KeyError, TypeError):
        raise DocError("mini-Maple is not running. Ask the user to open the mini-Maple app.") from None


def _req(path, body=None, timeout=15):
    base, secret = _conn()
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(base + path, data=data, method="GET" if body is None else "POST",
                                 headers={"X-MM-Secret": secret, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        if e.code == 403:
            raise DocError("mini-Maple refused the request (stale instance.json or an older app version "
                           "without the live-document bridge).") from None
        if e.code == 404:
            raise DocError("this mini-Maple version has no live-document bridge; update the app.") from None
        raise DocError(f"mini-Maple answered HTTP {e.code}") from None
    except (urllib.error.URLError, OSError):
        raise DocError("mini-Maple is not running. Ask the user to open the mini-Maple app.") from None


def _doc():
    s = _req("/api/doc")
    if not s.get("doc"):
        raise DocError("no mini-Maple window has connected yet. Ask the user to open (or reload) the app window.")
    if not s.get("open"):
        raise DocError("the mini-Maple window is closed or not responding.")
    return s["doc"]


def _tab(doc, tab):
    tabs = doc.get("tabs") or []
    if not tab:
        tab = doc.get("active")
    for t in tabs:
        if t.get("id") == tab or t.get("name") == tab:
            return t
    raise DocError(f"no tab {tab!r}. Tabs: " + ", ".join(repr(t.get("name")) for t in tabs))


def _op(op, wait=10):
    r = _req("/api/doc/op", {"op": op, "wait": wait}, timeout=wait + 10)
    if not r.get("ok"):
        raise DocError(r.get("error") or "the window rejected the edit")
    return r


def _fmt_cell(i, g):
    lines = [f"[{i}] {g.get('type', 'input')}" + (" (running)" if g.get("busy") else "")]
    if g.get("type") == "text":
        lines += [f"  {l}" for l in (g.get("code") or "").split("\n")]
    else:
        lines += [f"> {l}" for l in (g.get("code") or "").split("\n")]
        if g.get("out"):
            lines += [f"= {l}" for l in g["out"].split("\n")]
    return "\n".join(lines)


# ------------------------------------------------------------------ tools
def doc_list() -> str:
    """List the worksheet tabs open in the user's mini-Maple window (name, id, number of cells, which is active)."""
    doc = _doc()
    out = []
    for t in doc.get("tabs") or []:
        gs = t.get("groups") or []
        mark = " (active)" if t.get("id") == doc.get("active") else ""
        out.append(f"- {t.get('name')!r} id={t.get('id')} cells={len(gs)}{mark}")
    return "Open tabs:\n" + "\n".join(out)


def doc_get(tab: str = "") -> str:
    """Read a worksheet open in the user's mini-Maple window: every cell, numbered from 1, with its type
    (input = Maple code, text = markdown), its code, and for input cells the last output ('= ' lines).
    tab: tab name or id; empty = the tab the user is looking at."""
    doc = _doc()
    t = _tab(doc, tab)
    gs = t.get("groups") or []
    head = f"Tab {t.get('name')!r} (id={t.get('id')}{', active' if t.get('id') == doc.get('active') else ''}), {len(gs)} cells"
    return head + "\n\n" + "\n\n".join(_fmt_cell(i, g) for i, g in enumerate(gs, 1))


def doc_set_cell(index: int, code: str, tab: str = "") -> str:
    """Replace the content of cell `index` (1-based, as numbered by doc_get) in the user's open worksheet.
    The change appears live in the window; it is not evaluated (use doc_run)."""
    r = _op({"op": "set", "index": index, "code": code, "tab": tab})
    return f"cell {r.get('index')} of {r.get('tab')!r} updated"


def doc_insert(index: int, code: str, type: str = "input", tab: str = "") -> str:
    """Insert a new cell so it becomes cell `index` (1-based; use cells+1 to append) in the user's open worksheet.
    type: 'input' (Maple code) or 'text' (markdown: # heading, **bold**, $x^2$)."""
    if type not in ("input", "text"):
        raise DocError("type must be 'input' or 'text'")
    r = _op({"op": "insert", "index": index, "code": code, "type": type, "tab": tab})
    return f"inserted {type} cell {r.get('index')} in {r.get('tab')!r}"


def doc_delete(index: int, tab: str = "") -> str:
    """Delete cell `index` (1-based) from the user's open worksheet. Later cells shift up by one."""
    r = _op({"op": "delete", "index": index, "tab": tab})
    return f"deleted cell {r.get('index')} of {r.get('tab')!r}"


def doc_run(index: int, tab: str = "", timeout: int = 120) -> str:
    """Evaluate input cell `index` (1-based) in the user's window, in that tab's own session (so it sees the
    definitions the user made there), and return its output. The result also appears in the window."""
    r = _op({"op": "run", "index": index, "tab": tab}, wait=max(5, min(int(timeout), 300)))
    return f"[{r.get('index')}] {'error' if r.get('error') else 'ok'}\n{r.get('out') or '(no output)'}"


def doc_activate(tab: str) -> str:
    """Switch the user's window to another tab (by name or id)."""
    r = _op({"op": "activate", "tab": tab})
    return f"tab {r.get('tab')!r} is now active"


TOOLS = [doc_list, doc_get, doc_set_cell, doc_insert, doc_delete, doc_run, doc_activate]
