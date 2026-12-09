"""Opdrachtregel voor het open werkblad van de mini-Maple-app (live-documentbrug). Alleen stdlib.

Elk werkblad toont onderaan in de app een code (bv. 3A80D6); klik erop om ze te kopiëren.

  python -m minimaple.doc list                     open werkbladen (code, naam)
  python -m minimaple.doc get CODE                 alle cellen met nummer, code en uitvoer
  python -m minimaple.doc set CODE N [TEKST]       cel N vervangen (zonder TEKST: van stdin)
  python -m minimaple.doc insert CODE N [TEKST] [--text]
                                                   nieuwe cel op plaats N (--text: tekstblok, markdown)
  python -m minimaple.doc delete CODE N            cel N verwijderen
  python -m minimaple.doc run CODE N [N ...]       cel(len) uitrekenen in het venster, uitvoer tonen
  python -m minimaple.doc show CODE                dat werkblad vooraan zetten

Celnummers beginnen bij 1. CODE mag ook de naam van het tabblad zijn, of '.' voor het actieve tabblad.
Met de app op Windows:  %LOCALAPPDATA%\\Programs\\mini-Maple\\runtime\\python.exe -m minimaple.doc ...
"""
import sys

from . import docclient as D


def _text(args):
    if args:
        return " ".join(args)
    data = sys.stdin.buffer.read()
    return data.decode("utf-8-sig").replace("\r\n", "\n").rstrip("\n")


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if not argv or argv[0] in ("-h", "--help", "help"):
        print(__doc__.strip())
        return 0
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except (AttributeError, ValueError):
        pass
    cmd, rest = argv[0], argv[1:]
    as_text = "--text" in rest
    rest = [a for a in rest if a != "--text"]
    tab = "" if not rest or rest[0] == "." else rest[0]
    try:
        if cmd == "list":
            out = D.doc_list()
        elif cmd == "get":
            out = D.doc_get(tab)
        elif cmd == "show":
            out = D.doc_activate(tab)
        elif cmd in ("set", "insert", "delete", "run") and len(rest) >= 2:
            n = int(rest[1])
            if cmd == "set":
                out = D.doc_set_cell(n, _text(rest[2:]), tab)
            elif cmd == "insert":
                out = D.doc_insert(n, _text(rest[2:]), "text" if as_text else "input", tab)
            elif cmd == "delete":
                out = D.doc_delete(n, tab)
            else:
                out = "\n\n".join(D.doc_run(int(k), tab) for k in rest[1:])
        else:
            print(f"onbekende of onvolledige opdracht: {' '.join(argv)}\n\n{__doc__.strip()}", file=sys.stderr)
            return 2
    except D.DocError as e:
        print(f"fout: {e}", file=sys.stderr)
        return 1
    except ValueError:
        print("fout: celnummer moet een geheel getal zijn", file=sys.stderr)
        return 2
    print(out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
