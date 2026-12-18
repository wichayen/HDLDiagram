// Simple Markdown editor page: one file, source with line numbers and highlighting, and an
// Obsidian-style preview (markdown.js). Talks to editor.py for open / save / hdldiagram.
"use strict";

(function () {
  const $ = (id) => document.getElementById(id);
  const src = $("src");
  const hl = $("hl");
  const code = src.parentElement;
  const preview = $("preview");
  const previewPane = preview.parentElement;
  const main = $("main");
  const root = document.documentElement;

  const doc = { path: null, name: "Untitled.md", saved: "" };

  // ------------------------------------------------------------------ server

  async function api(path, body) {
    const r = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-MD-Editor": "1" },
      body: JSON.stringify(body || {}),
    });
    const j = await r.json();
    if (j.error) throw new Error(j.error);
    return j;
  }
  const renderHdl = (source) => api("/api/render", { source });

  // ------------------------------------------------------------------ status

  let msgTimer = 0;
  function say(text, error = false) {
    const el = $("st-msg");
    el.textContent = text;
    el.className = error ? "error" : "";
    clearTimeout(msgTimer);
    msgTimer = setTimeout(() => (el.textContent = ""), error ? 8000 : 3000);
  }

  function updateTitle() {
    const dirty = src.value !== doc.saved;
    $("doc-name").textContent = doc.name;
    $("doc-name").title = doc.path || "Not saved yet";
    $("doc-name").classList.toggle("dirty", dirty);
    document.title = `${dirty ? "● " : ""}${doc.name} - Markdown Editor`;
  }

  function updateStatus() {
    const before = src.value.slice(0, src.selectionStart);
    const line = before.split("\n").length;
    const col = before.length - before.lastIndexOf("\n");
    const sel = src.selectionEnd - src.selectionStart;
    $("st-pos").textContent = `Ln ${line}, Col ${col}${sel ? ` (${sel} selected)` : ""}`;
    const words = (src.value.match(/[\p{L}\p{N}_]+/gu) || []).length;
    $("st-words").textContent = `${words} words, ${src.value.length} characters`;
    markCurrentLine(line - 1);
  }

  // ------------------------------------------------------------------ highlighting

  const escHtml = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

  /** Inline marks of one line of text (already outside code blocks). */
  function inline(s) {
    // Split off `code` first so nothing inside it is marked.
    return s
      .split(/(`+[^`]*`+)/)
      .map((part, i) => {
        if (i % 2) return `<span class="c">${escHtml(part)}</span>`;
        let h = escHtml(part);
        h = h.replace(/%%.*?%%/g, (m) => `<span class="cm">${m}</span>`);
        h = h.replace(/(!?\[\[)(.*?)(\]\])/g, '<span class="m">$1</span><span class="a">$2</span><span class="m">$3</span>');
        h = h.replace(/(!?\[)([^\]]*)(\]\()([^)\s]*)(\))/g, '<span class="m">$1</span><span class="a">$2</span><span class="m">$3$4$5</span>');
        h = h.replace(/(\*\*|__)(?=\S)(.+?\S)\1/g, '<span class="m">$1</span><span class="b">$2</span><span class="m">$1</span>');
        h = h.replace(/(^|[^*\w])([*_])(?=\S)(.+?\S)\2(?![*\w])/g, '$1<span class="m">$2</span><span class="i">$3</span><span class="m">$2</span>');
        h = h.replace(/~~(?=\S)(.+?\S)~~/g, '<span class="m">~~</span><span class="s">$1</span><span class="m">~~</span>');
        h = h.replace(/==(?=\S)(.+?\S)==/g, '<span class="m">==</span><span class="hm">$1</span><span class="m">==</span>');
        h = h.replace(/(^|\s)(#[\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu, '$1<span class="t">$2</span>');
        return h;
      })
      .join("");
  }

  /** Highlighted HTML, one div per source line (the div's ::before is the line number). */
  function highlight(text) {
    const lines = text.split("\n");
    const out = [];
    let fence = null; // the opening fence while inside a code block
    let front = lines[0] === "---"; // front matter at the very top
    let comment = false; // inside a %% block comment
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      let h;
      if (front) {
        h = `<span class="fm">${escHtml(l)}</span>`;
        if (i > 0 && /^---\s*$/.test(l)) front = false;
      } else if (fence) {
        if (new RegExp(`^ {0,3}${fence[0]}{${fence.length},}\\s*$`).test(l)) {
          fence = null;
          h = `<span class="f">${escHtml(l)}</span>`;
        } else h = `<span class="c">${escHtml(l)}</span>`;
      } else if (comment) {
        // Inside a %% block comment: an odd number of %% on the line closes it.
        h = `<span class="cm">${escHtml(l)}</span>`;
        if ((l.match(/%%/g) || []).length % 2) comment = false;
      } else if ((l.match(/%%/g) || []).length % 2) {
        // A %% that is not closed on this line starts a block comment.
        const at = l.lastIndexOf("%%");
        h = inline(l.slice(0, at)) + `<span class="cm">${escHtml(l.slice(at))}</span>`;
        comment = true;
      } else {
        const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(l);
        if (f) {
          fence = f[1];
          h = `<span class="f">${escHtml(f[1])}</span><span class="fl">${escHtml(f[2])}</span>`;
        } else if (/^#{1,6}\s/.test(l)) {
          const m = /^(#{1,6}\s)(.*)$/.exec(l);
          h = `<span class="h"><span class="m">${m[1]}</span>${inline(m[2])}</span>`;
        } else if (/^\s*>/.test(l)) {
          const m = /^(\s*(?:>\s?)+)(.*)$/.exec(l);
          const co = /^(\[![\w-]+\][+-]?)(.*)$/.exec(m[2]);
          h = `<span class="q">${escHtml(m[1])}</span>` + (co ? `<span class="t">${escHtml(co[1])}</span>${inline(co[2])}` : inline(m[2]));
        } else if (/^\s*([-*+]|\d+[.)])\s/.test(l)) {
          const m = /^(\s*(?:[-*+]|\d+[.)])\s)(\[[ xX]\]\s)?(.*)$/.exec(l);
          h = `<span class="t">${escHtml(m[1])}</span>${m[2] ? `<span class="t">${escHtml(m[2])}</span>` : ""}${inline(m[3])}`;
        } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) {
          h = `<span class="m">${escHtml(l)}</span>`;
        } else h = inline(l);
      }
      out.push(`<div class="l">${h || ""}</div>`);
    }
    return out.join("");
  }

  let curLine = -1;
  function markCurrentLine(n) {
    if (n === curLine) return;
    hl.children[curLine]?.classList.remove("cur");
    hl.children[n]?.classList.add("cur");
    curLine = n;
  }

  function syncLayer() {
    hl.style.width = `${src.clientWidth}px`;
    hl.style.transform = `translate(${-src.scrollLeft}px, ${-src.scrollTop}px)`;
  }

  function refreshSource() {
    hl.innerHTML = highlight(src.value);
    curLine = -1;
    syncLayer();
    updateStatus();
  }

  // ------------------------------------------------------------------ preview

  let renderTimer = 0;
  let previous = null; // diagrams of the last preview, shown while new ones draw
  const folds = new Map(); // callouts the reader opened or closed
  const isDark = () => root.classList.contains("dark");

  function renderPreview() {
    if (main.classList.contains("mode-source")) return;
    const keep = previewPane.scrollTop;
    const r = window.mdRender.render(src.value);
    previous = [...preview.querySelectorAll(".diagram[data-kind]")].map((el) => ({ kind: el.dataset.kind, html: el.innerHTML }));
    preview.innerHTML = r.html;
    window.mdRender.callouts(preview, folds);
    for (const a of preview.querySelectorAll("a[href]")) {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    }
    window.mdRender.fillDiagrams(preview, r.sources, { dark: isDark(), renderHdl, previous });
    previewPane.scrollTop = keep;
  }
  const schedulePreview = (ms = 200) => {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(renderPreview, ms);
  };

  // Tick a task in the preview: toggles '[ ]' / '[x]' on its source line.
  preview.addEventListener("click", (e) => {
    const box = e.target.closest('li.task > input[type="checkbox"]');
    if (box) {
      e.preventDefault();
      const n = +box.parentElement.dataset.line;
      const start = lineStart(n);
      const end = src.value.indexOf("\n", start);
      const line = src.value.slice(start, end < 0 ? undefined : end);
      const m = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])\]/.exec(line);
      if (m) replaceRange(start + m[1].length, start + m[1].length + 1, m[2] === " " ? "x" : " ", false);
      return;
    }
    if (e.target.closest("a.internal-link")) say("Links to other notes open in Obsidian; this editor edits one file.");
  });

  // Double-click in the preview: put the cursor on that source line.
  preview.addEventListener("dblclick", (e) => {
    const el = e.target.closest("[data-line]");
    if (!el || main.classList.contains("mode-reading")) return;
    const pos = lineStart(+el.dataset.line);
    src.focus();
    src.setSelectionRange(pos, pos);
    scrollToLine(+el.dataset.line);
    updateStatus();
  });

  // ------------------------------------------------------------------ scroll sync (source -> preview)

  function topSourceLine() {
    const y = src.scrollTop;
    const ls = hl.children;
    let lo = 0;
    let hi = ls.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ls[mid].offsetTop <= y + 12) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  function scrollToLine(n) {
    const el = hl.children[n];
    if (el) src.scrollTop = Math.max(0, el.offsetTop - src.clientHeight / 3);
  }

  let syncing = false;
  src.addEventListener("scroll", () => {
    syncLayer();
    if (!main.classList.contains("mode-split") || syncing) return;
    syncing = true;
    requestAnimationFrame(() => {
      syncing = false;
      const line = topSourceLine();
      const els = [...preview.querySelectorAll("[data-line]")];
      let best = null;
      for (const el of els) {
        if (+el.dataset.line <= line) best = el;
        else break;
      }
      if (src.scrollTop < 5) previewPane.scrollTop = 0;
      else if (best) previewPane.scrollTop = best.getBoundingClientRect().top - preview.getBoundingClientRect().top - 12;
    });
  });

  // ------------------------------------------------------------------ editing

  function lineStart(n) {
    let p = 0;
    for (let i = 0; i < n; i++) {
      const nl = src.value.indexOf("\n", p);
      if (nl < 0) return src.value.length;
      p = nl + 1;
    }
    return p;
  }

  /** Replace text through the browser's editing commands, so Ctrl+Z undoes it. */
  function replaceRange(start, end, text, select = true) {
    const keepStart = src.selectionStart;
    const keepEnd = src.selectionEnd;
    src.focus();
    src.setSelectionRange(start, end);
    if (!document.execCommand("insertText", false, text)) {
      src.setRangeText(text, start, end, "end");
      src.dispatchEvent(new Event("input"));
    }
    if (!select) src.setSelectionRange(keepStart, keepEnd);
  }

  /** Wrap the selection in marks (or unwrap it when it is already wrapped). */
  function wrapSelection(mark, after = mark) {
    const s = src.selectionStart;
    const e = src.selectionEnd;
    const v = src.value;
    if (v.slice(s - mark.length, s) === mark && v.slice(e, e + after.length) === after) {
      replaceRange(s - mark.length, e + after.length, v.slice(s, e));
      src.setSelectionRange(s - mark.length, e - mark.length);
      return;
    }
    replaceRange(s, e, mark + v.slice(s, e) + after);
    src.setSelectionRange(s + mark.length, e + mark.length);
  }

  /** Indent or outdent the selected lines. */
  function indentLines(out) {
    const v = src.value;
    const s = v.lastIndexOf("\n", src.selectionStart - 1) + 1;
    let e = src.selectionEnd;
    if (e > s && v[e - 1] === "\n") e--;
    const lineEnd = v.indexOf("\n", e) < 0 ? v.length : v.indexOf("\n", e);
    const block = v.slice(s, lineEnd);
    const next = block
      .split("\n")
      .map((l) => (out ? l.replace(/^(\t| {1,4})/, "") : "\t" + l))
      .join("\n");
    replaceRange(s, lineEnd, next);
    src.setSelectionRange(s, s + next.length);
  }

  /** Enter: continue a list, task or quote; Enter on an empty item ends the list. */
  function newline() {
    const v = src.value;
    const pos = src.selectionStart;
    const ls = v.lastIndexOf("\n", pos - 1) + 1;
    const line = v.slice(ls, pos);
    const m = /^(\s*)((?:>\s?)+|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|(\d+)([.)])\s+)/.exec(line);
    if (!m || src.selectionEnd !== pos) return false;
    if (line.trim() === m[2].trim()) {
      // Empty item: remove the marker instead of adding another.
      replaceRange(ls, pos, "");
      return true;
    }
    let mark = m[2];
    if (m[3]) mark = `${+m[3] + 1}${m[4]} `;
    mark = mark.replace(/\[[xX]\]/, "[ ]");
    replaceRange(pos, pos, "\n" + m[1] + mark);
    return true;
  }

  src.addEventListener("keydown", (e) => {
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.key === "Tab" && !ctrl) {
      e.preventDefault();
      if (e.shiftKey || src.selectionStart !== src.selectionEnd) indentLines(e.shiftKey);
      else replaceRange(src.selectionStart, src.selectionEnd, "\t");
    } else if (e.key === "Enter" && !ctrl && !e.shiftKey && !e.altKey) {
      if (newline()) e.preventDefault();
    } else if (ctrl && !e.shiftKey && e.key.toLowerCase() === "b") {
      e.preventDefault();
      wrapSelection("**");
    } else if (ctrl && !e.shiftKey && e.key.toLowerCase() === "i") {
      e.preventDefault();
      wrapSelection("*");
    } else if (ctrl && !e.shiftKey && e.key.toLowerCase() === "k") {
      e.preventDefault();
      const s = src.selectionStart;
      const t = src.value.slice(s, src.selectionEnd);
      replaceRange(s, src.selectionEnd, `[${t}](url)`);
      src.setSelectionRange(s + t.length + 3, s + t.length + 6);
    }
  });

  src.addEventListener("input", () => {
    refreshSource();
    updateTitle();
    schedulePreview();
    if (!doc.path) localStorage.setItem("md-draft", src.value);
  });
  for (const ev of ["keyup", "click", "select"]) src.addEventListener(ev, updateStatus);
  new ResizeObserver(syncLayer).observe(src);

  // ------------------------------------------------------------------ files

  function load(file) {
    doc.path = file.path || null;
    doc.name = file.name || "Untitled.md";
    doc.saved = file.text;
    src.value = file.text;
    src.setSelectionRange(0, 0);
    src.scrollTop = 0;
    previous = null;
    folds.clear();
    refreshSource();
    updateTitle();
    renderPreview();
  }

  const unsavedOk = () => src.value === doc.saved || confirm(`Discard the changes to ${doc.name}?`);

  async function newDoc() {
    if (!unsavedOk()) return;
    await api("/api/new");
    localStorage.removeItem("md-draft");
    load({ text: "" });
    src.focus();
  }

  async function openDoc() {
    if (!unsavedOk()) return;
    try {
      const r = await api("/api/open");
      if (r.cancelled) return;
      load(r);
      say(`Opened ${r.path}`);
    } catch (e) {
      say(e.message, true);
    }
  }

  async function saveDoc(as = false) {
    try {
      const text = src.value;
      const r = await api("/api/save", { text, as });
      if (r.cancelled) return;
      doc.path = r.path;
      doc.name = r.name;
      doc.saved = text;
      localStorage.removeItem("md-draft");
      updateTitle();
      say(`Saved ${r.path}`);
    } catch (e) {
      say(e.message, true);
    }
  }

  $("btn-new").onclick = newDoc;
  $("btn-open").onclick = openDoc;
  $("btn-save").onclick = () => saveDoc(false);
  $("btn-save-as").onclick = () => saveDoc(true);
  $("btn-print").onclick = () => {
    if (main.classList.contains("mode-source")) setMode("split");
    renderPreview();
    setTimeout(() => window.print(), 300);
  };
  window.addEventListener("beforeunload", (e) => {
    if (src.value !== doc.saved && doc.path) e.preventDefault();
  });

  // ------------------------------------------------------------------ view

  let lastEditMode = "split";
  function setMode(mode) {
    main.className = `mode-${mode}`;
    if (mode !== "reading") lastEditMode = mode;
    for (const b of document.querySelectorAll(".modes button")) b.classList.toggle("active", b.dataset.mode === mode);
    localStorage.setItem("md-mode", mode);
    if (mode !== "source") renderPreview();
    if (mode !== "reading") {
      syncLayer();
      src.focus();
    }
  }
  for (const b of document.querySelectorAll(".modes button")) b.onclick = () => setMode(b.dataset.mode);

  function setWrap(on) {
    code.classList.toggle("nowrap", !on);
    $("btn-wrap").classList.toggle("active", on);
    localStorage.setItem("md-wrap", on ? "1" : "0");
    syncLayer();
  }
  $("btn-wrap").onclick = () => setWrap(code.classList.contains("nowrap"));

  function setTheme(dark) {
    root.classList.toggle("dark", dark);
    localStorage.setItem("md-theme", dark ? "dark" : "light");
    renderPreview();
  }
  $("btn-theme").onclick = () => setTheme(!isDark());

  // Divider: drag to share the width between source and preview.
  $("divider").addEventListener("pointerdown", (e) => {
    const d = e.currentTarget;
    d.setPointerCapture(e.pointerId);
    d.classList.add("dragging");
    const move = (ev) => {
      const r = main.getBoundingClientRect();
      const pct = Math.min(85, Math.max(15, ((ev.clientX - r.left) / r.width) * 100));
      document.querySelector(".source-pane").style.flex = `0 0 ${pct}%`;
      syncLayer();
    };
    const up = () => {
      d.classList.remove("dragging");
      d.removeEventListener("pointermove", move);
      d.removeEventListener("pointerup", up);
    };
    d.addEventListener("pointermove", move);
    d.addEventListener("pointerup", up);
  });

  document.addEventListener("keydown", (e) => {
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (ctrl && k === "s") {
      e.preventDefault();
      saveDoc(e.shiftKey);
    } else if (ctrl && k === "o") {
      e.preventDefault();
      openDoc();
    } else if (ctrl && k === "n" && !e.shiftKey) {
      e.preventDefault();
      newDoc();
    } else if (ctrl && k === "e") {
      e.preventDefault();
      setMode(main.classList.contains("mode-reading") ? lastEditMode : "reading");
    } else if (ctrl && k === "p") {
      e.preventDefault();
      $("btn-print").click();
    } else if (e.altKey && k === "z") {
      e.preventDefault();
      setWrap(code.classList.contains("nowrap"));
    }
  });

  // ------------------------------------------------------------------ start

  (async function start() {
    const theme = localStorage.getItem("md-theme");
    root.classList.toggle("dark", theme ? theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches);
    setWrap(localStorage.getItem("md-wrap") !== "0");
    let state = {};
    try {
      state = await (await fetch("/api/state")).json();
    } catch {
      say("Cannot reach the editor server.", true);
    }
    if (state.file) load(state.file);
    else {
      load({ text: "" });
      const draft = localStorage.getItem("md-draft");
      if (draft) {
        src.value = draft; // unsaved draft from last time: shown as changed
        refreshSource();
        updateTitle();
      }
    }
    if (state.error) say(state.error, true);
    setMode(localStorage.getItem("md-mode") || "split");
  })();
})();
