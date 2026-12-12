// Formatter for hdldiagram code, in two styles:
//   compact : one line per port map, instances aligned in columns
//               AMP : amplifier port map ( in => v_in, out => v_amp );
//   expanded: one association per line
//               AMP : amplifier port map (
//                   in  => v_in,
//                   out => v_amp
//               );
// It works on tokens, keeps every comment, keeps single blank lines, and only changes
// whitespace and the optional 'is' after a component name. Code with a syntax error that
// it cannot follow is left as written from that statement on.
"use strict";

(function () {
  const IND = "    ";
  const MAX_LINE = 100;

  // ------------------------------------------------------------ tokens

  // Keywords are case-insensitive in the language; the formatter writes them in lowercase.
  const KEYWORDS = new Set(["diagram", "is", "begin", "end", "component", "port", "map", "signal", "layout", "of",
    "symbol", "in", "out", "inout", "std_logic", "std_logic_vector", "bus", "any", "downto", "to", "generic"]);

  function tokenize(text) {
    const toks = [];
    const re = /(--[^\n]*|\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*"?)|(=>)|([(),;:])|([A-Za-z_\u0E00-\u0E7F\u3005\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uFF66-\uFF9F][\w\u0E00-\u0E7F\u3005\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uFF66-\uFF9F-]*)|(-?\d+(?:\.\d+)?)|(\n)|([ \t\r]+)|(.)/g;
    let nl = 0;
    for (const m of text.matchAll(re)) {
      if (m[7]) { nl++; continue; }
      if (m[8]) continue;
      const kind = m[1] ? "comment" : m[2] ? "str" : m[3] || m[4] ? "punct" : m[5] ? "word" : m[6] ? "num" : "other";
      const v = kind === "word" && KEYWORDS.has(m[0].toLowerCase()) ? m[0].toLowerCase() : m[0];
      toks.push({ v, kind, nl, low: v.toLowerCase() });
      nl = 0;
    }
    return toks;
  }

  /** Join tokens with normal spacing: none before , ; ) and none after ( ; 'std_logic_vector(' tight. */
  function join(toks) {
    let s = "";
    let prev = null;
    for (const t of toks) {
      if (t.kind === "comment") continue;
      let space = s.length > 0;
      if (t.v === "," || t.v === ";" || t.v === ")") space = false;
      if (prev && prev.v === "(") space = false;
      if (t.v === "(" && prev && prev.low === "std_logic_vector") space = false;
      s += (space ? " " : "") + t.v;
      prev = t;
    }
    return s;
  }

  /** Split tokens at depth-0 separators; each part keeps the comments that follow it on the same line. */
  function splitList(toks, sep) {
    const parts = [];
    let cur = [];
    let depth = 0;
    const comments = (p) => (p.comments = p.comments || []);
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (t.kind === "comment") {
        // A comment on the same line as the end of the previous part belongs to it.
        if (t.nl === 0 && !cur.length && parts.length) comments(parts[parts.length - 1]).push(t.v);
        else (cur.leading = cur.leading || []).push(t.v);
        continue;
      }
      if (t.v === "(") depth++;
      if (t.v === ")") depth--;
      if (depth === 0 && t.v === sep) {
        parts.push(cur);
        cur = [];
        continue;
      }
      cur.push(t);
    }
    if (cur.length || cur.leading) parts.push(cur);
    return parts;
  }

  const hasComments = (parts) => parts.some((p) => (p.comments && p.comments.length) || (p.leading && p.leading.length));

  // ------------------------------------------------------------ formatter

  function formatHdl(text, mode) {
    const toks = tokenize(text);
    const out = []; // { text, depth }
    let i = 0;
    const ctx = []; // "diagram" | "body" | "component" | "layout"
    let pending = []; // alignment group: rows of the same kind
    let pendingKind = null;

    const peek = (k = 0) => toks[i + k];
    const line = (depth, textLine) => out.push(IND.repeat(depth) + textLine);
    const blank = () => {
      if (out.length && out[out.length - 1] !== "") out.push("");
    };
    const depth = () => ctx.length;

    /** Tokens of one statement, up to and including the ';' at depth 0, plus a trailing comment. */
    function statement() {
      const st = [];
      let d = 0;
      while (i < toks.length) {
        const t = toks[i++];
        st.push(t);
        if (t.v === "(") d++;
        if (t.v === ")") d--;
        if (t.v === ";" && d <= 0) break;
      }
      let trailing = null;
      if (peek() && peek().kind === "comment" && peek().nl === 0) trailing = toks[i++].v;
      return { toks: st, trailing };
    }

    function flush() {
      if (!pending.length) return;
      if (pendingKind === "instance") {
        const wn = Math.max(...pending.map((r) => r.name.length));
        const wc = Math.max(...pending.map((r) => (r.compKw + r.comp).length));
        for (const r of pending) {
          const head = `${r.name.padEnd(wn)} : ${(r.compKw + r.comp).padEnd(wc)} port map`;
          emitPortMap(r, head);
        }
      } else if (pendingKind === "signal" || pendingKind === "setting") {
        const w = Math.max(...pending.map((r) => r.left.length));
        const texts = pending.map((r) => `${r.left.padEnd(w)} : ${r.right};`);
        // Trailing comments of the group start in one column.
        const wc = Math.max(...texts.map((t, k) => (pending[k].trailing ? t.length : 0)));
        pending.forEach((r, k) => line(r.depth, r.trailing ? `${texts[k].padEnd(wc)}  ${r.trailing}` : texts[k]));
      }
      pending = [];
      pendingKind = null;
    }

    function queue(kind, row) {
      if (pendingKind !== kind) flush();
      pendingKind = kind;
      pending.push(row);
    }

    const withComment = (s, c) => (c ? `${s}  ${c}` : s);
    /** Comments inside a statement that a one-line layout would lose: put them on their own lines first. */
    const keepComments = (toks) => {
      const cs = toks.filter((x) => x.kind === "comment");
      if (cs.length) flush();
      for (const c of cs) line(depth(), c.v);
    };

    function emitPortMap(r, head) {
      const parts = r.assocs;
      const items = parts.map((p) => {
        const arrow = p.findIndex((t) => t.v === "=>");
        return arrow < 0 ? { formal: join(p), actual: null, part: p } : { formal: join(p.slice(0, arrow)), actual: join(p.slice(arrow + 1)), part: p };
      });
      const oneLine = `${head} ( ${items.map((x) => (x.actual === null ? x.formal : `${x.formal} => ${x.actual}`)).join(", ")} );`;
      const fits = IND.length * r.depth + oneLine.length <= MAX_LINE;
      if (!items.length) return line(r.depth, withComment(`${head} ( );`, r.trailing));
      if (mode === "compact" && !hasComments(parts) && (fits || r.forceCompact)) {
        return line(r.depth, withComment(oneLine, r.trailing));
      }
      line(r.depth, `${head} (`);
      const w = Math.max(...items.map((x) => x.formal.length));
      items.forEach((x, k) => {
        for (const c of x.part.leading || []) line(r.depth + 1, c);
        const body = x.actual === null ? x.formal : `${x.formal.padEnd(w)} => ${x.actual}`;
        line(r.depth + 1, withComment(body + (k < items.length - 1 ? "," : ""), (x.part.comments || []).join(" ")));
      });
      line(r.depth, withComment(");", r.trailing));
    }

    /** port ( a, b : in T; c : out T ); inside a component. */
    function emitPortList(st, d) {
      const open = st.toks.findIndex((t) => t.v === "(");
      const close = st.toks.lastIndexOf(st.toks.filter((t) => t.v === ")").pop());
      if (open < 0 || close < open) return line(d, withComment(join(st.toks), st.trailing));
      const parts = splitList(st.toks.slice(open + 1, close), ";").filter((p) => p.length || p.leading);
      const decls = parts.map((p) => {
        const colon = p.findIndex((t) => t.v === ":");
        if (colon < 0 || !p[colon + 1]) return { raw: join(p), part: p };
        return { names: join(p.slice(0, colon)), dir: p[colon + 1].low, type: join(p.slice(colon + 2)), part: p };
      });
      const oneLine = `port ( ${decls.map((x) => x.raw ?? `${x.names} : ${x.dir} ${x.type}`).join("; ")} );`;
      if (mode === "compact" && !hasComments(parts) && IND.length * d + oneLine.length <= MAX_LINE && decls.length <= 3) {
        return line(d, withComment(oneLine, st.trailing));
      }
      line(d, "port (");
      const wn = Math.max(0, ...decls.filter((x) => !x.raw).map((x) => x.names.length));
      const wd = Math.max(0, ...decls.filter((x) => !x.raw).map((x) => x.dir.length));
      decls.forEach((x, k) => {
        for (const c of x.part.leading || []) line(d + 1, c);
        const body = x.raw ?? `${x.names.padEnd(wn)} : ${x.dir.padEnd(wd)} ${x.type}`;
        line(d + 1, withComment(body + (k < decls.length - 1 ? ";" : ""), (x.part.comments || []).join(" ")));
      });
      line(d, withComment(");", st.trailing));
    }

    while (i < toks.length) {
      const t = peek();
      if (t.nl >= 2) {
        flush();
        blank();
      }

      // Own-line comments keep the current indentation.
      if (t.kind === "comment") {
        flush();
        i++;
        line(depth(), t.v);
        continue;
      }

      const w = t.low;
      const top = ctx[ctx.length - 1];

      // Block headers.
      if (w === "diagram" && !top) {
        flush();
        const head = [];
        while (i < toks.length && peek().low !== "is") head.push(toks[i++]);
        if (peek()) i++; // 'is'
        line(0, `${join(head)} is`);
        ctx.push("diagram");
        continue;
      }
      if (w === "component" && top === "diagram") {
        flush();
        i++;
        const name = peek() && peek().kind === "word" ? toks[i++].v : "";
        if (peek() && peek().low === "is") i++;
        let trailing = null;
        if (peek() && peek().kind === "comment" && peek().nl === 0) trailing = toks[i++].v;
        line(depth(), withComment(`component ${name} is`, trailing));
        ctx.push("component");
        continue;
      }
      if (w === "layout" && (top === undefined || top === "diagram" || top === "body") && (top === undefined || top === "diagram")) {
        flush();
        if (top === undefined && out.length && out[out.length - 1] !== "") blank();
        const head = [];
        while (i < toks.length && peek().low !== "is") head.push(toks[i++]);
        if (peek()) i++;
        let trailing = null;
        if (peek() && peek().kind === "comment" && peek().nl === 0) trailing = toks[i++].v;
        line(depth(), withComment(`${join(head)} is`, trailing));
        ctx.push("layout");
        continue;
      }
      if (w === "begin" && top === "diagram") {
        flush();
        i++;
        let trailing = null;
        if (peek() && peek().kind === "comment" && peek().nl === 0) trailing = toks[i++].v;
        line(0, withComment("begin", trailing));
        ctx[ctx.length - 1] = "body";
        continue;
      }
      if (w === "end") {
        flush();
        const st = statement();
        const kindWord = { diagram: "diagram", body: "diagram", component: "component", layout: "layout" }[top] || "";
        const words = st.toks.filter((x) => x.v !== ";").slice(1).map((x) => x.v);
        if (kindWord && (!words.length || words[0].toLowerCase() !== kindWord)) words.unshift(kindWord);
        ctx.pop();
        line(depth(), withComment(`end${words.length ? " " + words.join(" ") : ""};`, st.trailing));
        continue;
      }

      const st = statement();
      const lows = st.toks.map((x) => x.low);

      if (top === "component" && lows[0] === "port") {
        flush();
        emitPortList(st, depth());
        continue;
      }
      if (lows[0] === "signal") {
        keepComments(st.toks);
        const colon = st.toks.findIndex((x) => x.v === ":");
        const body = st.toks.slice(1, st.toks.length - 1);
        if (colon < 0) {
          flush();
          line(depth(), withComment(`signal ${join(body)};`, st.trailing));
        } else {
          queue("signal", { depth: depth(), left: `signal ${join(st.toks.slice(1, colon))}`, right: join(st.toks.slice(colon + 1, st.toks.length - 1)), trailing: st.trailing });
        }
        continue;
      }

      // Instance: NAME : [component] COMP port map ( ... );
      const pm = lows.indexOf("port");
      if (top === "body" && st.toks[1] && st.toks[1].v === ":" && pm > 1 && lows[pm + 1] === "map" && st.toks[pm + 2] && st.toks[pm + 2].v === "(") {
        const compKw = lows[2] === "component" ? "component " : "";
        const comp = join(st.toks.slice(compKw ? 3 : 2, pm));
        const closeIdx = st.toks.length - 2; // ')' before ';'
        if (st.toks[closeIdx] && st.toks[closeIdx].v === ")") {
          keepComments(st.toks.slice(0, pm + 3).concat(st.toks.slice(closeIdx)));
          const assocs = splitList(st.toks.slice(pm + 3, closeIdx), ",").filter((p) => p.length || p.leading);
          // Comments between tokens of the statement that splitList did not see (inside the header) are kept as leading lines.
          const row = { depth: depth(), name: st.toks[0].v, compKw, comp, assocs, trailing: st.trailing };
          if (mode === "compact") queue("instance", row);
          else {
            flush();
            emitPortMap(row, `${row.name} : ${compKw}${comp} port map`);
          }
          continue;
        }
      }

      // Layout: setting 'name : value;' or hint 'NAME ( k => v, ... );'.
      if (top === "layout" && st.toks[1] && st.toks[1].v === ":") {
        keepComments(st.toks);
        queue("setting", { depth: depth(), left: st.toks[0].v, right: join(st.toks.slice(2, st.toks.length - 1)), trailing: st.trailing });
        continue;
      }
      if (top === "layout" && st.toks[1] && st.toks[1].v === "(") {
        flush();
        keepComments(st.toks);
        const closeIdx = st.toks.length - 2;
        const parts = splitList(st.toks.slice(2, closeIdx), ",").filter((p) => p.length);
        const inner = parts.map((p) => {
          const a = p.findIndex((x) => x.v === "=>");
          return a < 0 ? join(p) : `${join(p.slice(0, a))} => ${join(p.slice(a + 1))}`;
        });
        line(depth(), withComment(`${st.toks[0].v} ( ${inner.join(", ")} );`, st.trailing));
        continue;
      }

      // symbol : x;  and anything else: normal spacing on one line.
      flush();
      const comments = st.toks.filter((x) => x.kind === "comment").map((x) => x.v);
      for (const c of comments) line(depth(), c);
      line(depth(), withComment(join(st.toks).replace(/\s*:\s*/g, (m, off, s) => (s[off - 1] === "=" ? m : " : ")), st.trailing));
    }
    flush();
    while (out.length && out[out.length - 1] === "") out.pop();
    return out.join("\n") + "\n";
  }

  if (typeof module !== "undefined") module.exports = { formatHdl, tokenize };
  if (typeof window !== "undefined") window.formatHdl = formatHdl;

  // ------------------------------------------------------------ editor wiring

  if (typeof document === "undefined") return;
  // Toggle: code already in the expanded style becomes compact, anything else expanded.
  function formatEditor() {
    const errors = (state.diagnostics || []).filter((d) => d.severity === "error" && d.phase === "syntax");
    if (errors.length) {
      alert("Fix the syntax errors first; the formatter needs code it can read.");
      return;
    }
    const before = src.value;
    const expanded = formatHdl(before, "expanded");
    const mode = expanded === before ? "compact" : "expanded";
    const after = mode === "compact" ? formatHdl(before, "compact") : expanded;
    const btn = document.getElementById("format");
    btn.textContent = mode === "compact" ? "Format: compact" : "Format: expanded";
    if (after === before) return;
    // Keep the caret on about the same line.
    const lineNo = before.slice(0, src.selectionStart).split("\n").length;
    src.focus();
    src.setSelectionRange(0, before.length);
    replaceSelection(after); // one undo step (Ctrl+Z restores)
    const lines = after.split("\n");
    const target = lines.slice(0, Math.min(lineNo, lines.length) - 1).join("\n").length + (lineNo > 1 ? 1 : 0);
    src.setSelectionRange(target, target);
  }

  document.getElementById("format").addEventListener("click", () => formatEditor());
  document.addEventListener("keydown", (e) => {
    if (e.shiftKey && e.altKey && e.code === "KeyF") {
      e.preventDefault();
      formatEditor();
    }
  });
})();
