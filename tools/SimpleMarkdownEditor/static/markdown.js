// Markdown -> HTML for the preview, with the Obsidian extras people use most:
//   front matter (shown as properties), ==highlight==, [[wiki links]] and ![[embeds]], #tags,
//   %%comments%%, - [ ] tasks (clickable), > [!note] callouts (foldable with + / -),
//   and ```mermaid, ```wavedrom and ```hdldiagram blocks drawn as diagrams.
// Block elements carry data-line (0-based source line) for scroll sync and task toggling.
// Uses markdownit, DOMPurify, mermaid, wavedrom and WaveSkin (globals from /lib).
"use strict";

(function () {
  const md = window.markdownit({ html: true, linkify: true, breaks: true });
  const esc = md.utils.escapeHtml;
  const IMAGE = /\.(png|jpe?g|gif|svg|webp|bmp)$/i;
  const DIAGRAMS = new Set(["mermaid", "wavedrom", "hdldiagram"]);
  /** Blocks drawn by the page's own code (addKind): kind -> source -> HTML. */
  const KINDS = new Map();

  /** A relative path of the note's folder -> URL served by the editor (/doc/<folder>/...). */
  let docBase = "/doc/-/";
  function docUrl(p) {
    if (/^([a-z][\w+.-]*:|\/|#)/i.test(p)) return p;
    return docBase + p.split("/").map((s) => encodeURIComponent(decodeURIComponentSafe(s))).join("/");
  }
  function decodeURIComponentSafe(s) {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  }

  // ---- inline rules

  // ==highlight==
  md.inline.ruler.before("emphasis", "mark", (state, silent) => {
    const s = state.src;
    if (s.charCodeAt(state.pos) !== 0x3d || s.charCodeAt(state.pos + 1) !== 0x3d) return false;
    const m = /^==(?=\S)([\s\S]*?\S)==/.exec(s.slice(state.pos));
    if (!m) return false;
    if (!silent) {
      const max = state.posMax;
      state.push("mark_open", "mark", 1);
      state.pos += 2;
      state.posMax = state.pos + m[1].length;
      state.md.inline.tokenize(state);
      state.posMax = max;
      state.push("mark_close", "mark", -1);
    }
    state.pos += silent ? m[0].length : 2;
    return true;
  });

  // [[note]], [[note|alias]], ![[image.png|300]], ![[note]]
  md.inline.ruler.before("link", "wikilink", (state, silent) => {
    const m = /^(!?)\[\[([^\]\n|#]*)(#[^\]\n|]*)?(?:\|([^\]\n]*))?\]\]/.exec(state.src.slice(state.pos));
    if (!m) return false;
    if (!silent) {
      const [, bang, target, heading = "", alias] = m;
      const t = state.push("html_inline", "", 0);
      if (bang && IMAGE.test(target)) {
        const w = /^\d+(x\d+)?$/.test(alias || "") ? ` width="${alias.split("x")[0]}"` : "";
        t.content = `<img src="${esc(docUrl(target.trim()))}" alt="${esc(target)}"${w}>`;
      } else {
        // [[#Heading]] (same note) reads as "Heading"; [[note#Heading]] as "note > Heading".
        const path = heading.slice(1).split("#").filter(Boolean).join(" > ");
        const text = alias || (target.trim() ? (target + (path ? " > " + path : "")).trim() : path);
        t.content = `<a class="internal-link" data-href="${esc(target.trim() + heading)}" title="${esc(target + heading)}">${esc(text)}</a>`;
      }
    }
    state.pos += m[0].length;
    return true;
  });

  // #tag (after a space or at the start; not a heading, which is a block rule)
  md.inline.ruler.push("tag", (state, silent) => {
    if (state.src.charCodeAt(state.pos) !== 0x23) return false;
    if (state.pos > 0 && !/\s/.test(state.src[state.pos - 1])) return false;
    const m = /^#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/u.exec(state.src.slice(state.pos));
    if (!m) return false;
    if (!silent) state.push("html_inline", "", 0).content = `<a class="tag">#${esc(m[1])}</a>`;
    state.pos += m[0].length;
    return true;
  });

  // ---- tasks, image paths, source lines

  md.core.ruler.push("obsidian", (state) => {
    const toks = state.tokens;
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (t.map && t.nesting >= 0 && t.type !== "inline") t.attrSet("data-line", String(t.map[0] + state.env.lineOffset));
      if (t.type !== "inline") continue;
      // - [ ] task / - [x] done
      const li = toks[i - 2];
      const m = /^\[([ xX])\]\s/.exec(t.content);
      if (m && li && li.type === "list_item_open" && toks[i - 1].type === "paragraph_open" && t.children.length && t.children[0].type === "text") {
        const done = m[1] !== " ";
        li.attrJoin("class", done ? "task done" : "task");
        t.children[0].content = t.children[0].content.slice(m[0].length);
        const box = new state.Token("html_inline", "", 0);
        box.content = `<input type="checkbox"${done ? " checked" : ""}>`;
        t.children.unshift(box);
      }
      for (const c of t.children || []) {
        if (c.type === "image") c.attrSet("src", docUrl(c.attrGet("src")));
      }
    }
  });

  // ```mermaid / ```wavedrom / ```hdldiagram (and kinds added by the page, as ```tinycalc): a
  // placeholder the page fills in (fillDiagrams)
  const fence = md.renderer.rules.fence;
  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const t = tokens[idx];
    const lang = t.info.trim().split(/\s+/)[0].toLowerCase();
    if (!DIAGRAMS.has(lang)) return fence(tokens, idx, options, env, self);
    env.sources.push(t.content);
    return `<div class="diagram ${lang}" data-kind="${lang}" data-src="${env.sources.length - 1}" data-line="${t.attrGet("data-line")}"></div>\n`;
  };

  // ---- front matter and comments

  /** Leading '---' YAML block -> properties table; its lines stay as blank lines. */
  function frontMatter(text) {
    const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/.exec(text);
    if (!m) return { text, props: "" };
    const rows = m[1]
      .split("\n")
      .map((l) => /^([\w -]+):\s*(.*)$/.exec(l))
      .filter(Boolean)
      .map(([, k, v]) => `<div><span class="k">${esc(k.trim())}</span><span>${esc(v.replace(/^["']|["']$/g, ""))}</span></div>`);
    const blank = "\n".repeat(m[0].split("\n").length - 1);
    return { text: blank + text.slice(m[0].length), props: rows.length ? `<div class="properties">${rows.join("")}</div>` : "" };
  }

  /** %% comments %% are hidden; line breaks inside are kept so line numbers still match. */
  const dropComments = (text) => text.replace(/%%[\s\S]*?%%/g, (c) => "\n".repeat((c.match(/\n/g) || []).length));

  // ---- callouts (on the DOM, after sanitising)

  /** `folds` (source line -> folded) keeps the folds the reader changed across re-renders. */
  function callouts(root, folds = new Map()) {
    for (const bq of root.querySelectorAll("blockquote")) {
      const p = bq.firstElementChild;
      if (!p || p.tagName !== "P" || !p.firstChild || p.firstChild.nodeType !== Node.TEXT_NODE) continue;
      const m = /^\[!([\w-]+)\]([+-]?)[ \t]*/.exec(p.firstChild.data);
      if (!m) continue;
      p.firstChild.data = p.firstChild.data.slice(m[0].length);
      const box = document.createElement("div");
      box.className = "callout";
      const type = m[1].toLowerCase();
      box.dataset.callout = type;
      if (bq.dataset.line) box.dataset.line = bq.dataset.line;
      const title = document.createElement("div");
      title.className = "callout-title";
      // The title is the rest of the first line.
      while (p.firstChild && p.firstChild.nodeName !== "BR") title.appendChild(p.firstChild);
      if (p.firstChild) p.firstChild.remove();
      if (!title.textContent.trim()) title.textContent = type.charAt(0).toUpperCase() + type.slice(1);
      const content = document.createElement("div");
      content.className = "callout-content";
      if (p.textContent.trim() || p.children.length) content.appendChild(p);
      else p.remove();
      while (bq.firstChild) content.appendChild(bq.firstChild);
      box.append(title, content);
      if (m[2]) {
        box.classList.add("foldable");
        const line = box.dataset.line;
        if (folds.has(line) ? folds.get(line) : m[2] === "-") box.classList.add("folded");
        title.addEventListener("click", () => folds.set(line, box.classList.toggle("folded")));
      }
      bq.replaceWith(box);
    }
  }

  /** Markdown text -> { html (sanitised), sources (diagram code by data-src) }. */
  function render(text) {
    const fm = frontMatter(dropComments(text));
    const env = { sources: [], lineOffset: 0 };
    const html = fm.props + md.render(fm.text, env);
    return {
      html: window.DOMPurify.sanitize(html, { ADD_ATTR: ["target"], FORBID_TAGS: ["style"] }),
      sources: env.sources,
    };
  }

  // ---- diagrams

  /**
   * WaveDrom source is a JavaScript object literal (unquoted keys, single quotes, comments,
   * trailing commas). Turn it into JSON instead of running it as code.
   */
  function looseJson(src) {
    let out = "";
    for (let i = 0; i < src.length; ) {
      const c = src[i];
      if (c === "/" && src[i + 1] === "/") {
        while (i < src.length && src[i] !== "\n") i++;
      } else if (c === "/" && src[i + 1] === "*") {
        const e = src.indexOf("*/", i + 2);
        i = e < 0 ? src.length : e + 2;
      } else if (c === '"' || c === "'") {
        let s = "";
        for (i++; i < src.length && src[i] !== c; i++) {
          if (src[i] === "\\" && i + 1 < src.length) s += src[i] + src[++i];
          else s += src[i] === '"' ? '\\"' : src[i];
        }
        i++;
        out += '"' + s.replace(/\\'/g, "'") + '"';
      } else if (/[A-Za-z_$]/.test(c)) {
        let w = "";
        while (i < src.length && /[\w$]/.test(src[i])) w += src[i++];
        out += /^(true|false|null)$/.test(w) ? w : JSON.stringify(w);
      } else {
        out += c;
        i++;
      }
    }
    return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
  }

  const cache = new Map(); // kind + theme + source -> { html } | { error }
  let waveIndex = 0;
  let mermaidTheme = null;
  let mermaidId = 0;

  async function draw(kind, src, dark, renderHdl) {
    if (KINDS.has(kind)) return { html: KINDS.get(kind)(src) };
    if (kind === "mermaid") {
      const theme = dark ? "dark" : "default";
      if (mermaidTheme !== theme) {
        window.mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme, suppressErrorRendering: true });
        mermaidTheme = theme;
      }
      const id = `mmd-${++mermaidId}`;
      try {
        return { html: (await window.mermaid.render(id, src)).svg };
      } finally {
        document.getElementById(id)?.remove();
        document.getElementById("d" + id)?.remove();
      }
    }
    if (kind === "wavedrom") {
      const holder = document.createElement("div");
      window.wavedrom.renderWaveElement(waveIndex++, looseJson(src), holder, window.WaveSkin);
      return { html: holder.innerHTML };
    }
    // hdldiagram: the plugin's own renderer, through the editor's server
    const r = await renderHdl(src);
    const errors = (r.diagnostics || []).filter((d) => d.severity === "error");
    const list = (ds, cls) => ds.map((d) => `<div class="${cls}">line ${d.line}: ${esc(d.message)}</div>`).join("");
    if (!r.svg) return { error: `<b>hdldiagram</b>\n${list(errors.length ? errors : r.diagnostics || [], "")}` };
    const warns = (r.diagnostics || []).filter((d) => d.severity === "warning");
    return { html: r.svg + (warns.length ? `<div class="diagram-error">${list(warns, "warn")}</div>` : "") };
  }

  const keyOf = (kind, src, dark) => `${kind}|${kind === "mermaid" ? dark : ""}|${src}`;

  /** A drawn diagram from the cache ({ html } or { error }), or undefined. */
  const peekDiagram = (kind, src, dark) => cache.get(keyOf(kind, src, dark));

  /** Draw one diagram (cached): resolves to { html } or { error }. */
  function diagram(kind, src, { dark, renderHdl }) {
    const key = keyOf(kind, src, dark);
    if (cache.has(key)) return Promise.resolve(cache.get(key));
    return draw(kind, src, dark, renderHdl)
      .catch((e) => ({ error: `<b>${kind}</b>\n${esc(e && e.message ? e.message : String(e))}` }))
      .then((r) => {
        cache.set(key, r);
        if (cache.size > 200) cache.delete(cache.keys().next().value);
        return r;
      });
  }

  /**
   * Fill the diagram placeholders of `root`. Ready diagrams come from the cache at once; the
   * others keep what was there before (dimmed) until they are drawn, so typing does not flicker.
   */
  function fillDiagrams(root, sources, { dark, renderHdl, previous, onShow }) {
    const jobs = [];
    root.querySelectorAll(".diagram[data-kind]").forEach((el, n) => {
      const kind = el.dataset.kind;
      const src = sources[+el.dataset.src];
      const key = keyOf(kind, src, dark);
      const show = (r) => {
        el.classList.remove("pending");
        if (r.error) el.innerHTML = `<div class="diagram-error">${r.error}</div>`;
        else el.innerHTML = r.html;
        if (onShow) onShow(el, kind, src, !!r.error);
      };
      if (cache.has(key)) return show(cache.get(key));
      if (previous && previous[n] && previous[n].kind === kind) {
        el.innerHTML = previous[n].html;
        el.classList.add("pending");
      }
      jobs.push(diagram(kind, src, { dark, renderHdl }).then((r) => el.isConnected && show(r)));
    });
    return Promise.all(jobs);
  }

  /** Where the shown note's images are: its folder's URL (each tab has its own folder). */
  function setDocBase(base) {
    docBase = base;
  }
  /** A block kind drawn by `draw(source)` -> HTML (cached, as diagrams are). */
  function addKind(kind, drawKind) {
    DIAGRAMS.add(kind);
    KINDS.set(kind, drawKind);
  }
  window.mdRender = { render, callouts, fillDiagrams, diagram, peekDiagram, docUrl, setDocBase, addKind };
})();
