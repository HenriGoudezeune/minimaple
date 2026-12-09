# mini-Maple

Een kleine, aanpasbare rekenomgeving met Maple-achtige syntax, gebouwd op Python en SymPy.
Eigen implementatie: geen code of bestanden van Maple.

- **Syntax:** `:=`, `;`/`:`, `->`, `proc ... end proc`, `if`/`for`/`while`, `seq`/`add`/`map`, `x$n`, `D(y)(0)`, `<a,b>`/`<a|b>`, `pkg:-f`, `with(pkg)`, `assuming`.
- **Calculus:** `diff`, `int`, `limit`, `sum`, `series`/`taylor`, `solve`/`fsolve`, `dsolve` (ook met beginvoorwaarden en `numeric`), `pdsolve`, `simplify`, `convert`, `evalf`.
- **inttrans:** `laplace`, `invlaplace`, `fourier`, `invfourier`, `fouriercos`, `fouriersin`; DFT/FFT.
- **LinearAlgebra:** `Matrix`, `Vector`, `Determinant`, `MatrixInverse`, `Eigenvalues`, `Eigenvectors`, `LinearSolve`, `SingularValues`, `MatrixExponential`, `JordanForm`, `QRDecomposition`, ...
- **VectorCalculus:** `Gradient`, `Divergence`, `Curl`, `Laplacian`, `Jacobian`, `Hessian`, `LineInt`, `Flux` (cartesisch, cilinder, bol).
- **plots:** `plot`, `plot3d`, `implicitplot`, `fieldplot`, `contourplot`, `spacecurve`, `loglogplot`, `display`, `odeplot`, ...

## Gebruik
```
python -m venv .venv && .venv/bin/pip install sympy numpy scipy matplotlib mpmath mcp
.venv/bin/python -m minimaple                # REPL
.venv/bin/python -m minimaple -e "int(x^2, x=0..1);"
.venv/bin/python -m minimaple.web            # web-UI op 127.0.0.1:8750
.venv/bin/python -m minimaple.mcp_server     # MCP-server (stdio) voor Claude
```
Claude Code: `claude mcp add minimaple -- /pad/naar/.venv/bin/python -m minimaple.mcp_server`

### Live-document: Claude in je open werkblad
De app (vanaf 0.4.0) geeft het werkblad dat open staat door aan een MCP-server, zodat Claude het kan lezen
en bewerken terwijl jij kijkt: `doc_list`, `doc_get`, `doc_set_cell`, `doc_insert`, `doc_delete`,
`doc_run` (rekent een cel uit in jouw venster) en `doc_activate`. Celnummers beginnen bij 1.
`minimaple.mcp_live` heeft alleen de standaardbibliotheek nodig, dus de Python van de app volstaat (Windows):
```
claude mcp add minimaple-live -- "%LOCALAPPDATA%\Programs\mini-Maple\runtime\python.exe" -m minimaple.mcp_live
```
Zonder MCP kan elke Claude-chat (met shell) hetzelfde via de opdrachtregel: elk werkblad toont onderaan
een code (bv. `Claude: 3A80D6`); klik erop, plak de gekopieerde regel in de chat, en Claude gebruikt
`python -m minimaple.doc get|set|insert|delete|run 3A80D6 ...` (`--help` voor alles).
Hij vindt de app via `instance.json` (poort + geheim) in de app-map; alleen lokaal (127.0.0.1), zonder geheim
geen toegang, en een browser (verzoek met Origin) kan niet bewerken. Ontwikkelen: start
`MINIMAPLE_SECRET=iets MINIMAPLE_PORT=18755 python -m minimaple.web` en de MCP met dezelfde twee variabelen.

Tests: `.venv/bin/python -m pytest -q tests`
