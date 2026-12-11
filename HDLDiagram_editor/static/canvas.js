// Preview interactions for the HDLDiagram editor:
//   - Profile and Style selectors that write 'profile : x;' / 'style : x;' into the layout block
//   - Drag a block or a diagram port (terminal) in the preview to place it: writes
//     'NAME ( position => (x, y) );' (NAME is the signal name for a terminal)
//   - Click a block to jump to its instance in the code; double-click to return it to automatic placement
//   - "Auto layout" removes every position
// Uses src, state, canvas, replaceSelection, goTo and currentPct from app.js.
"use strict";

(function () {
  const GRID = 10;
  const NAME = "[A-Za-z_][\\w-]*";

  // ------------------------------------------------------------ layout block text

  /** Offsets of 'layout ... is' (header start, body start) and of its 'end ...;' line, or null. */
  function layoutBlock(text) {
    const head = /^[ \t]*layout\b[^;\n]*\bis\b[^\n]*\n?/im.exec(text);
    if (!head) return null;
    const bodyStart = head.index + head[0].length;
    const end = /^[ \t]*end(\s+layout\b)?[^;\n]*;/im.exec(text.slice(bodyStart));
    if (!end) return null;
    return { start: head.index, bodyStart, endStart: bodyStart + end.index };
  }

  /** Text with a layout block (added after 'end diagram;' when missing). */
  function withLayout(text) {
    if (layoutBlock(text)) return text;
    const endDiag = /^[ \t]*end(\s+diagram\b[^;\n]*)?\s*;[^\n]*$/im.exec(text);
    const at = endDiag ? endDiag.index + endDiag[0].length : text.length;
    const block = "\n\nlayout is\nend layout;";
    return text.slice(0, at) + block + text.slice(at);
  }

  /** Set 'key : value;' in the layout block (replace the line or add it at the top). */
  function setSetting(text, key, value) {
    text = withLayout(text);
    const b = layoutBlock(text);
    const body = text.slice(b.bodyStart, b.endStart);
    const re = new RegExp(`^([ \\t]*${key}\\s*:\\s*)[\\w-]+(\\s*;)`, "im");
    const nb = re.test(body) ? body.replace(re, `$1${value}$2`) : `    ${key} : ${value};\n` + body;
    return text.slice(0, b.bodyStart) + nb + text.slice(b.endStart);
  }

  function getSetting(text, key) {
    const b = layoutBlock(text);
    if (!b) return null;
    const m = new RegExp(`^[ \\t]*${key}\\s*:\\s*([\\w-]+)\\s*;`, "im").exec(text.slice(b.bodyStart, b.endStart));
    return m ? m[1].toLowerCase() : null;
  }

  /** The hint statement 'INST ( ... );' in the layout block: offsets and its key => value pairs. */
  function findHint(text, inst) {
    const b = layoutBlock(text);
    if (!b) return null;
    const re = new RegExp(`^[ \\t]*${inst.replace(/[-]/g, "\\-")}\\s*\\(`, "gm");
    re.lastIndex = b.bodyStart;
    const m = re.exec(text);
    if (!m || m.index > b.endStart) return null;
    // Scan to the matching ')' then ';'.
    let i = m.index + m[0].length;
    let depth = 1;
    for (; i < text.length && depth > 0; i++) {
      if (text[i] === "(") depth++;
      else if (text[i] === ")") depth--;
    }
    const semi = text.indexOf(";", i);
    if (semi < 0) return null;
    const inner = text.slice(m.index + m[0].length, i - 1);
    const pairs = [];
    let cur = "";
    depth = 0;
    for (const ch of inner + ",") {
      if (ch === "(") depth++;
      if (ch === ")") depth--;
      if (ch === "," && depth === 0) {
        const kv = /^\s*([\w-]+)\s*=>\s*([\s\S]*?)\s*$/.exec(cur);
        if (kv) pairs.push([kv[1].toLowerCase(), kv[2]]);
        cur = "";
      } else cur += ch;
    }
    // 'end' stops after ';', so a trailing comment on the line is kept.
    return { start: m.index, end: semi + 1, pairs };
  }

  /** Change one instance's hint; `update(pairs)` returns the new pairs (empty = remove the line). */
  function editHint(text, inst, update) {
    text = withLayout(text);
    const h = findHint(text, inst);
    const pairs = update(h ? h.pairs.slice() : []);
    const stmt = pairs.length ? `${inst} ( ${pairs.map(([k, v]) => `${k} => ${v}`).join(", ")} );` : "";
    if (h) {
      const lineStart = text.lastIndexOf("\n", h.start - 1) + 1;
      const indent = /^[ \t]*/.exec(text.slice(lineStart))[0];
      if (stmt) return text.slice(0, lineStart) + indent + stmt + text.slice(h.end);
      // Remove the whole line (and its newline) when nothing is left.
      const nl = text.indexOf("\n", h.end);
      const tail = text.slice(h.end, nl < 0 ? text.length : nl);
      const cut = tail.trim() === "" ? (nl < 0 ? text.length : nl + 1) : h.end;
      return text.slice(0, lineStart) + (tail.trim() === "" ? "" : indent) + text.slice(cut);
    }
    if (!stmt) return text;
    const b = layoutBlock(text);
    return text.slice(0, b.endStart) + `    ${stmt}\n` + text.slice(b.endStart);
  }

  function setPosition(text, inst, x, y) {
    let t = editHint(text, inst, (pairs) => {
      // A position replaces the placement hints (they would be ignored, with a warning).
      const kept = pairs.filter(([k]) => !["position", "row", "column", "region"].includes(k));
      return [["position", `(${x}, ${y})`], ...kept];
    });
    // Positions are ignored in 'mode : auto'.
    if (getSetting(t, "mode") === "auto") t = setSetting(t, "mode", "hybrid");
    return t;
  }

  function clearPosition(text, inst) {
    return editHint(text, inst, (pairs) => pairs.filter(([k]) => k !== "position" && k !== "locked"));
  }

  function clearAllPositions(text) {
    const b = layoutBlock(text);
    if (!b) return text;
    const names = [...text.slice(b.bodyStart, b.endStart).matchAll(new RegExp(`^[ \\t]*(${NAME})\\s*\\([^;]*\\bposition\\s*=>`, "gim"))].map((m) => m[1]);
    for (const n of names) text = clearPosition(text, n);
    return text;
  }

  /** Replace the editor text with `next`, changing only the part that differs (keeps undo and scroll). */
  function applyText(next) {
    const prev = src.value;
    if (next === prev) return;
    let a = 0;
    while (a < prev.length && a < next.length && prev[a] === next[a]) a++;
    let b = 0;
    while (b < prev.length - a && b < next.length - a && prev[prev.length - 1 - b] === next[next.length - 1 - b]) b++;
    const top = src.scrollTop;
    src.focus({ preventScroll: true });
    src.setSelectionRange(a, prev.length - b);
    replaceSelection(next.slice(a, next.length - b));
    src.scrollTop = top;
  }

  // ------------------------------------------------------------ profile / style selectors

  const profileSel = document.getElementById("profile");
  const styleSel = document.getElementById("style");

  function syncSelectors() {
    profileSel.value = getSetting(src.value, "profile") || "system";
    styleSel.value = getSetting(src.value, "style") || "classic";
  }

  profileSel.addEventListener("change", () => applyText(setSetting(src.value, "profile", profileSel.value)));
  styleSel.addEventListener("change", () => applyText(setSetting(src.value, "style", styleSel.value)));
  src.addEventListener("input", syncSelectors);
  document.getElementById("btn-auto-layout").addEventListener("click", () => applyText(clearAllPositions(src.value)));

  // ------------------------------------------------------------ dragging blocks

  let drag = null;

  const translateOf = (g) => {
    const m = /translate\(\s*([-\d.]+)[ ,]+([-\d.]+)\s*\)/.exec(g.getAttribute("transform") || "");
    return m ? { x: parseFloat(m[1]), y: parseFloat(m[2]) } : { x: 0, y: 0 };
  };

  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const node = e.target.closest("g.hdl-node[data-instance], g.hdl-terminal[data-signal]");
    const svg = canvas.querySelector("svg");
    if (!node || !svg || document.getElementById("preview").classList.contains("stale")) return;
    e.preventDefault();
    node.setPointerCapture(e.pointerId);
    const [ox, oy] = (svg.getAttribute("data-offset") || "0,0").split(",").map(Number);
    // Terminals are drawn in absolute coordinates: data-at is their top-left; move them by a translate.
    const terminal = node.matches(".hdl-terminal");
    const [tx, ty] = (node.getAttribute("data-at") || "0,0").split(",").map(Number);
    drag = {
      node,
      svg,
      terminal,
      inst: node.getAttribute(terminal ? "data-signal" : "data-instance"),
      start: { x: e.clientX, y: e.clientY },
      at: terminal ? { x: tx, y: ty } : translateOf(node),
      offset: { x: ox, y: oy },
      scale: svg.getBoundingClientRect().width / parseFloat(svg.getAttribute("width")),
      moved: false,
      pos: null,
    };
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = (e.clientX - drag.start.x) / drag.scale;
    const dy = (e.clientY - drag.start.y) / drag.scale;
    if (!drag.moved && Math.hypot(dx, dy) * drag.scale < 4) return;
    if (!drag.moved) {
      drag.moved = true;
      drag.svg.classList.add("hdl-dragging");
      drag.node.classList.add("hdl-drag-node");
    }
    // Snap the layout position (not the drawing position) to the grid.
    const lx = Math.round((drag.at.x + dx - drag.offset.x) / GRID) * GRID;
    const ly = Math.round((drag.at.y + dy - drag.offset.y) / GRID) * GRID;
    drag.pos = { x: lx, y: ly };
    const dxs = lx + drag.offset.x;
    const dys = ly + drag.offset.y;
    drag.node.setAttribute("transform", drag.terminal ? `translate(${dxs - drag.at.x},${dys - drag.at.y})` : `translate(${dxs},${dys})`);
    document.getElementById("render-status").textContent = `${drag.inst} → position (${lx}, ${ly})`;
  });

  function endDrag(commit) {
    if (!drag) return;
    const d = drag;
    drag = null;
    d.svg.classList.remove("hdl-dragging");
    d.node.classList.remove("hdl-drag-node");
    if (!d.moved) {
      // A click: show the instance (or the signal declaration) in the code.
      const name = d.inst.replace(/-/g, "\\-");
      const m = d.terminal
        ? new RegExp(`^[ \\t]*signal\\b[^;]*?\\b${name}\\b`, "im").exec(src.value)
        : new RegExp(`^[ \\t]*${name}\\s*:`, "m").exec(src.value);
      if (m) {
        const line = src.value.slice(0, m.index).split("\n").length;
        goTo(line, m[0].length - m[0].trimStart().length + 1);
      }
      return;
    }
    if (commit && d.pos) applyText(setPosition(src.value, d.inst, d.pos.x, d.pos.y));
    else if (d.terminal) d.node.removeAttribute("transform");
    else d.node.setAttribute("transform", `translate(${d.at.x},${d.at.y})`);
  }

  canvas.addEventListener("pointerup", () => endDrag(true));
  canvas.addEventListener("pointercancel", () => endDrag(false));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && drag) endDrag(false);
  });

  canvas.addEventListener("dblclick", (e) => {
    const node = e.target.closest("g.hdl-node[data-instance], g.hdl-terminal[data-signal]");
    if (node) applyText(clearPosition(src.value, node.getAttribute("data-instance") || node.getAttribute("data-signal")));
  });

  // Selectors follow the code when a file or template is loaded.
  new MutationObserver(syncSelectors).observe(canvas, { childList: true });
  syncSelectors();

  window.hdlCanvas = { setSetting, getSetting, setPosition, clearPosition, clearAllPositions, findHint };
})();
