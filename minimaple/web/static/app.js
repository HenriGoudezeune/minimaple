/* mini-Maple worksheet-UI. Eigen implementatie; geen externe code behalve KaTeX. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var wsRoot = $("groups"), tabbarEl = $("tabs"), noticeEl = $("notice"), sheetEl = $("sheet"), dlg = $("dlg");
  var LS = "minimaple.ws", LST = "minimaple.tabs", LSPAL = "minimaple.pal";
  var mobile = window.matchMedia("(max-width:760px)");
  // Elk tabblad = eigen werkblad + eigen rekenkern (sessie "cookie:tabid" op de server).
  // S = het actieve tabblad, groupsEl = zijn groepencontainer.
  var TABS = [], S = null, groupsEl = null, CMDS = null;
  var DOCPUSH = function () {};   // live-documentbrug (onderaan): wijzigingen doorgeven aan de lokale server
  var WELCOME = "# Nieuw werkblad\nTyp Maple-commando's na de `>`. **Enter** voert een groep uit en springt naar de volgende, **Shift+Enter** maakt een nieuwe regel. Paletten links voegen sjablonen in; `?diff` toont help.";
  function newId() {
    var a = new Uint8Array(6); (window.crypto || window.msCrypto).getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function post(url, body) {
    return fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) })
      .then(function (r) { return r.json(); });
  }

  // ------------------------------------------------------------------ status
  function setStatus(txt, kind, T) {
    T = T || S; T.status = [txt, kind || ""];
    T.tabEl.classList.toggle("busy", kind === "busy");
    if (T !== S) return;
    $("st-state").textContent = txt;
    var s = $("status"); s.classList.toggle("busy", kind === "busy"); s.classList.toggle("bad", kind === "bad");
    document.querySelector('.tb[data-cmd="stop"]').disabled = !(S.busy || S.queue.length);
  }
  function info() {
    var all = groupsEl.children.length, inp = groupsEl.querySelectorAll(".grp-in").length;
    $("st-info").textContent = inp + " invoergroepen, " + (all - inp) + " tekstblokken";
  }
  function setName(n) {
    S.name = n || "naamloos";
    showName();
    S.tabEl.querySelector(".tn").textContent = S.name;
    S.tabEl.title = S.name;
    saveSoon();
  }
  function showName() {
    $("docname").textContent = S.name;
    document.title = S.name + " - mini-Maple";
  }

  // ------------------------------------------------------------------ groepen
  function autosize(ta) { ta.style.height = "0px"; ta.style.height = ta.scrollHeight + "px"; }

  function makeGroup(type, code) {
    var g = el("section", "grp " + (type === "text" ? "grp-text" : "grp-in"));
    g.dataset.type = type;
    var ta;
    if (type === "text") {
      var view = el("div", "md"); view.tabIndex = 0; view.setAttribute("role", "button");
      view.setAttribute("aria-label", "Tekstblok, klik om te bewerken");
      ta = el("textarea", "txt"); ta.hidden = true; ta.rows = 1;
      ta.placeholder = "Tekst: # kop, **vet**, *cursief*, `code`, $x^2$";
      ta.value = code || "";
      g.appendChild(view); g.appendChild(ta);
      renderText(g);
    } else {
      var row = el("div", "in-row"), p = el("span", "prompt", ">");
      p.setAttribute("aria-hidden", "true");
      ta = el("textarea", "code"); ta.rows = 1; ta.spellcheck = false;
      ["autocapitalize", "autocomplete", "autocorrect"].forEach(function (a) { ta.setAttribute(a, "off"); });
      ta.setAttribute("aria-label", "Maple-invoer");
      ta.value = code || "";
      row.appendChild(p); row.appendChild(ta); g.appendChild(row);
      g.appendChild(el("div", "out"));
    }
    return g;
  }
  function ta(g) { return g.querySelector("textarea"); }
  function codeOf(g) { return ta(g).value; }
  function groups() { return Array.prototype.slice.call(groupsEl.children); }
  function inputs() { return groups().filter(function (g) { return g.dataset.type === "input"; }); }

  function insertGroup(type, ref, where, code) {
    var g = makeGroup(type, code);
    if (!ref) groupsEl.appendChild(g);
    else if (where === "before") groupsEl.insertBefore(g, ref);
    else groupsEl.insertBefore(g, ref.nextSibling);
    if (type === "input") autosize(ta(g));
    changed(); info();
    return g;
  }
  function focusGroup(g, atEnd) {
    if (!g) return;
    if (g.dataset.type === "text") { editText(g); return; }
    var t = ta(g); t.focus();
    var n = atEnd === false ? 0 : t.value.length;
    try { t.setSelectionRange(n, n); } catch (e) {}
    keepVisible(g);
  }
  function keepVisible(g) {
    var r = g.getBoundingClientRect(), s = sheetEl.getBoundingClientRect();
    if (r.top < s.top + 8 || r.bottom > s.bottom - 40) g.scrollIntoView({ block: "nearest" });
  }
  function setCurrent(g) {
    if (S.cur === g) return;
    if (S.cur) S.cur.classList.remove("cur");
    S.cur = g; if (g) g.classList.add("cur");
    if (g && g.dataset.type === "input") S.lastInput = g;
  }
  function loadGroups(list) {
    groupsEl.textContent = ""; S.cur = S.lastInput = null;
    (list || []).forEach(function (x) {
      var g = makeGroup(x.type === "text" ? "text" : "input", x.code || "");
      groupsEl.appendChild(g);
    });
    if (!inputs().length) groupsEl.appendChild(makeGroup("input", ""));
    inputs().forEach(function (g) { autosize(ta(g)); });
    info();
  }
  function serialize(T) {
    return Array.prototype.map.call((T ? T.el : groupsEl).children, function (g) { return { type: g.dataset.type, code: codeOf(g) }; });
  }
  var saveT = null;
  function saveAll() {
    clearTimeout(saveT);
    if (S) lsSet(LST, { active: S.id, tabs: TABS.map(function (t) { return { id: t.id, name: t.name, groups: serialize(t) }; }) });
    DOCPUSH();
  }
  function saveSoon() { clearTimeout(saveT); saveT = setTimeout(saveAll, 400); }
  function changed() { S.dirty = true; saveSoon(); }
  function hasContent(T) { return serialize(T).some(function (g) { return g.code.trim(); }); }
  // leeg = geen code en hoogstens de welkomsttekst: een geopend bestand mag dit tabblad overnemen
  function isBlank(T) { return !T.busy && !T.queue.length && serialize(T).every(function (g) { return !g.code.trim() || g.code === WELCOME; }); }
  function tabOf(g) { return g && g.parentNode && g.parentNode._tab; }

  // ------------------------------------------------------------------ tabbladen
  function makeTab(id, name) {
    var T = { id: id || newId(), name: name || "naamloos", dirty: false, label: 0, queue: [], busy: false, stopping: false,
              ctrl: null, cur: null, lastInput: null, lastBad: false, status: ["Ready", ""], scroll: 0 };
    T.el = el("div", "tabws"); T.el.hidden = true; T.el._tab = T; wsRoot.appendChild(T.el);
    var b = el("div", "tab"), n = el("button", "tn", T.name), x = el("button", "tx", "\u00d7");
    b._tab = T; b.title = T.name;
    n.type = x.type = "button"; n.setAttribute("role", "tab"); n.setAttribute("aria-selected", "false"); n.tabIndex = -1;
    x.setAttribute("aria-label", "Tabblad sluiten"); x.title = "Tabblad sluiten (Ctrl+Alt+W)"; x.tabIndex = -1;
    b.appendChild(n); b.appendChild(x);
    T.tabEl = b; tabbarEl.appendChild(b);
    TABS.push(T);
    return T;
  }
  function activate(T) {
    if (!T || S === T) return;
    if (S) {
      S.scroll = sheetEl.scrollTop; S.el.hidden = true; S.tabEl.classList.remove("on");
      var o = S.tabEl.querySelector(".tn"); o.setAttribute("aria-selected", "false"); o.tabIndex = -1;
    }
    S = T; groupsEl = T.el; T.el.hidden = false; T.tabEl.classList.add("on");
    var n = T.tabEl.querySelector(".tn"); n.setAttribute("aria-selected", "true"); n.tabIndex = 0;
    noticeEl.hidden = true;
    inputs().forEach(function (g) { autosize(ta(g)); });   // verborgen tabbladen hadden hoogte 0
    showName(); setStatus(T.status[0], T.status[1]); info();
    sheetEl.scrollTop = T.scroll || 0;
    try { T.tabEl.scrollIntoView({ block: "nearest", inline: "nearest" }); } catch (e) {}
    saveSoon();
  }
  function uniqueName(base) {
    var names = TABS.map(function (t) { return t.name; }), n = base, i = 2;
    while (names.indexOf(n) >= 0) n = base + " " + i++;
    return n;
  }
  function newTab(name, list, focus) {
    var T = makeTab(null, name || uniqueName("naamloos"));
    activate(T); loadGroups(list || []); T.dirty = false; saveSoon();
    if (focus !== false && !mobile.matches) focusGroup(inputs()[0]);
    return T;
  }
  function closeTab(T) {
    T = T || S;
    if (T.dirty && hasContent(T) && !window.confirm("\u201c" + T.name + "\u201d sluiten? Niet-opgeslagen werk gaat verloren.")) return;
    stop(T); post("/api/reset", { tab: T.id }).catch(function () {});
    var i = TABS.indexOf(T);
    TABS.splice(i, 1); T.el.remove(); T.tabEl.remove();
    if (S === T) {
      S = null;
      if (!TABS.length) newTab(); else activate(TABS[Math.min(i, TABS.length - 1)]);
    }
    saveAll();
  }
  function stepTab(d) { if (TABS.length > 1) activate(TABS[(TABS.indexOf(S) + d + TABS.length) % TABS.length]); }
  function renameTab(T) {
    T = T || S; activate(T);
    var tn = T.tabEl.querySelector(".tn"), inp = el("input", "tren"), done = false;
    inp.value = T.name; inp.setAttribute("aria-label", "Naam van het tabblad"); inp.maxLength = 80;
    tn.hidden = true; T.tabEl.insertBefore(inp, tn); inp.focus(); inp.select();
    function fin(ok) {
      if (done) return; done = true;
      var v = inp.value.trim(); inp.remove(); tn.hidden = false;
      if (ok && v && v !== T.name) { activate(T); setName(v); }
      tn.focus();
    }
    inp.addEventListener("keydown", function (e) {
      e.stopPropagation();
      if (e.key === "Enter") { e.preventDefault(); fin(true); } else if (e.key === "Escape") { e.preventDefault(); fin(false); }
    });
    inp.addEventListener("blur", function () { fin(true); });
  }
  // bestand of meegestuurd werkblad tonen: in het huidige tabblad als dat leeg is, anders in een nieuw
  function showInTab(name, list) {
    if (S && isBlank(S)) {
      post("/api/reset", { tab: S.id }).catch(function () {}); S.label = 0;
      loadGroups(list); setName(name);
    } else newTab(name, list, false);
    S.dirty = false; sheetEl.scrollTop = 0; saveAll();
  }
  tabbarEl.addEventListener("click", function (e) {
    var t = e.target.closest(".tab"); if (!t || e.target.closest(".tren")) return;
    if (e.target.closest(".tx")) closeTab(t._tab); else activate(t._tab);
  });
  tabbarEl.addEventListener("auxclick", function (e) {   // middenklik sluit, zoals in browsers
    var t = e.target.closest(".tab"); if (t && e.button === 1) { e.preventDefault(); closeTab(t._tab); }
  });
  tabbarEl.addEventListener("dblclick", function (e) { var t = e.target.closest(".tn"); if (t) renameTab(t.parentNode._tab); });
  tabbarEl.addEventListener("keydown", function (e) {
    if (!e.target.classList.contains("tn")) return;
    var T = e.target.parentNode._tab, i = TABS.indexOf(T), j = -1;
    if (e.key === "ArrowRight") j = (i + 1) % TABS.length;
    else if (e.key === "ArrowLeft") j = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") j = 0; else if (e.key === "End") j = TABS.length - 1;
    else if (e.key === "F2") { e.preventDefault(); renameTab(T); return; }
    else if (e.key === "Delete") { e.preventDefault(); closeTab(T); return; }
    if (j >= 0) { e.preventDefault(); activate(TABS[j]); TABS[j].tabEl.querySelector(".tn").focus(); }
  });

  // ------------------------------------------------------------------ markdown-light
  function esc(s) { return s.replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function tex(src, display) {
    if (!window.katex) return "<code>" + esc(src) + "</code>";
    try { return window.katex.renderToString(src, { throwOnError: true, displayMode: display }); }
    catch (e) { return "<code>" + esc(src) + "</code>"; }
  }
  function inline(s) {
    var keep = [];
    function hold(h) { keep.push(h); return "\u0000" + (keep.length - 1) + "\u0000"; }
    s = s.replace(/`([^`]+)`/g, function (_, c) { return hold("<code>" + esc(c) + "</code>"); });
    s = s.replace(/\$\$([^$]+)\$\$/g, function (_, m) { return hold(tex(m, true)); });
    s = s.replace(/\$([^$\n]+)\$/g, function (_, m) { return hold(tex(m, false)); });
    s = esc(s);
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|[\s(])\*([^\s*][^*]*)\*(?=[\s).,;:!?]|$)/g, "$1<em>$2</em>");
    return s.replace(/\u0000(\d+)\u0000/g, function (_, i) { return keep[+i]; });
  }
  function markdown(src) {
    var out = [], list = null;
    function close() { if (list) { out.push("</" + list + ">"); list = null; } }
    src.replace(/\r/g, "").split(/\n\s*\n/).forEach(function (block) {
      var lines = block.split("\n"), para = [];
      function flushP() { if (para.length) { out.push("<p>" + para.map(inline).join("<br>") + "</p>"); para = []; } }
      lines.forEach(function (l) {
        var m;
        if ((m = /^(#{1,4})\s+(.*)$/.exec(l))) { flushP(); close(); out.push("<h" + m[1].length + ">" + inline(m[2]) + "</h" + m[1].length + ">"); }
        else if ((m = /^\s*[-*]\s+(.*)$/.exec(l))) { flushP(); if (list !== "ul") { close(); out.push("<ul>"); list = "ul"; } out.push("<li>" + inline(m[1]) + "</li>"); }
        else if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(l))) { flushP(); if (list !== "ol") { close(); out.push("<ol>"); list = "ol"; } out.push("<li>" + inline(m[1]) + "</li>"); }
        else if (l.trim()) { close(); para.push(l); }
      });
      flushP(); close();
    });
    return out.join("");
  }
  function renderText(g) {
    var view = g.querySelector(".md"), t = ta(g);
    view.innerHTML = markdown(t.value);
    view.hidden = false; t.hidden = true;
  }
  function editText(g) {
    var view = g.querySelector(".md"), t = ta(g);
    view.hidden = true; t.hidden = false; autosize(t); t.focus();
    setCurrent(g); keepVisible(g);
  }

  // ------------------------------------------------------------------ uitvoer
  function renderResults(out, results, T) {
    T = T || S;
    out.textContent = ""; out._txt = [];
    var multi = results.length > 1;
    results.forEach(function (r) {
      if (r.error) {
        var e = el("div", "res err"), pre = el("pre");
        if (multi && r.stmt) pre.appendChild(el("span", "stmt", r.stmt));
        pre.appendChild(document.createTextNode(/^(Error|Warning)\b/.test(r.error) ? r.error : "Error, " + r.error));
        out._txt.push(pre.textContent);
        e.appendChild(pre); out.appendChild(e);
      } else if (r.show !== false) {
        var txt = r.text, hasMath = r.latex && window.katex && !(/^\\text\{/.test(r.latex) && txt);
        if (hasMath || txt) {
          out._txt.push(txt || r.latex);
          var box = el("div", "res"), m = el("div", "math");
          if (hasMath) {
            try { window.katex.render(r.latex, m, { throwOnError: true, displayMode: true }); }
            catch (x) { m.textContent = ""; m.appendChild(el("pre", null, txt || r.latex)); }
            box.appendChild(m);
            T.label += 1; box.appendChild(el("span", "lbl", "(" + T.label + ")"));
          } else if (r.latex) {              // procedures e.d.: als tekst, gecentreerd
            m.appendChild(el("pre", null, txt)); box.appendChild(m);
            T.label += 1; box.appendChild(el("span", "lbl", "(" + T.label + ")"));
          } else {
            box.appendChild(el("pre", null, txt));   // print/printf-uitvoer
          }
          out.appendChild(box);
        }
      }
      if (r.show !== false) (r.plots || []).forEach(function (src) {
        out._txt.push("[plot]");
        var img = el("img", "plot"); img.src = src; img.alt = "plot"; img.loading = "lazy"; out.appendChild(img);
      });
    });
  }
  function helpBox(text) { return el("div", "helpbox", text); }
  function getHelp(name) {
    return fetch("/api/help?name=" + encodeURIComponent(name.trim())).then(function (r) { return r.json(); });
  }

  // ------------------------------------------------------------------ evalueren
  function enqueue(g) {
    var T = tabOf(g);
    if (!T || g.dataset.type !== "input" || T.queue.indexOf(g) >= 0) return;
    T.queue.push(g); g.classList.add("queued"); pump(T);
  }
  function pump(T) {
    if (T.busy) return;
    var g = T.queue.shift();
    if (!g) return setStatus(T.lastBad ? "Ready (fout)" : "Ready", T.lastBad ? "bad" : "", T);
    if (!g.isConnected) return pump(T);
    evalGroup(g, T).then(function () { pump(T); });
  }
  function evalGroup(g, T) {
    g.classList.remove("queued");
    var code = codeOf(g).trim(), out = g.querySelector(".out");
    if (!code) { out.textContent = ""; out._txt = []; return Promise.resolve(); }
    if (code.charAt(0) === "?") {
      g.classList.add("busy");
      return getHelp(code.slice(1).replace(/[;:]\s*$/, "")).then(function (d) {
        out.textContent = ""; out._txt = [d.text]; out.appendChild(helpBox(d.text)); T.lastBad = false;
      }).catch(function (e) { renderResults(out, [{ error: String(e) }], T); })
        .then(function () { g.classList.remove("busy"); });
    }
    if (/^restart\s*[;:]/.test(code)) T.label = 0;
    T.lastBad = false;
    T.busy = true; g.classList.add("busy"); setStatus("Evaluating…", "busy", T);
    var t0 = performance.now();
    T.ctrl = window.AbortController ? new AbortController() : null;
    var tries = 0;
    function call() {   // bij 429 (rate limit) even wachten en opnieuw, zodat "Alles uitvoeren" op grote werkbladen lukt
      return fetch("/api/eval", { method: "POST", headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ code: code, tab: T.id }), signal: T.ctrl ? T.ctrl.signal : undefined })
        .then(function (r) {
          if (r.status === 429 && tries++ < 30 && !T.stopping) {
            setStatus("Wachten (te veel verzoeken)…", "busy", T);
            return new Promise(function (ok) { setTimeout(ok, 3000); }).then(function () {
              if (T.stopping) throw new Error("stopped");
              setStatus("Evaluating…", "busy", T); return call();
            });
          }
          return r.json();
        });
    }
    return call()
      .then(function (d) { renderResults(out, d.results || [{ error: d.error || "unknown error" }], T); return !d.results; })
      .catch(function (e) {
        renderResults(out, [{ error: T.stopping ? "computation interrupted (Stop); session reset, earlier definitions lost." : String(e) }], T);
        return true;
      })
      .then(function (bad) {
        T.busy = false; T.ctrl = null; g.classList.remove("busy");
        var dt = (performance.now() - t0) / 1000;
        if (T === S) $("st-time").textContent = "laatste: " + (dt < 10 ? dt.toFixed(2) : dt.toFixed(1)) + " s";
        T.lastBad = !!(bad || out.querySelector(".err"));
        DOCPUSH();
      });
  }
  function runCurrent(advance) {
    var g = S.cur && S.cur.dataset.type === "input" ? S.cur : S.lastInput;
    if (!g || !g.isConnected) g = inputs()[0];
    if (!g) return;
    enqueue(g);
    if (!advance) return;
    var n = g.nextElementSibling;
    while (n && n.dataset.type !== "input") n = n.nextElementSibling;
    if (!n) n = insertGroup("input", g.nextElementSibling && groupsEl.lastElementChild || g, "after");
    focusGroup(n);
  }
  function runAll() {
    S.label = 0; S.lastBad = false;
    inputs().forEach(function (g) { if (codeOf(g).trim()) enqueue(g); });
  }
  function stop(T) {
    T = T || S;
    T.queue.forEach(function (g) { g.classList.remove("queued"); }); T.queue = [];
    if (!T.busy) return setStatus("Ready", "", T);
    T.stopping = true;
    post("/api/stop", { tab: T.id }).catch(function () {}).then(function () {
      if (T.ctrl) T.ctrl.abort();
      T.label = 0;
      setTimeout(function () { T.stopping = false; }, 500);
    });
  }
  function restart() {
    stop();
    post("/api/reset", { tab: S.id }).then(function () {
      S.label = 0; setStatus("Ready (restarted)");
      flash("Restart: alle definities zijn gewist. De uitvoer blijft staan.");
    });
  }

  // ------------------------------------------------------------------ meldingen
  function notice(html, bad, actions) {
    noticeEl.innerHTML = ""; noticeEl.hidden = false; noticeEl.classList.toggle("bad", !!bad);
    var t = el("span"); t.innerHTML = html; noticeEl.appendChild(t);
    noticeEl.appendChild(el("span", "sp"));
    (actions || []).forEach(function (a) {
      var b = el("button", "nbtn" + (a.primary ? " primary" : ""), a.label); b.type = "button";
      b.onclick = function () { a.fn(); }; noticeEl.appendChild(b);
    });
    var x = el("button", "nbtn", "Sluiten"); x.type = "button";
    x.onclick = function () { noticeEl.hidden = true; }; noticeEl.appendChild(x);
  }
  var flashT;
  function flash(msg) { notice(esc(msg)); clearTimeout(flashT); flashT = setTimeout(function () { noticeEl.hidden = true; }, 4000); }

  // ------------------------------------------------------------------ bestanden
  function openFile(f) {
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) return notice("Bestand te groot (max 5 MB).", true);
    parseAndShow(f.name, f);
  }
  function parseAndShow(fname, body) {
    var f = { name: fname }, T0 = S;
    setStatus("Openen…", "busy");
    fetch("/api/open?name=" + encodeURIComponent(f.name), { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: body })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d.error) { setStatus("Ready", "bad", T0); return notice("Kon " + esc(f.name) + " niet openen: " + esc(d.error), true); }
        setStatus("Ready", "", T0);
        showInTab(f.name, d.groups);
        var nIn = inputs().length, nTx = groups().length - nIn;
        var html = "<b>" + esc(f.name) + "</b> geopend: " + nIn + " invoergroepen, " + nTx + " tekstblokken. Nog niets uitgevoerd.";
        if (d.warnings && d.warnings.length) html += "<ul>" + d.warnings.map(function (w) { return "<li>" + esc(w) + "</li>"; }).join("") + "</ul>";
        notice(html, false, [{ label: "Alles uitvoeren", primary: true, fn: function () { noticeEl.hidden = true; runAll(); } }]);
        setStatus("Ready");
      })
      .catch(function (e) { setStatus("Ready", "bad", T0); notice("Openen mislukt: " + esc(String(e)), true); });
  }
  function xmlEsc(s) { return s.replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function toMpl(list) {
    return list.filter(function (g) { return g.code.trim(); }).map(function (g) {
      var c = g.code.replace(/\s+$/, "");
      if (g.type === "text") return c.split("\n").map(function (l) { return l.trim() ? "# " + l : "#"; }).join("\n");
      c = c.split("\n").filter(function (l) { return l.trim(); }).join("\n");
      var last = c.split("\n").pop().trim();
      if (!/[;:]$/.test(c) && last.charAt(0) !== "#") c += ";";
      return c;
    }).join("\n\n") + "\n";
  }
  function toMw(list) {
    var rows = ['<?xml version="1.0" encoding="UTF-8"?>', "<Worksheet>", '<Version major="2025" minor="2"/>'];
    list.forEach(function (g) {
      var c = g.code.replace(/\s+$/, "");
      if (!c.trim()) return;
      if (g.type === "text") {
        c.split(/\n\s*\n/).forEach(function (p) {
          p = p.trim(); if (!p) return;
          var m = /^(#{1,4})\s+([\s\S]*)$/.exec(p), st = m ? "Heading " + m[1].length : "Text";
          rows.push('<Group view="presentation"><Input><Text-field style="' + st + '" layout="' + (m ? st : "Normal") + '">' + xmlEsc(m ? m[2] : p) + "</Text-field></Input></Group>");
        });
      } else {
        rows.push('<Group view="code"><Input><Text-field prompt="&gt; " style="Maple Input" layout="Normal">' + xmlEsc(c) + "</Text-field></Input></Group>");
      }
    });
    rows.push("</Worksheet>");
    return rows.join("\n") + "\n";
  }
  function baseName() { return (S.name || "naamloos").replace(/\.(mw|mpl|txt|mm|maple|html)$/i, "") || "naamloos"; }
  function download(text, name, type) {
    var a = el("a"); a.href = URL.createObjectURL(new Blob([text], { type: type }));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    S.dirty = false;
  }
  function exportHtml() {
    var body = groups().map(function (g) {
      if (g.dataset.type === "text") return '<div class="t">' + markdown(codeOf(g)) + "</div>";
      var out = g.querySelector(".out").innerHTML;
      return '<div class="g"><pre class="i">&gt; ' + esc(codeOf(g)) + "</pre>" + out + "</div>";
    }).join("\n");
    var css = "body{font:16px/1.55 system-ui,sans-serif;max-width:900px;margin:24px auto;padding:0 16px;color:#1d1d1f}" +
      ".i{color:#c8102e;font:14px/1.5 ui-monospace,monospace;white-space:pre-wrap;margin:10px 0 4px}" +
      ".res{display:flex;align-items:center;gap:10px}.math{flex:1;text-align:center;color:#0040dd;overflow-x:auto}" +
      ".lbl{color:#6e6e73;font:12px monospace}.res pre{white-space:pre-wrap}.err pre{color:#d70015}" +
      ".plot{display:block;margin:8px auto;max-width:100%}.helpbox{white-space:pre-wrap;font:13px monospace;background:#f5f5f7;padding:8px}";
    download('<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      "<title>" + esc(baseName()) + '</title><link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/KaTeX/0.16.11/katex.min.css">' +
      "<style>" + css + "</style></head><body>" + body + "</body></html>", baseName() + ".html", "text/html");
  }
  // ------------------------------------------------------------------ dialoog / help
  function openDialog(title, build) {
    $("dlg-title").textContent = title;
    var b = $("dlg-body"); b.textContent = ""; build(b);
    if (!dlg.open) { if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); }
  }
  dlg.addEventListener("click", function (e) {
    if (e.target === dlg || e.target.hasAttribute("data-close")) dlg.close();
  });
  function loadCmds() {
    if (CMDS) return Promise.resolve(CMDS);
    return fetch("/api/commands").then(function (r) { return r.json(); }).then(function (d) { CMDS = d; return d; });
  }
  function helpDialog(name) {
    openDialog("Help", function (b) {
      var inp = el("input"); inp.type = "search"; inp.placeholder = "commando, bv. diff"; inp.value = name || "";
      inp.setAttribute("aria-label", "Commando");
      var pre = el("pre", null, "Typ een commando en druk op Enter. In een invoergroep werkt ook ?diff");
      var chips = el("div", "chips");
      b.appendChild(inp); b.appendChild(pre); b.appendChild(chips);
      function show(n) {
        inp.value = n;
        getHelp(n).then(function (d) { pre.textContent = d.text; }).catch(function (e) { pre.textContent = String(e); });
      }
      inp.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); show(inp.value); } });
      inp.addEventListener("input", function () { filter(inp.value); });
      function filter(q) {
        q = q.trim().toLowerCase();
        Array.prototype.forEach.call(chips.querySelectorAll("button"), function (c) {
          c.hidden = q && c.textContent.toLowerCase().indexOf(q) < 0;
        });
      }
      loadCmds().then(function (d) {
        d.builtins.filter(function (n) { return n.charAt(0) !== "_"; }).forEach(function (n) {
          var c = el("button", null, n); c.type = "button"; c.onclick = function () { show(n); }; chips.appendChild(c);
        });
        filter(inp.value);
      });
      if (name) show(name);
      setTimeout(function () { inp.focus(); }, 30);
    });
  }
  function commandsDialog() {
    openDialog("Alle commando's", function (b) {
      var chips = el("div", "chips"); b.appendChild(chips);
      loadCmds().then(function (d) {
        Object.keys(d.packages).sort().forEach(function (p) {
          chips.appendChild(el("h4", null, p + "  (with(" + p + "))"));
          d.packages[p].forEach(function (n) {
            if (n.charAt(0) === "_") return;
            var c = el("button", null, n); c.type = "button"; c.onclick = function () { helpDialog(n); }; chips.appendChild(c);
          });
        });
        chips.appendChild(el("h4", null, "Ingebouwd (zonder pakket)"));
        var inPk = {}; Object.keys(d.packages).forEach(function (p) { d.packages[p].forEach(function (n) { inPk[n] = 1; }); });
        d.builtins.forEach(function (n) {
          if (inPk[n] || n.charAt(0) === "_") return;
          var c = el("button", null, n); c.type = "button"; c.onclick = function () { helpDialog(n); }; chips.appendChild(c);
        });
      });
    });
  }
  var KEYS = [
    ["Enter", "Groep uitvoeren en naar de volgende invoergroep"], ["Shift+Enter", "Nieuwe regel in dezelfde groep"],
    ["Ctrl+Shift+Enter", "Hele worksheet uitvoeren"], ["Ctrl+J / Ctrl+K", "Invoergroep erna / ervoor"],
    ["Alt+↑ / Alt+↓", "Groep verplaatsen"], ["↑ / ↓", "Naar de vorige/volgende groep (op de eerste/laatste regel)"],
    ["Ctrl+Del", "Groep verwijderen"], ["Ctrl+O / Ctrl+S", "Openen / opslaan als .mw"],
    ["F1", "Help bij het woord onder de cursor"], ["?naam", "Help in de worksheet, bv. ?dsolve"],
    ["Ctrl+Alt+N", "Nieuw tabblad (Ctrl+T is van de browser)"], ["Ctrl+Alt+W", "Tabblad sluiten"],
    ["Ctrl+Alt+PgDn / PgUp", "Volgend / vorig tabblad"], ["Dubbelklik of F2 op een tab", "Tabblad hernoemen"],
    ["Esc", "Tekstblok klaar / menu of dialoog sluiten"]];
  function keysDialog() {
    openDialog("Sneltoetsen", function (b) {
      var t = el("table", "keys");
      KEYS.forEach(function (k) { var tr = el("tr"); tr.appendChild(el("td", null, k[0])); tr.appendChild(el("td", null, k[1])); t.appendChild(tr); });
      b.appendChild(t);
    });
  }
  function examplesDialog() {
    openDialog("Voorbeelden", function (b) {
      var box = el("div", "exlist"); b.appendChild(box);
      b.insertBefore(el("p", null, "Wordt ingevoegd na de huidige groep, elke regel als eigen invoergroep."), box);
      fetch("/api/examples").then(function (r) { return r.json(); }).then(function (ex) {
        ex.forEach(function (x) {
          var btn = el("button"); btn.type = "button";
          btn.appendChild(el("b", null, x.title)); btn.appendChild(el("small", null, x.code.replace(/\n/g, "  ")));
          btn.onclick = function () {
            dlg.close();
            var ref = S.cur, first = null;
            ref = insertGroup("text", ref, "after", "## " + x.title);
            x.code.split("\n").forEach(function (l) { if (l.trim()) { ref = insertGroup("input", ref, "after", l); first = first || ref; } });
            focusGroup(first);
          };
          box.appendChild(btn);
        });
      });
    });
  }
  function aboutDialog() {
    openDialog("Over mini-Maple", function (b) {
      b.innerHTML = "<p>Een eigen computeralgebra-notebook met Maple-syntax, gebouwd op SymPy. Geen Maple-code of -onderdelen.</p>" +
        "<p>Opent .mw-werkbladen (enkel invoer en tekst; uitvoer wordt opnieuw uitgerekend) en .mpl/.txt. Bewaart als .mw of .mpl, op je eigen toestel.</p>" +
        "<p>Stop doodt het rekenproces: de sessie (alle definities) gaat dan verloren.</p>";
    });
  }
  function wordAtCursor() {
    var t = document.activeElement;
    if (!t || t.tagName !== "TEXTAREA") return "";
    var v = t.value, i = t.selectionStart, a = i, z = i;
    while (a > 0 && /[\w]/.test(v.charAt(a - 1))) a--;
    while (z < v.length && /[\w]/.test(v.charAt(z))) z++;
    return v.slice(a, z);
  }

  // ------------------------------------------------------------------ paletten
  var P = [
    ["Expressie", [["a/b", "(«a»)/(«b»)"], ["xⁿ", "«x»^«n»"], ["√x", "sqrt(«x»)"], ["|x|", "abs(«x»)"], ["eˣ", "exp(«x»)"], ["ln", "ln(«x»)"],
      ["sin", "sin(«x»)"], ["cos", "cos(«x»)"], ["tan", "tan(«x»)"], ["arctan", "arctan(«x»)"], ["f := x →", "«f» := «x» -> «x^2»;"], [":=", "«a» := «expr»;"],
      ["solve", "solve(«x^2 - 1 = 0», «x»)"], ["fsolve", "fsolve(«cos(x) = x», «x» = «0»..«1»)"], ["simplify", "simplify(«expr»)"], ["expand", "expand(«expr»)"],
      ["factor", "factor(«expr»)"], ["subs", "subs(«x» = «a», «expr»)"], ["eval", "eval(«expr», «x» = «a»)"], ["evalf", "evalf(«expr»)"],
      ["π", "Pi"], ["i", "I"], ["∞", "infinity"], ["e", "exp(1)"]]],
    ["Calculus", [["d/dx", "diff(«f», «x»)"], ["d²/dx²", "diff(«f», «x», «x»)"], ["∂²/∂x∂y", "diff(«f», «x», «y»)"], ["∫ dx", "int(«f», «x»)"],
      ["∫ₐᵇ dx", "int(«f», «x» = «a»..«b»)"], ["∫∫", "int(int(«f», «x» = «0»..«1»), «y» = «0»..«1»)"], ["lim", "limit(«f», «x» = «0»)"],
      ["Σ", "sum(«f», «k» = «1»..«n»)"], ["Π", "product(«f», «k» = «1»..«n»)"], ["series", "series(«f», «x» = «0», «6»)"],
      ["taylor", "taylor(«f», «x» = «0», «6»)"], ["Int (inert)", "Int(«f», «x» = «a»..«b»)"], ["evalf(Int)", "evalf(Int(«f», «x» = «0»..«1»))"], ["D(f)", "D(«f»)"]]],
    ["Lineaire algebra", [["with", "with(LinearAlgebra):"], ["Matrix 2×2", "Matrix([[«a», «b»], [«c», «d»]])"], ["Matrix 3×3", "Matrix([[«1», 0, 0], [0, 1, 0], [0, 0, 1]])"],
      ["kolom <a,b>", "<«a», «b», «c»>"], ["rij <a|b>", "<«a» | «b» | «c»>"], ["A . B", "«A» . «B»"], ["det", "Determinant(«A»)"], ["A⁻¹", "MatrixInverse(«A»)"],
      ["Aᵀ", "Transpose(«A»)"], ["rang", "Rank(«A»)"], ["eigenw.", "Eigenvalues(«A»)"], ["eigenv.", "Eigenvectors(«A»)"], ["Ax = b", "LinearSolve(«A», «b»)"],
      ["RREF", "ReducedRowEchelonForm(«A»)"], ["nulruimte", "NullSpace(«A»)"], ["u · v", "DotProduct(«u», «v»)"], ["u × v", "CrossProduct(«u», «v»)"],
      ["|v|", "Norm(«v», 2)"], ["sing. w.", "SingularValues(«A»)"], ["I(n)", "IdentityMatrix(«3»)"]]],
    ["Vectoranalyse", [["with", "with(VectorCalculus):"], ["coörd.", "SetCoordinates('cartesian'[x, y, z]):"], ["veld F", "«F» := VectorField(<«x*y», «y*z», «z*x»>);"],
      ["∇f", "Gradient(«f», [x, y, z])"], ["div", "Divergence(«F»)"], ["rot", "Curl(«F»)"], ["Δf", "Laplacian(«f», [x, y, z])"],
      ["potentiaal", "ScalarPotential(«F»)"], ["Jacobiaan", "Jacobian([«f», «g»], [x, y])"], ["Hessiaan", "Hessian(«f», [x, y])"]]],
    ["DV's", [["y′", "diff(y(x), x)"], ["y″", "diff(y(x), x, x)"], ["dsolve", "dsolve(«diff(y(x), x) = y(x)», y(x))"],
      ["met BV", "dsolve({«diff(y(x), x) = y(x)», y(0) = «1»}, y(x))"], ["2e orde", "dsolve(diff(y(x), x, x) + «2»*diff(y(x), x) + «5»*y(x) = «0», y(x))"],
      ["stelsel", "dsolve({diff(x(t), t) = «y(t)», diff(y(t), t) = «-x(t)»}, {x(t), y(t)})"],
      ["numeriek", "«sol» := dsolve({«diff(y(x), x) = -y(x)», y(0) = «1»}, y(x), numeric);"], ["odeplot", "plots:-odeplot(«sol», x = 0..«5»)"],
      ["pdsolve", "pdsolve(«diff(u(x, t), t) = diff(u(x, t), x)», u(x, t))"]]],
    ["Transformaties", [["with", "with(inttrans):"], ["laplace", "laplace(«f», t, s)"], ["invlaplace", "invlaplace(«F», s, t)"],
      ["fourier", "fourier(«f», t, w)"], ["invfourier", "invfourier(«F», w, t)"], ["Heaviside", "Heaviside(«t»)"], ["Dirac", "Dirac(«t»)"]]],
    ["Plots", [["with", "with(plots):"], ["plot", "plot(«sin(x)», «x» = «-5»..«5»)"], ["meerdere", "plot([«sin(x)», «cos(x)»], x = «-5»..«5», color = [red, blue])"],
      ["parametr.", "plot([cos(t), sin(t), t = 0..2*Pi])"], ["plot3d", "plot3d(«x^2 - y^2», x = «-2»..«2», y = «-2»..«2»)"],
      ["impliciet", "plots:-implicitplot(«x^2 + y^2 = 1», x = «-2»..«2», y = «-2»..«2»)"], ["contour", "plots:-contourplot(«x^2 + y^2», x = «-2»..«2», y = «-2»..«2»)"],
      ["vectorveld", "plots:-fieldplot([«-y», «x»], x = «-2»..«2», y = «-2»..«2»)"], ["ruimtekr.", "plots:-spacecurve([cos(t), sin(t), t], t = 0..«4*Pi»)"],
      ["polair", "plots:-polarplot(«1 + cos(t)», t = 0..2*Pi)"], ["punten", "plots:-pointplot([[0, 0], [1, 1], [2, 4]])"], ["display", "plots:-display(«p1», «p2»)"]]],
    ["Griekse letters", "alpha:α beta:β gamma:γ delta:δ epsilon:ε zeta:ζ eta:η theta:θ kappa:κ lambda:λ mu:μ nu:ν xi:ξ pi:π rho:ρ sigma:σ tau:τ phi:φ chi:χ psi:ψ omega:ω Gamma:Γ Delta:Δ Theta:Θ Lambda:Λ Sigma:Σ Phi:Φ Psi:Ψ Omega:Ω"
      .split(" ").map(function (s) { var p = s.split(":"); return [p[1], p[0]]; })]];

  function buildPalettes() {
    var openState = lsGet(LSPAL, { "Expressie": 1, "Calculus": 1 }), box = $("palettes");
    P.forEach(function (p) {
      var d = el("details", "pal" + (p[0] === "Griekse letters" ? " greek" : "")); d.open = !!openState[p[0]];
      var s = el("summary", null, p[0]); d.appendChild(s);
      d.addEventListener("toggle", function () { openState[p[0]] = d.open ? 1 : 0; lsSet(LSPAL, openState); });
      var items = el("div", "items");
      p[1].forEach(function (it) {
        var b = el("button", null, it[0]); b.type = "button";
        b.title = it[1].replace(/[«»]/g, ""); b.dataset.tpl = it[1];
        items.appendChild(b);
      });
      d.appendChild(items); box.appendChild(d);
    });
    box.addEventListener("mousedown", function (e) { if (e.target.dataset.tpl) e.preventDefault(); }); // focus in de invoer houden
    box.addEventListener("click", function (e) {
      var t = e.target.dataset && e.target.dataset.tpl;
      if (t) { insertTemplate(t); if (mobile.matches) toggleSide(false); }
    });
    $("palsearch").addEventListener("input", function () {
      var q = this.value.trim().toLowerCase();
      Array.prototype.forEach.call(box.querySelectorAll(".pal"), function (d) {
        var any = false;
        Array.prototype.forEach.call(d.querySelectorAll(".items button"), function (b) {
          var hit = !q || (b.textContent + " " + b.title).toLowerCase().indexOf(q) >= 0;
          b.hidden = !hit; any = any || hit;
        });
        d.hidden = !any; if (q && any) d.open = true;
      });
    });
  }
  function insertTemplate(tpl) {
    var g = S.cur && S.cur.dataset.type === "input" && S.cur.isConnected ? S.cur : null;
    if (!g) g = insertGroup("input", S.cur, "after");
    var t = ta(g), a = t.selectionStart, z = t.selectionEnd, sel = t.value.slice(a, z);
    var marks = [], text = "", i = 0, re = /«([^»]*)»/g, m, k = 0;
    while ((m = re.exec(tpl))) {
      text += tpl.slice(i, m.index);
      var fill = (k === 0 && sel) ? sel : m[1];
      marks.push([a + text.length, a + text.length + fill.length]);
      text += fill; i = re.lastIndex; k++;
    }
    text += tpl.slice(i);
    t.focus();
    t.setSelectionRange(a, z);
    if (!document.execCommand || !document.execCommand("insertText", false, text)) {   // execCommand houdt undo intact
      t.value = t.value.slice(0, a) + text + t.value.slice(z);
    }
    var pick = marks.length ? (sel && marks.length > 1 ? marks[1] : (sel ? null : marks[0])) : null;
    if (pick) t.setSelectionRange(pick[0], pick[1]); else t.setSelectionRange(a + text.length, a + text.length);
    autosize(t); setCurrent(g); changed();
  }
  function toggleSide(force) {
    var b = document.body;
    if (mobile.matches) b.classList.toggle("side-open", force == null ? !b.classList.contains("side-open") : force);
    else b.classList.toggle("side-hidden", force == null ? !b.classList.contains("side-hidden") : !force);
  }

  // ------------------------------------------------------------------ commando's (menu, werkbalk, toetsen)
  function curOrLast() { return S.cur && S.cur.isConnected ? S.cur : groupsEl.lastElementChild; }
  // ---------------------------------------------------------------- werkblad meenemen app <-> web
  // Formaat: #ws=<base64url(deflate-raw(JSON {name, groups}))>. Niets wordt op een server bewaard.
  var IS_APP = /^(127\.0\.0\.1|localhost)$/.test(location.hostname) && /^1875\d$/.test(location.port);
  document.documentElement.classList.add(IS_APP ? "is-app" : "is-web");
  function b64u(buf) { var s = "", a = new Uint8Array(buf); for (var i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
  function unb64u(t) { t = t.replace(/-/g, "+").replace(/_/g, "/"); while (t.length % 4) t += "="; var s = atob(t), a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; }
  function packWs() {
    var data = new TextEncoder().encode(JSON.stringify({ name: S.name || "werkblad", groups: serialize() }));
    if (!window.CompressionStream) return Promise.resolve("j" + b64u(data));
    return new Response(new Blob([data]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer().then(function (b) { return "z" + b64u(b); });
  }
  function unpackWs(t) {
    var kind = t.charAt(0), bytes = unb64u(t.slice(1));
    var p = kind === "z" ? new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer() : Promise.resolve(bytes.buffer);
    return p.then(function (b) { return JSON.parse(new TextDecoder().decode(b)); });
  }
  function openOther() {
    packWs().then(function (t) {
      if (IS_APP) { window.open("https://maple.hydrargyrum.be/#ws=" + t, "_blank", "noopener"); return; }
      var left = false;
      window.addEventListener("blur", function once() { left = true; window.removeEventListener("blur", once); });
      location.href = "minimaple://open#ws=" + t;
      setTimeout(function () {
        if (!left) notice("Ging de Windows-app niet open? Dan is ze nog niet geïnstalleerd of nog nooit gestart. <a href=\"/download\">Download de app</a>, start ze één keer, en probeer opnieuw.", false);
      }, 1800);
    });
  }
  function openWs(t) {
    unpackWs(t).then(function (d) {
      if (!d || !Array.isArray(d.groups)) return;
      showInTab(String(d.name || "werkblad").slice(0, 200), d.groups.map(function (g) { return { type: g.type === "text" ? "text" : "input", code: String(g.code || "") }; }));
      notice("Werkblad meegenomen" + (IS_APP ? " uit de webversie" : " uit de app") + ". Nog niets uitgevoerd.", false,
        [{ label: "Alles uitvoeren", primary: true, fn: function () { noticeEl.hidden = true; runAll(); } }]);
    }).catch(function (e) { notice("Kon het meegestuurde werkblad niet lezen: " + esc(String(e)), true); });
  }

  var CMD = {
    openother: function () { openOther(); },
    download: function () { location.href = "/download"; },
    "new": function () { newTab(); }, open: function () { $("file").click(); },
    closetab: function () { closeTab(); }, renametab: function () { renameTab(); },
    nexttab: function () { stepTab(1); }, prevtab: function () { stepTab(-1); },
    savemw: function () { download(toMw(serialize()), baseName() + ".mw", "application/xml"); },
    savempl: function () { download(toMpl(serialize()), baseName() + ".mpl", "text/plain"); },
    exporthtml: exportHtml, print: function () { window.print(); },
    addafter: function () { focusGroup(insertGroup("input", curOrLast(), "after")); },
    addbefore: function () { focusGroup(insertGroup("input", curOrLast(), "before")); },
    addtext: function () { focusGroup(insertGroup("text", curOrLast(), "after")); },
    append: function () { focusGroup(insertGroup("input", groupsEl.lastElementChild, "after")); },
    moveup: function () { var g = S.cur; if (g && g.previousElementSibling) { groupsEl.insertBefore(g, g.previousElementSibling); refocus(g); changed(); } },
    movedown: function () { var g = S.cur; if (g && g.nextElementSibling) { groupsEl.insertBefore(g.nextElementSibling, g); refocus(g); changed(); } },
    "delete": function () {
      var g = S.cur; if (!g) return;
      var n = g.nextElementSibling || g.previousElementSibling;
      g.remove(); S.cur = null;
      if (!inputs().length) n = insertGroup("input", null);
      changed(); info(); focusGroup(n);
    },
    clearout: function () { Array.prototype.forEach.call(groupsEl.querySelectorAll(".out"), function (o) { o.textContent = ""; }); S.label = 0; },
    run: function () { runCurrent(false); }, runall: runAll, stop: function () { stop(); }, restart: restart,
    help: function () { helpDialog(wordAtCursor()); }, commands: commandsDialog, examples: examplesDialog,
    keys: keysDialog, about: aboutDialog, palettes: function () { toggleSide(); }
  };
  function refocus(g) { if (g.dataset.type === "input") { var t = ta(g), p = t.selectionStart; t.focus(); t.setSelectionRange(p, p); } keepVisible(g); }

  document.addEventListener("click", function (e) {
    var b = e.target.closest("[data-cmd]");
    if (b && CMD[b.dataset.cmd]) { closeMenus(); CMD[b.dataset.cmd](); return; }
    var top = e.target.closest(".mi>button");
    if (top) { var open = top.getAttribute("aria-expanded") === "true"; closeMenus(); if (!open) openMenu(top); return; }
    if (!e.target.closest(".menu")) closeMenus();
  });
  function openMenu(top) {
    top.setAttribute("aria-expanded", "true"); var m = top.nextElementSibling; m.hidden = false;
  }
  function closeMenus() {
    Array.prototype.forEach.call(document.querySelectorAll(".mi>button"), function (b) { b.setAttribute("aria-expanded", "false"); b.nextElementSibling.hidden = true; });
  }
  $("menubar").addEventListener("mouseover", function (e) {   // menu's wisselen met hover zodra er één open is
    var top = e.target.closest(".mi>button");
    if (top && document.querySelector('.mi>button[aria-expanded="true"]') && top.getAttribute("aria-expanded") !== "true") { closeMenus(); openMenu(top); }
  });
  $("menubar").addEventListener("keydown", function (e) {
    var items = Array.prototype.slice.call(document.querySelectorAll('.mi>button[aria-expanded="true"] + .menu button'));
    if (!items.length) return;
    var i = items.indexOf(document.activeElement);
    if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    if (e.key === "ArrowUp") { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
  });
  $("scrim").onclick = function () { toggleSide(false); };

  // toetsen in groepen
  wsRoot.addEventListener("focusin", function (e) { var g = e.target.closest(".grp"); if (g) setCurrent(g); });
  wsRoot.addEventListener("click", function (e) {
    var v = e.target.closest(".md"); if (v && !e.target.closest("a")) editText(v.parentNode);
  });
  wsRoot.addEventListener("input", function (e) { if (e.target.tagName === "TEXTAREA") { autosize(e.target); changed(); } });
  wsRoot.addEventListener("focusout", function (e) {
    if (e.target.classList.contains("txt")) { var g = e.target.parentNode; setTimeout(function () { if (document.activeElement !== e.target) renderText(g); }, 0); }
  });
  wsRoot.addEventListener("keydown", function (e) {
    var t = e.target, g = t.closest && t.closest(".grp");
    if (!g) return;
    if (t.classList.contains("md")) { if (e.key === "Enter") { e.preventDefault(); editText(g); } return; }
    if (t.classList.contains("txt")) {
      if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) { e.preventDefault(); renderText(g); var n = g.nextElementSibling; if (n) focusGroup(n, false); }
      return;
    }
    if (!t.classList.contains("code") || e.isComposing) return;
    if (e.key === "Enter" && !e.shiftKey && !e.altKey && !(e.ctrlKey && e.shiftKey)) { e.preventDefault(); runCurrent(true); return; }
    var v = t.value, p = t.selectionStart;
    if (e.key === "ArrowUp" && !e.altKey && t.selectionEnd === p && v.lastIndexOf("\n", p - 1) < 0 && g.previousElementSibling) {
      e.preventDefault(); focusGroup(g.previousElementSibling); return;
    }
    if (e.key === "ArrowDown" && !e.altKey && t.selectionEnd === p && v.indexOf("\n", p) < 0 && g.nextElementSibling) {
      e.preventDefault(); focusGroup(g.nextElementSibling, false); return;
    }
  });
  document.addEventListener("keydown", function (e) {
    var k = e.key, c = e.ctrlKey || e.metaKey;
    if (k === "Escape") { closeMenus(); if (document.body.classList.contains("side-open")) toggleSide(false); return; }
    if (k === "F1") { e.preventDefault(); CMD.help(); return; }
    if (k === "F2" && !e.target.closest(".tren")) { e.preventDefault(); renameTab(); return; }
    if (c && e.shiftKey && k === "Enter") { e.preventDefault(); runAll(); return; }
    if (c && !e.shiftKey && (k === "j" || k === "J")) { e.preventDefault(); CMD.addafter(); return; }
    if (c && !e.shiftKey && (k === "k" || k === "K")) { e.preventDefault(); CMD.addbefore(); return; }
    if (c && e.altKey && !e.shiftKey) {   // tabbladen: Ctrl+Alt+N/W/PgDn/PgUp (Ctrl+T/W/Tab zijn van de browser)
      var kl = k.toLowerCase();
      if (kl === "n") { e.preventDefault(); CMD["new"](); return; }
      if (kl === "w") { e.preventDefault(); closeTab(); return; }
      if (k === "PageDown") { e.preventDefault(); stepTab(1); return; }
      if (k === "PageUp") { e.preventDefault(); stepTab(-1); return; }
    }
    if (c && (k === "o" || k === "O")) { e.preventDefault(); CMD.open(); return; }
    if (c && (k === "s" || k === "S")) { e.preventDefault(); CMD.savemw(); return; }
    if (c && k === "Delete") { e.preventDefault(); CMD["delete"](); return; }
    if (e.altKey && k === "ArrowUp") { e.preventDefault(); CMD.moveup(); return; }
    if (e.altKey && k === "ArrowDown") { e.preventDefault(); CMD.movedown(); return; }
  });

  // openen: bestandskiezer en slepen
  $("file").addEventListener("change", function () { openFile(this.files[0]); this.value = ""; });
  var dragN = 0;
  function isFileDrag(e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], "Files") >= 0; }
  window.addEventListener("dragenter", function (e) { if (isFileDrag(e)) { dragN++; document.body.classList.add("dragging"); } });
  window.addEventListener("dragleave", function (e) { if (isFileDrag(e) && --dragN <= 0) { dragN = 0; document.body.classList.remove("dragging"); } });
  window.addEventListener("dragover", function (e) { if (isFileDrag(e)) e.preventDefault(); });
  window.addEventListener("drop", function (e) {
    if (!isFileDrag(e)) return;
    e.preventDefault(); dragN = 0; document.body.classList.remove("dragging");
    openFile(e.dataTransfer.files[0]);
  });

  // ------------------------------------------------------------------ start
  buildPalettes();
  (function restore() {
    var st = lsGet(LST, null), list = st && Array.isArray(st.tabs) ? st.tabs : [];
    if (!list.length) {   // oude opslag (één werkblad) overnemen
      var old = lsGet(LS, null);
      list = [old && old.groups && old.groups.length ? { name: old.name, groups: old.groups }
                                                    : { name: "naamloos", groups: [{ type: "text", code: WELCOME }, { type: "input", code: "" }] }];
    }
    var seen = {}, act = null;
    list.forEach(function (t) {
      var id = /^[0-9a-f]{12}$/.test(t.id || "") && !seen[t.id] ? t.id : null;
      var T = makeTab(id, String(t.name || "naamloos")); seen[T.id] = 1;
      activate(T); loadGroups(t.groups || []); T.dirty = false;
      if (st && st.active === T.id) act = T;
    });
    activate(act || TABS[0]);
    try { localStorage.removeItem(LS); } catch (e) {}
    saveAll();
  })();
  if (inputs()[0] && !hasContent(S)) ta(inputs()[0]).placeholder = "int(x^2*sin(x), x);";
  setStatus("Ready"); info();
  if (!mobile.matches) focusGroup(inputs()[0]);
  function wsFromHash() {   // #ws=... : meegenomen werkblad (web <-> app) in een eigen tabblad
    var m = /^#ws=([A-Za-z0-9_-]+)$/.exec(location.hash || "");
    if (!m) return;
    try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
    openWs(m[1]);
  }
  wsFromHash();
  window.addEventListener("hashchange", wsFromHash);
  window.addEventListener("pagehide", saveAll);

  // Launcher (app): /?open=<token> -> bestand ophalen en tonen (niet uitvoeren).
  // Op de gewone server bestaat /api/launcher/file niet (404): dan niets doen.
  function openLauncherFile(tok) {
    fetch("/api/launcher/file?token=" + encodeURIComponent(tok))
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || typeof d.content !== "string") return;
        var name = d.name || ("werkblad" + (d.ext ? "." + String(d.ext).replace(/^\./, "") : ""));
        parseAndShow(name, d.content);
      })
      .catch(function () {});
  }
  (function () {
    var tok = null;
    try { tok = new URLSearchParams(location.search).get("open"); } catch (e) {}
    if (!tok) return;
    try { history.replaceState(null, "", location.pathname); } catch (e) {}
    openLauncherFile(tok);
  })();

  // ---------------------------------------------------------------- app: inbox en updates
  var MMTOK = (document.querySelector('meta[name="mm-token"]') || {}).content || "";
  function lget(url) { return fetch(url, { headers: { "X-MM-Token": MMTOK }, cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }); }
  if (IS_APP && MMTOK) {
    // een tweede start van de app (bestand dubbelklikken, minimaple://-link) levert hier af: nieuw tabblad
    setInterval(function () {
      lget("/api/launcher/inbox").then(function (d) {
        (d.items || []).forEach(function (it) {
          if (it.token) openLauncherFile(it.token); else if (it.ws) openWs(it.ws);
        });
        if ((d.items || []).length) try { window.focus(); } catch (e) {}
      }).catch(function () {});
    }, 1500);
  }
  // ---------------------------------------------------------------- app: live-documentbrug (MCP)
  // Dit venster stuurt zijn werkbladen naar de lokale server; een MCP-client (Claude) leest ze daar en
  // dient bewerkingen in, die dit venster ophaalt, toepast (zichtbaar) en bevestigt. Celnummers zijn 1-gebaseerd.
  if (IS_APP && MMTOK) (function () {
    var CID = newId(), pushT = null, last = "", PY = "";
    var codeBtn = $("st-code");
    function codeOf6(T) { return T.id.slice(0, 6).toUpperCase(); }
    function showCode() { if (S) { codeBtn.hidden = false; codeBtn.textContent = "Claude: " + codeOf6(S); } }
    codeBtn.onclick = function () {
      // de gekopieerde tekst zegt een Claude-chat meteen hoe ze dit werkblad leest en bewerkt
      var c = codeOf6(S), py = PY ? '"' + PY + '"' : "python";
      var txt = "mini-Maple-werkblad " + c + " (“" + S.name + "”). Lezen: " + py + " -m minimaple.doc get " + c +
        "  — bewerken/uitrekenen: zie " + py + " -m minimaple.doc --help";
      (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(function () {
        flash("Code " + c + " gekopieerd. Plak ze in je Claude-chat.");
      }).catch(function () { window.prompt("Kopieer dit naar Claude:", txt); });
    };
    var hdr = { "X-MM-Token": MMTOK, "Content-Type": "application/json" };
    function outText(g) { var o = g.querySelector(".out"); return o && o._txt ? o._txt.join("\n") : ""; }
    function snap() {
      return { active: S && S.id, tabs: TABS.map(function (T) {
        return { id: T.id, name: T.name, groups: Array.prototype.map.call(T.el.children, function (g) {
          var x = { type: g.dataset.type, code: codeOf(g) };
          if (x.type === "input") {
            x.out = outText(g);
            if (g.classList.contains("busy") || g.classList.contains("queued")) x.busy = true;
          }
          return x;
        }) };
      }) };
    }
    function push(force) {
      clearTimeout(pushT);
      var body = JSON.stringify({ client: CID, doc: snap() });
      if (!force && body === last) return Promise.resolve();
      last = body;
      return fetch("/api/doc/push", { method: "POST", headers: hdr, body: body }).catch(function () {});
    }
    DOCPUSH = function () { showCode(); clearTimeout(pushT); pushT = setTimeout(push, 250); };
    window.addEventListener("focus", function () { push(true); });   // het venster met focus is het 'actieve'
    function findTab(t) {
      if (!t) return S;
      var q = String(t).trim().toLowerCase();
      for (var i = 0; i < TABS.length; i++) {
        var T = TABS[i];
        if (T.id === t || T.name === t || (q.length >= 4 && T.id.toLowerCase().indexOf(q) === 0)) return T;
      }
      return null;
    }
    function touched(T, g) {
      T.dirty = true;
      if (T === S) info();
      if (g) {
        g.classList.add("mcp-hit"); setTimeout(function () { g.classList.remove("mcp-hit"); }, 1600);
        if (T === S && !T.busy) keepVisible(g);
      }
      saveAll();
    }
    function settled(T, g) {   // wacht tot de cel uitgerekend is
      return new Promise(function (ok) {
        (function chk() {
          if (!g.isConnected || (T.queue.indexOf(g) < 0 && !g.classList.contains("busy"))) ok(); else setTimeout(chk, 150);
        })();
      });
    }
    function doOp(op) {
      var T = findTab(op.tab);
      if (!T) throw new Error("no tab " + JSON.stringify(op.tab) + "; tabs: " + TABS.map(function (t) { return t.name; }).join(", "));
      if (op.op === "activate") { activate(T); return { ok: true, tab: T.name }; }
      var gs = Array.prototype.slice.call(T.el.children), i = parseInt(op.index, 10), g;
      if (op.op === "insert") {
        if (!(i >= 1 && i <= gs.length + 1)) throw new Error("index must be 1.." + (gs.length + 1));
        g = makeGroup(op.type === "text" ? "text" : "input", String(op.code || ""));
        T.el.insertBefore(g, gs[i - 1] || null);
        if (g.dataset.type === "input" && !T.el.hidden) autosize(ta(g));
        touched(T, g); return { ok: true, tab: T.name, index: i };
      }
      if (!(i >= 1 && i <= gs.length)) throw new Error("index must be 1.." + gs.length);
      g = gs[i - 1];
      if (op.op === "set") {
        ta(g).value = String(op.code || "");
        if (g.dataset.type === "text") renderText(g); else if (!T.el.hidden) autosize(ta(g));
        touched(T, g); return { ok: true, tab: T.name, index: i };
      }
      if (op.op === "delete") {
        if (g.classList.contains("busy")) throw new Error("cell " + i + " is being evaluated");
        if (T.cur === g) T.cur = null;
        if (T.lastInput === g) T.lastInput = null;
        var qi = T.queue.indexOf(g); if (qi >= 0) T.queue.splice(qi, 1);
        g.remove();
        if (!T.el.querySelector(".grp-in")) T.el.appendChild(makeGroup("input", ""));
        touched(T); return { ok: true, tab: T.name, index: i };
      }
      if (op.op === "run") {
        if (g.dataset.type !== "input") throw new Error("cell " + i + " is a text block");
        enqueue(g);
        return settled(T, g).then(function () {
          return { ok: true, tab: T.name, index: i, out: outText(g), error: !!g.querySelector(".out .err") };
        });
      }
      throw new Error("unknown op " + op.op);
    }
    function apply(op) {
      var r;
      try { r = Promise.resolve(doOp(op)); } catch (e) { r = Promise.resolve({ ok: false, error: String(e.message || e) }); }
      r.catch(function (e) { return { ok: false, error: String(e.message || e) }; }).then(function (res) {
        return push(true).then(function () {
          return fetch("/api/doc/ack", { method: "POST", headers: hdr, body: JSON.stringify({ id: op.id, result: res }) });
        });
      }).catch(function () {});
    }
    (function poll() {
      lget("/api/doc/ops?client=" + CID).then(function (d) { PY = d.py || PY; (d.ops || []).forEach(apply); })
        .catch(function () {}).then(function () { setTimeout(poll, 800); });
    })();
    push(true); showCode();
  })();
  var GH_LATEST = "https://api.github.com/repos/HenriGoudezeune/minimaple/releases/latest", LSUPD = "minimaple.upd";
  function vparts(v) { return (String(v).replace(/^v/i, "").split("-")[0].split(".").map(function (x) { return parseInt(x, 10) || 0; }).concat([0, 0, 0])).slice(0, 3); }
  function newer(a, b) { a = vparts(a); b = vparts(b); for (var i = 0; i < 3; i++) { if (a[i] !== b[i]) return a[i] > b[i]; } return false; }
  function checkUpdates(manual) {
    return fetch("/api/launcher/version", { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (cur) {
      if (!cur) { if (manual) openDialog("Updates", function (b) { b.appendChild(el("p", null, "Updates zijn er alleen in de app.")); }); return; }
      if (cur.kind === "dev" && !manual) return;
      return fetch(GH_LATEST, { headers: { Accept: "application/vnd.github+json" }, cache: "no-store" })
        .then(function (r) { if (!r.ok) throw new Error("GitHub antwoordde " + r.status); return r.json(); })
        .then(function (rel) {
          var nv = String(rel.tag_name || "").replace(/^v/, "");
          lsSet(LSUPD, { t: Date.now(), latest: nv });
          if (nv && newer(nv, cur.version)) { showUpdBadge(nv, cur); if (manual) updateDialog(nv, cur); }
          else if (manual) openDialog("Updates", function (b) {
            b.appendChild(el("p", null, "Je hebt de nieuwste versie (" + cur.version + (cur.kind === "dev" ? ", ontwikkelversie" : "") + ")."));
          });
        });
    }).catch(function (e) {
      if (manual) openDialog("Updates", function (b) { b.appendChild(el("p", null, "Controleren mislukt: " + e.message + ". Ben je online?")); });
    });
  }
  function showUpdBadge(nv, cur) {
    var b = $("st-upd"); b.hidden = false; b.textContent = "Nieuwe versie " + nv + ": Bijwerken";
    b.onclick = function () { updateDialog(nv, cur); };
  }
  function updateDialog(nv, cur) {
    openDialog("mini-Maple bijwerken", function (b) {
      b.appendChild(el("p", null, "Versie " + nv + " is beschikbaar. Je hebt " + cur.version + "."));
      if (!cur.asset) {
        var p = el("p"); p.innerHTML = "Deze kopie (" + (cur.kind === "win-zip" ? "zip-versie" : "ontwikkelversie") +
          ") kan zichzelf niet bijwerken. Download de nieuwe versie op <a href=\"https://maple.hydrargyrum.be/download\" target=\"_blank\" rel=\"noopener\">maple.hydrargyrum.be/download</a>.";
        b.appendChild(p); return;
      }
      b.appendChild(el("p", "upd-note", "Je werkbladen en tabbladen blijven bewaard; de uitvoer reken je daarna opnieuw uit. De download wordt gecontroleerd (grootte en SHA256)."));
      var go = el("button", "nbtn primary", "Bijwerken naar " + nv), bar = el("progress"), msg = el("p", "upd-msg"), pre = el("pre");
      go.type = "button"; bar.hidden = true; pre.hidden = true; bar.max = 1; bar.value = 0;
      b.appendChild(go); b.appendChild(bar); b.appendChild(msg); b.appendChild(pre);
      go.onclick = function () {
        go.disabled = true; msg.textContent = "Starten…";
        fetch("/api/launcher/update", { method: "POST", headers: { "X-MM-Token": MMTOK, "Content-Type": "application/json" }, body: "{}" })
          .then(function (r) { if (!r.ok && r.status !== 409) throw new Error("HTTP " + r.status); poll(); })
          .catch(function (e) { msg.textContent = "Bijwerken mislukt: " + e.message; go.disabled = false; });
      };
      function poll() {
        lget("/api/launcher/update").then(function (u) {
          msg.textContent = u.msg || "";
          bar.hidden = u.state !== "downloading";
          if (u.total) { bar.max = u.total; bar.value = u.done; msg.textContent += " " + Math.round(100 * u.done / u.total) + "% van " + (u.total / 1048576).toFixed(0) + " MB"; }
          if (u.cmd) { pre.hidden = false; pre.textContent = u.cmd; }
          if (u.state === "error") { go.disabled = false; go.textContent = "Opnieuw proberen"; return; }
          if (u.state === "restarting") { saveAll(); msg.textContent = u.msg + " Dit venster sluit zo."; return; }
          if (u.state === "manual" || u.state === "uptodate") return;
          setTimeout(poll, 600);
        }).catch(function () { msg.textContent = "De app is gestopt voor de update. Je mag dit venster sluiten."; });
      }
    });
  }
  CMD.checkupd = function () { checkUpdates(true); };
  if (IS_APP) {
    var us = lsGet(LSUPD, {});
    if (!us.t || Date.now() - us.t > 864e5) setTimeout(function () { checkUpdates(false); }, 3000);
    else if (us.latest) fetch("/api/launcher/version").then(function (r) { return r.ok ? r.json() : null; }).then(function (cur) {
      if (cur && cur.kind !== "dev" && newer(us.latest, cur.version)) showUpdBadge(us.latest, cur);
    }).catch(function () {});
  }
})();
