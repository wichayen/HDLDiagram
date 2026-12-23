// Preview interactions for the HDLDiagram editor:
//   - Style selector that writes 'style : x;' into the layout block
//   - Drag a block or a diagram port (terminal) in the preview to place it: writes
//     'NAME ( position => (x, y) );' (NAME is the signal name for a terminal)
//   - Click a block to jump to its instance in the code; double-click to return it to automatic placement
//   - "Auto layout" removes every position
//   - "+ Component" and right-click menus: add components and ports, edit or delete ports,
//     rename instances and components (text edits in diagram-edit.js)
//   - Drag from a pin to another pin (or onto a diagram port) to connect them with a signal
//   - Ctrl/Shift+click blocks to select several, then right-click one to group them;
//     right-click a group frame to rename or ungroup it
//   - Right-click a block or a group frame: colour swatches write 'NAME ( color => blue );'
//   - Right-click a wire or a diagram port: the same for the signal ('SIG ( color => red );'),
//     drawn in a dark tone of the colour
// Uses src, state, canvas, replaceSelection, goTo and currentPct from app.js.
"use strict";

(function () {
  const GRID = 10;
  // Letters a name may use: ASCII, Thai and Japanese (as src/core/lexer.ts LETTER).
  const LETTERS = "A-Za-z_\\u0E00-\\u0E7F\\u3005\\u3040-\\u30FF\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uFF66-\\uFF9F";
  const NAME_CH = `${LETTERS}0-9\\-`;
  const NAME_PAT = `[${LETTERS}][${NAME_CH}]*`;
  const NAME = NAME_PAT;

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

  /**
   * The hint statement 'INST ( ... );' in the layout block: offsets and its key => value pairs.
   * An instance may have several lines (values add up, the last one wins): with `key`, the last
   * line that sets it, else the first line.
   */
  function findHint(text, inst, key) {
    const all = findHints(text, inst);
    if (key) {
      const withKey = all.filter((h) => h.pairs.some(([k]) => k === key));
      if (withKey.length) return withKey[withKey.length - 1];
    }
    return all[0] ?? null;
  }

  function findHints(text, inst) {
    const b = layoutBlock(text);
    if (!b) return [];
    const re = new RegExp(`^[ \\t]*${inst.replace(/[-]/g, "\\-")}\\s*\\(`, "gm");
    re.lastIndex = b.bodyStart;
    const out = [];
    for (let m = re.exec(text); m && m.index < b.endStart; m = re.exec(text)) {
      const h = readHint(text, m);
      if (h) out.push(h);
    }
    return out;
  }

  function readHint(text, m) {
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
  function editHint(text, inst, update, key) {
    text = withLayout(text);
    const h = findHint(text, inst, key);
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
    // Whole numbers only: a group origin can be fractional, and so a member's relative position.
    x = Math.round(x);
    y = Math.round(y);
    let t = editHint(text, inst, (pairs) => {
      // A position replaces the placement hints (they would be ignored, with a warning).
      const kept = pairs.filter(([k]) => !["position", "row", "column", "region"].includes(k));
      return [["position", `(${x}, ${y})`], ...kept];
    }, "position");
    // Positions are ignored in 'mode : auto'.
    if (getSetting(t, "mode") === "auto") t = setSetting(t, "mode", "hybrid");
    return t;
  }

  function clearPosition(text, inst) {
    // From every line of the instance (each edit drops one).
    for (let guard = 0; guard < 50 && findHint(text, inst, "position")?.pairs.some(([k]) => k === "position"); guard++) {
      text = editHint(text, inst, (pairs) => pairs.filter(([k]) => k !== "position" && k !== "locked"), "position");
    }
    return text;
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
    // A programmatic edit: no autocomplete popup.
    const assist = window.hdlAssist && window.hdlAssist.assist;
    if (assist) assist.suppress = true;
    try {
      replaceSelection(next.slice(a, next.length - b));
    } finally {
      if (assist) {
        assist.suppress = false;
        assist.close();
      }
    }
    src.scrollTop = top;
  }

  // ------------------------------------------------------------ style selector

  const styleSel = document.getElementById("style");

  const dirSel = document.getElementById("direction");
  const routeSel = document.getElementById("routing");

  function syncSelectors() {
    styleSel.value = getSetting(src.value, "style") || "classic";
    dirSel.value = getSetting(src.value, "direction") || "left-to-right";
    routeSel.value = getSetting(src.value, "routing") || "orthogonal";
  }

  styleSel.addEventListener("change", () => applyText(setSetting(src.value, "style", styleSel.value)));
  dirSel.addEventListener("change", () => applyText(setSetting(src.value, "direction", dirSel.value)));
  routeSel.addEventListener("change", () => applyText(setSetting(src.value, "routing", routeSel.value)));
  src.addEventListener("input", syncSelectors);
  src.addEventListener("hdl-loaded", syncSelectors);
  document.getElementById("btn-auto-layout").addEventListener("click", () => applyText(clearAllPositions(src.value)));

  // ------------------------------------------------------------ selection
  // Ctrl/Shift+click picks several blocks; the picture is redrawn often, so the names are kept
  // and the highlight is put back after every redraw.

  const selected = new Set();
  function paintSelection() {
    for (const n of canvas.querySelectorAll("g.hdl-node[data-instance]")) n.classList.toggle("hdl-selected", selected.has(n.getAttribute("data-instance")));
  }
  function clearSelection() {
    if (!selected.size) return;
    selected.clear();
    paintSelection();
  }
  new MutationObserver(paintSelection).observe(canvas, { childList: true });
  document.addEventListener("keydown", (e) => e.key === "Escape" && clearSelection());

  // ------------------------------------------------------------ dragging blocks

  let drag = null;

  const translateOf = (g) => {
    const m = /translate\(\s*([-\d.]+)[ ,]+([-\d.]+)\s*\)/.exec(g.getAttribute("transform") || "");
    return m ? { x: parseFloat(m[1]), y: parseFloat(m[2]) } : { x: 0, y: 0 };
  };

  /** A group's origin (where its members' positions count from), in layout coordinates. */
  const groupOrigin = (svg, name) => {
    const g = [...svg.querySelectorAll("g.hdl-group[data-group]")].find((el) => el.getAttribute("data-group") === name);
    const [x, y] = ((g && g.getAttribute("data-origin")) || "0,0").split(",").map(Number);
    return { x, y };
  };

  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    if (startWire(e)) return; // on a pin: draw a connection instead of moving the block
    const svg = canvas.querySelector("svg");
    if (!svg || document.getElementById("preview").classList.contains("stale")) return;
    const node = e.target.closest("g.hdl-node[data-instance], g.hdl-terminal[data-signal], g.hdl-note[data-note]");
    // A group frame (not a block on it): move the group and its members together.
    const frame = !node && e.target.closest("g.hdl-group[data-group]");
    if (!node && !frame) {
      clearSelection();
      return;
    }
    e.preventDefault();
    (node || frame).setPointerCapture(e.pointerId);
    const [ox, oy] = (svg.getAttribute("data-offset") || "0,0").split(",").map(Number);
    const scale = svg.getBoundingClientRect().width / parseFloat(svg.getAttribute("width"));
    if (frame) {
      const name = frame.getAttribute("data-group");
      const members = [...svg.querySelectorAll("g.hdl-node[data-group]")].filter((el) => el.getAttribute("data-group") === name);
      drag = {
        group: name,
        node: frame,
        members: members.map((el) => ({ el, at: translateOf(el) })),
        svg,
        inst: name,
        start: { x: e.clientX, y: e.clientY },
        at: groupOrigin(svg, name), // layout coordinates
        offset: { x: ox, y: oy },
        scale,
        moved: false,
        pos: null,
      };
      return;
    }
    // Terminals and notes are drawn in absolute coordinates: data-at is their top-left; move them by a translate.
    const note = node.matches(".hdl-note");
    const terminal = note || node.matches(".hdl-terminal");
    const [tx, ty] = (node.getAttribute("data-at") || "0,0").split(",").map(Number);
    const inGroup = !terminal && node.getAttribute("data-group");
    drag = {
      node,
      svg,
      terminal,
      note,
      inst: node.getAttribute(note ? "data-note" : terminal ? "data-signal" : "data-instance"),
      start: { x: e.clientX, y: e.clientY },
      at: terminal ? { x: tx, y: ty } : translateOf(node),
      offset: { x: ox, y: oy },
      // A group member's position counts from the group's origin.
      origin: inGroup ? groupOrigin(svg, inGroup) : { x: 0, y: 0 },
      // Ctrl/Shift+click adds the block to the selection (or takes it out).
      toggle: !terminal && (e.ctrlKey || e.metaKey || e.shiftKey),
      scale,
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
    if (drag.group) {
      // Snap the group's position; the frame and members follow by the same amount.
      const gx = Math.round((drag.at.x + dx) / GRID) * GRID;
      const gy = Math.round((drag.at.y + dy) / GRID) * GRID;
      drag.pos = { x: gx, y: gy };
      const mx = gx - drag.at.x;
      const my = gy - drag.at.y;
      drag.node.setAttribute("transform", `translate(${mx},${my})`);
      for (const m of drag.members) m.el.setAttribute("transform", `translate(${m.at.x + mx},${m.at.y + my})`);
      document.getElementById("render-status").textContent = `group ${drag.inst} → position (${gx}, ${gy})`;
      return;
    }
    // Snap the layout position (not the drawing position) to the grid; members relative to their group.
    const lx = Math.round((drag.at.x + dx - drag.offset.x) / GRID) * GRID;
    const ly = Math.round((drag.at.y + dy - drag.offset.y) / GRID) * GRID;
    drag.pos = { x: lx - drag.origin.x, y: ly - drag.origin.y };
    const dxs = lx + drag.offset.x;
    const dys = ly + drag.offset.y;
    drag.node.setAttribute("transform", drag.terminal ? `translate(${dxs - drag.at.x},${dys - drag.at.y})` : `translate(${dxs},${dys})`);
    document.getElementById("render-status").textContent = `${drag.inst} → position (${drag.pos.x}, ${drag.pos.y})`;
  });

  function endDrag(commit) {
    if (!drag) return;
    const d = drag;
    drag = null;
    d.svg.classList.remove("hdl-dragging");
    d.node.classList.remove("hdl-drag-node");
    if (d.group) {
      if (!d.moved) clearSelection();
      if (commit && d.moved && d.pos) applyText(setPosition(src.value, d.inst, d.pos.x, d.pos.y));
      else {
        d.node.removeAttribute("transform");
        for (const m of d.members) m.el.setAttribute("transform", `translate(${m.at.x},${m.at.y})`);
      }
      return;
    }
    if (!d.moved && d.toggle) {
      if (selected.has(d.inst)) selected.delete(d.inst);
      else selected.add(d.inst);
      paintSelection();
      document.getElementById("render-status").textContent = selected.size ? `${selected.size} selected: right-click one to group them` : "";
      return;
    }
    if (!d.moved) {
      clearSelection();
      // A click: show the instance (or the signal declaration) in the code.
      const name = d.inst.replace(/-/g, "\\-");
      const m = d.note
        ? new RegExp(`^[ \\t]*note\\s+${name}(?![${NAME_CH}])`, "im").exec(src.value)
        : d.terminal
        ? new RegExp(`^[ \\t]*signal\\b[^;]*?(?<![${NAME_CH}])${name}(?![${NAME_CH}])`, "im").exec(src.value)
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
    const node = e.target.closest("g.hdl-node[data-instance], g.hdl-terminal[data-signal], g.hdl-group[data-group], g.hdl-note[data-note]");
    if (node) applyText(clearPosition(src.value, node.getAttribute("data-instance") || node.getAttribute("data-signal") || node.getAttribute("data-group") || node.getAttribute("data-note")));
  });

  // ------------------------------------------------------------ editing from the preview
  // Right-click menus (components, ports, empty space), the Add component button, and drawing
  // connections by dragging from one pin to another. All edits go through hdlEdit (diagram-edit.js).

  const E = window.hdlEdit;
  const statusEl = document.getElementById("render-status");

  /** Short message over the preview; errors stay a little longer. */
  function toast(text, error = false) {
    let t = document.getElementById("hdl-toast");
    if (!t) {
      t = document.createElement("div");
      t.id = "hdl-toast";
      document.body.appendChild(t);
    }
    // Centred under the picture.
    const r = document.getElementById("preview").getBoundingClientRect();
    t.style.left = `${r.left + r.width / 2}px`;
    t.textContent = text;
    t.className = error ? "hdl-toast error" : "hdl-toast";
    clearTimeout(t._timer);
    t._timer = setTimeout(() => (t.className = "hdl-toast hidden"), error ? 6000 : 2500);
  }

  /** Apply `fn(code)` (returning code, or { text, note }); report a thrown error instead. */
  function edit(fn) {
    try {
      const r = fn(src.value);
      const text = typeof r === "string" ? r : r.text;
      applyText(text);
      if (r && r.note) toast(r.note);
      return true;
    } catch (err) {
      toast(err.message, true);
      return false;
    }
  }

  const isStale = () => document.getElementById("preview").classList.contains("stale");

  /** Client point -> drawing coordinates of the SVG. */
  function toSvg(svg, x, y) {
    const p = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM().inverse());
    return { x: p.x, y: p.y };
  }

  /** Centre of an element in drawing coordinates. */
  function centreOf(svg, el) {
    const r = el.getBoundingClientRect();
    return toSvg(svg, r.left + r.width / 2, r.top + r.height / 2);
  }

  /** The pin nearest to the pointer (within a few pixels), or one whose label is under it. */
  function portAt(e, { labels = true, except = null } = {}) {
    const under = document.elementFromPoint(e.clientX, e.clientY);
    if (labels && under) {
      const lab = under.closest("[data-port]");
      const node = under.closest("g.hdl-node[data-instance]");
      if (lab && node) return { node, inst: node.getAttribute("data-instance"), port: lab.getAttribute("data-port") };
    }
    let best = null;
    let bestD = 10;
    for (const pin of canvas.querySelectorAll("g.hdl-node[data-instance] .hdl-pin[data-port]")) {
      const r = pin.getBoundingClientRect();
      const d = Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2));
      if (d < bestD && pin !== except) {
        bestD = d;
        best = pin;
      }
    }
    if (!best) return null;
    const node = best.closest("g.hdl-node[data-instance]");
    return { node, pin: best, inst: node.getAttribute("data-instance"), port: best.getAttribute("data-port") };
  }

  // ---- dialog

  /**
   * Small form. fields: [{ key, label, value, options?, type? }]; `check(values)` returns an error
   * message or null. Resolves to the values, or null when cancelled.
   */
  function ask(title, fields, check = () => null, onChange = null) {
    return new Promise((resolve) => {
      const back = document.createElement("div");
      back.className = "hdl-dialog-back";
      const form = document.createElement("form");
      form.className = "hdl-dialog";
      form.innerHTML = `<h3></h3><div class="hdl-dialog-fields"></div><p class="hdl-dialog-error"></p>
        <div class="hdl-dialog-buttons"><button type="button" data-act="cancel">Cancel</button><button type="submit" class="primary">OK</button></div>`;
      form.querySelector("h3").textContent = title;
      const box = form.querySelector(".hdl-dialog-fields");
      const inputs = {};
      for (const f of fields) {
        const row = document.createElement("label");
        row.textContent = f.label;
        let input;
        if (f.options) {
          input = document.createElement("select");
          for (const o of f.options) input.add(Array.isArray(o) ? new Option(o[0], o[1]) : new Option(o, o));
        } else if (f.multiline) {
          input = document.createElement("textarea");
          input.rows = 4;
        } else {
          input = document.createElement("input");
          input.type = f.type || "text";
          if (f.type === "number") input.min = "1";
          input.spellcheck = false;
        }
        input.value = f.value ?? "";
        input.name = f.key;
        row.appendChild(input);
        box.appendChild(row);
        inputs[f.key] = { input, row };
      }
      const values = () => Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, v.input.value.trim()]));
      const refresh = () => onChange && onChange(values(), inputs);
      form.addEventListener("input", refresh);
      // Enter submits from a drop-down too (browsers only do it from text fields).
      form.addEventListener("keydown", (ev) => {
        // In a text box Enter starts a new line; Ctrl+Enter submits.
        if (ev.key === "Enter" && (ev.target.tagName === "SELECT" || (ev.target.tagName === "TEXTAREA" && (ev.ctrlKey || ev.metaKey)))) {
          ev.preventDefault();
          form.requestSubmit();
        }
      });
      refresh();
      const close = (v) => {
        back.remove();
        document.removeEventListener("keydown", onKey, true);
        resolve(v);
      };
      const onKey = (ev) => {
        if (ev.key === "Escape") {
          ev.stopPropagation();
          close(null);
        }
      };
      document.addEventListener("keydown", onKey, true);
      form.querySelector('[data-act="cancel"]').onclick = () => close(null);
      back.addEventListener("pointerdown", (ev) => ev.target === back && close(null));
      form.addEventListener("submit", (ev) => {
        ev.preventDefault();
        const v = values();
        const err = check(v);
        if (err) {
          form.querySelector(".hdl-dialog-error").textContent = err;
          return;
        }
        close(v);
      });
      back.appendChild(form);
      document.body.appendChild(back);
      const first = form.querySelector("input, select, textarea");
      first.focus();
      if (first.select) first.select();
    });
  }

  const DIRS = ["in", "out", "inout"];
  const KINDS = ["std_logic", "std_logic_vector", "bus", "any"];
  /** Width shows only for std_logic_vector. */
  const widthFollowsKind = (v, inputs) => {
    if (inputs.width) inputs.width.row.hidden = v.kind !== "std_logic_vector";
  };
  const typeFrom = (v, original) => {
    const t = E.typeText(v.kind, parseInt(v.width, 10) || 1);
    // Keep the original text (e.g. '15 downto 0', '0 to 7') when kind and width did not change.
    if (original) {
      const o = E.parseType(original);
      if (o.kind === v.kind && (v.kind !== "std_logic_vector" || o.width === (parseInt(v.width, 10) || 1))) return original;
    }
    return t;
  };

  // ---- actions

  /** A string value from the code ("a\nb") as text, or "". */
  const unquote = (v) => (v && /^"[\s\S]*"$/.test(v) ? v.slice(1, -1).replace(/\\n/g, "\n") : v || "");
  const noQuote = (s) => (s.includes('"') ? 'The text cannot hold a double quote (").' : null);

  /** Label… / Comment… of a block or group: 'NAME ( label => "…" );' (empty removes it). */
  async function editTextSetting(name, key) {
    const cur = unquote(findHint(src.value, name, key)?.pairs.find(([k]) => k === key)?.[1]);
    const label = key === "label" ? "Label (empty: the name)" : "Comment (empty: none)";
    const v = await ask(`${key === "label" ? "Label" : "Comment"} of ${name}`, [{ key: "text", label, value: cur, multiline: key === "comment" }], (v) => noQuote(v.text));
    if (!v) return;
    const value = v.text ? `"${v.text.replace(/\r?\n/g, "\\n")}"` : null;
    edit((t) => editHint(t, name, (pairs) => [...pairs.filter(([k]) => k !== key), ...(value ? [[key, value]] : [])], key));
  }

  async function renameSignalDlg(sig) {
    const v = await ask(`Rename signal ${sig}`, [{ key: "name", label: "Signal name", value: sig }], (v) =>
      v.name === sig ? null : E.checkName(v.name, E.usedNames(src.value)),
    );
    if (v && v.name !== sig) edit((t) => E.renameSignal(t, sig, v.name));
  }

  const SIGNAL_KINDS = [["std_logic", "std_logic"], ["std_logic_vector", "std_logic_vector"], ["bus", "bus"], ["from its ports", "any"]];
  async function signalTypeDlg(sig) {
    const cur = E.signals(src.value).find((s) => s.name.toLowerCase() === sig.toLowerCase());
    if (!cur) return toast(`Signal ${sig} is not declared in the code.`, true);
    const t = cur.type ? E.parseType(cur.type) : { kind: "any", width: 8 };
    const v = await ask(
      `Type of signal ${sig}`,
      [
        { key: "kind", label: "Type", value: t.kind, options: SIGNAL_KINDS },
        { key: "width", label: "Width (bits)", value: String(t.width), type: "number" },
      ],
      () => null,
      widthFollowsKind,
    );
    if (v) edit((code) => E.setSignalType(code, sig, v.kind === "any" ? null : typeFrom(v, cur.type || undefined)));
  }

  /** A pin not connected yet: a new signal on it alone, drawn as a diagram port. */
  async function diagramPortDlg(inst, port) {
    const p = E.portInfo(src.value, inst, port);
    const v = await ask(`Diagram port for ${inst}.${port}`, [{ key: "name", label: "Signal name", value: E.freshSignal(src.value, port) }], (v) =>
      E.checkName(v.name, E.usedNames(src.value)),
    );
    if (!v) return;
    const type = p && p.type && p.type.trim().toLowerCase() !== "any" ? p.type : null;
    edit((t) => ({ text: E.setAssoc(E.addSignal(t, v.name, type), inst, port, v.name), note: `Diagram port ${v.name}. Drag it anywhere.` }));
  }

  async function diagramTitleDlg() {
    const v = await ask("Diagram title", [{ key: "title", label: "Title", value: E.diagramTitle(src.value) || "" }], (v) => (v.title ? noQuote(v.title) : "Write a title."));
    if (v) edit((t) => E.setDiagramTitle(t, v.title));
  }

  // Library parts (gates, amplifiers, …): placed as they are, their ports fixed.
  let library = [];
  api("/api/library").then((l) => (library = l), () => {});

  /** Add an instance of a library part; `at` (layout point) places it there. */
  async function addLibraryPart(at) {
    if (!library.length) return toast("The library is not loaded yet.", true);
    const used = E.usedNames(src.value);
    let n = 1;
    while (used.some((u) => u.toLowerCase() === `u${n}`)) n++;
    const v = await ask(
      "Add library part",
      [
        { key: "part", label: "Part", value: library[0].name, options: library.map((c) => [`${c.name} — ${c.description}`, c.name]) },
        { key: "inst", label: "Instance name", value: `U${n}` },
      ],
      (v) => E.checkName(v.inst, used),
    );
    if (!v) return;
    edit((t) => {
      let next = E.addInstance(t, v.part, v.inst);
      if (at) next = setPosition(next, v.inst, Math.round(at.x / GRID) * GRID, Math.round(at.y / GRID) * GRID);
      return { text: next, note: `Added ${v.inst} : ${v.part}. Drag from its pins to connect.` };
    });
  }

  async function addPortTo(inst, kind) {
    const info = E.instances(src.value).find((i) => i.name === inst);
    if (!info) return;
    const taken = E.portsOf(src.value, info.component).map((p) => p.name);
    const v = await ask(
      `Add port to ${info.component}`,
      [
        { key: "name", label: "Name", value: "" },
        { key: "dir", label: "Direction", value: kind === "bus" ? "inout" : "in", options: DIRS },
        { key: "kind", label: "Type", value: kind, options: KINDS },
        { key: "width", label: "Width (bits)", value: "8", type: "number" },
      ],
      (v) => E.checkName(v.name, taken),
      widthFollowsKind,
    );
    if (v) edit((t) => E.addPort(t, info.component, { name: v.name, dir: v.dir, type: typeFrom(v) }));
  }

  async function editPortOf(inst, port) {
    const p = E.portInfo(src.value, inst, port);
    if (!p) return;
    const t = E.parseType(p.type);
    const taken = E.portsOf(src.value, p.component).map((x) => x.name).filter((n) => n.toLowerCase() !== port.toLowerCase());
    const v = await ask(
      `Port ${port} of ${p.component}`,
      [
        { key: "name", label: "Name", value: port },
        { key: "dir", label: "Direction", value: p.dir, options: DIRS },
        { key: "kind", label: "Type", value: t.kind, options: KINDS },
        { key: "width", label: "Width (bits)", value: String(t.width), type: "number" },
      ],
      (v) => (v.name.toLowerCase() === port.toLowerCase() ? null : E.checkName(v.name, taken)),
      widthFollowsKind,
    );
    if (v) edit((code) => E.editPort(code, p.component, port, { name: v.name, dir: v.dir, type: typeFrom(v, p.type) }));
  }

  async function renameInst(inst) {
    const v = await ask(`Rename instance ${inst}`, [{ key: "name", label: "Instance name", value: inst }], (v) =>
      v.name === inst ? null : E.checkName(v.name, E.usedNames(src.value)),
    );
    if (v && v.name !== inst) edit((t) => E.renameInstance(t, inst, v.name));
  }

  async function renameComp(comp) {
    const v = await ask(`Rename component ${comp}`, [{ key: "name", label: "Component name", value: comp }], (v) =>
      v.name === comp ? null : E.checkName(v.name, E.usedNames(src.value)),
    );
    if (v && v.name !== comp) edit((t) => E.renameComponent(t, comp, v.name));
  }

  /** Add a component and one instance of it; `at` (drawing point) places it there. */
  async function addComponent(at) {
    const used = E.usedNames(src.value);
    let n = 1;
    while (used.includes(`Block${n}`) || used.includes(`U${n}`)) n++;
    const v = await ask(
      "Add component",
      [
        { key: "comp", label: "Component name", value: `Block${n}` },
        { key: "inst", label: "Instance name", value: `U${n}` },
      ],
      (v) => E.checkName(v.comp, used) || E.checkName(v.inst, used) || (v.comp.toLowerCase() === v.inst.toLowerCase() ? "Use different names for the component and the instance." : null),
    );
    if (!v) return;
    edit((t) => {
      let next = E.addComponent(t, v.comp, v.inst);
      if (at) next = setPosition(next, v.inst, Math.round(at.x / GRID) * GRID, Math.round(at.y / GRID) * GRID);
      return { text: next, note: `Added ${v.inst} : ${v.comp}. Right-click it to add ports.` };
    });
  }

  document.getElementById("btn-add-component").addEventListener("click", () => addComponent(null));

  // ---- notes: free text boxes, 'note NAME is "text";' in the layout block

  /** Add a note; `at` (layout point) places it there. */
  async function addNote(at) {
    const used = E.usedNames(src.value);
    let n = 1;
    while (used.some((u) => u.toLowerCase() === `n${n}`)) n++;
    const v = await ask(
      "Add note",
      [
        { key: "name", label: "Name", value: `N${n}` },
        { key: "text", label: "Text", value: "", multiline: true },
      ],
      (v) => E.checkName(v.name, used) || (v.text ? null : "Write the note's text."),
    );
    if (!v) return;
    edit((t) => {
      let next = E.addNote(t, v.name, v.text);
      if (at) next = setPosition(next, v.name, Math.round(at.x / GRID) * GRID, Math.round(at.y / GRID) * GRID);
      return { text: next, note: `Added note ${v.name}. Drag it anywhere.` };
    });
  }

  document.getElementById("btn-add-note").addEventListener("click", () => addNote(null));

  async function editNote(name) {
    const cur = E.notes(src.value).find((x) => x.name.toLowerCase() === name.toLowerCase());
    const v = await ask(`Note ${name}`, [{ key: "text", label: "Text", value: cur ? cur.text : "", multiline: true }], (v) =>
      v.text ? null : "Write the note's text, or delete the note.",
    );
    if (v) edit((t) => E.setNoteText(t, name, v.text));
  }

  // ---- colours: 'NAME ( color => blue );' (same names and tints as src/core/svgStyle.ts)

  const TINTS = { red: "#ef4444", orange: "#f97316", yellow: "#eab308", green: "#22c55e", cyan: "#06b6d4", blue: "#3b82f6", purple: "#a855f7", pink: "#ec4899", gray: "#6b7280" };
  const COLORS = Object.keys(TINTS);

  /** The colour set for an instance or group, or null. */
  function colorOf(text, name) {
    const v = findHint(text, name, "color")?.pairs.find(([k]) => k === "color")?.[1];
    return v ? v.toLowerCase().replace(/^grey$/, "gray") : null;
  }
  const setColor = (text, name, color) =>
    editHint(text, name, (pairs) => [...pairs.filter(([k]) => k !== "color"), ...(color ? [["color", color]] : [])], "color");
  // signal: swatches in the dark tone a coloured wire gets (svgStyle.ts --hdl-signal).
  const colorItem = (name, signal = false) => ({ colors: colorOf(src.value, name), signal, run: (c) => edit((t) => setColor(t, name, c)) });

  // ---- groups
  // Member positions count from the group's position. When blocks join or leave a group, the
  // ones with a position are given the matching new one, so they stay where they are.

  /** Where a block is drawn, in layout coordinates. */
  function layoutPosOf(inst) {
    const svg = canvas.querySelector("svg");
    const node = [...svg.querySelectorAll("g.hdl-node[data-instance]")].find((n) => n.getAttribute("data-instance") === inst);
    const [ox, oy] = (svg.getAttribute("data-offset") || "0,0").split(",").map(Number);
    const t = node ? translateOf(node) : { x: ox, y: oy };
    return { x: Math.round(t.x - ox), y: Math.round(t.y - oy) };
  }
  const hasPosition = (text, inst) => !!findHint(text, inst, "position")?.pairs.some(([k]) => k === "position");

  async function groupBlocks(insts) {
    const used = E.usedNames(src.value);
    let n = 1;
    while (used.some((u) => u.toLowerCase() === `g${n}`)) n++;
    const v = await ask(
      insts.length > 1 ? `Group ${insts.length} blocks` : `Group ${insts[0]}`,
      [
        { key: "name", label: "Group name", value: `G${n}` },
        { key: "label", label: "Title (optional)", value: "" },
      ],
      (v) => E.checkName(v.name, used),
    );
    if (!v) return;
    edit((t) => {
      const placed = insts.filter((i) => hasPosition(t, i)).map((i) => ({ i, p: layoutPosOf(i) }));
      let next = E.addGroup(t, v.name, insts);
      if (placed.length) {
        // The group starts above-left of its placed blocks (room for the title); they keep their place.
        const ox = Math.floor((Math.min(...placed.map((q) => q.p.x)) - 16) / GRID) * GRID;
        const oy = Math.floor((Math.min(...placed.map((q) => q.p.y)) - 40) / GRID) * GRID;
        next = setPosition(next, v.name, ox, oy);
        for (const q of placed) next = setPosition(next, q.i, q.p.x - ox, q.p.y - oy);
      }
      if (v.label) next = editHint(next, v.name, (pairs) => [...pairs.filter(([k]) => k !== "label"), ["label", JSON.stringify(v.label)]]);
      selected.clear();
      return { text: next, note: `Grouped ${insts.join(", ")} as ${v.name}.` };
    });
  }

  /** Take blocks out of their group (or remove the group): placed blocks stay where they are. */
  function leaveGroup(insts, fn) {
    edit((t) => {
      const placed = insts.filter((i) => hasPosition(t, i)).map((i) => ({ i, p: layoutPosOf(i) }));
      let next = fn(t);
      for (const q of placed) next = setPosition(next, q.i, q.p.x, q.p.y);
      return next;
    });
  }

  async function renameGroupDlg(name) {
    const v = await ask(`Rename group ${name}`, [{ key: "name", label: "Group name", value: name }], (v) =>
      v.name === name ? null : E.checkName(v.name, E.usedNames(src.value)),
    );
    if (v && v.name !== name) edit((t) => E.renameGroup(t, name, v.name));
  }

  // ---- context menu

  let menu = null;
  function closeMenu() {
    if (menu) menu.remove();
    menu = null;
  }

  /** items: [{ label, run, disabled?, hint? } | { colors: current, run(color | null) } | "-"] */
  function openMenu(x, y, title, items) {
    closeMenu();
    menu = document.createElement("div");
    menu.className = "hdl-menu";
    const head = document.createElement("div");
    head.className = "hdl-menu-title";
    head.textContent = title;
    menu.appendChild(head);
    for (const it of items) {
      if (it === "-") {
        menu.appendChild(Object.assign(document.createElement("div"), { className: "hdl-menu-sep" }));
        continue;
      }
      if ("colors" in it) {
        // A row of swatches; the first one (no fill) removes the colour.
        const row = document.createElement("div");
        row.className = it.signal ? "hdl-swatches signal" : "hdl-swatches";
        for (const c of [null, ...COLORS]) {
          const b = document.createElement("button");
          b.className = `hdl-swatch${c ? "" : " none"}${c === it.colors ? " current" : ""}`;
          if (c) b.style.setProperty("--sw", TINTS[c]);
          b.title = c ? `color => ${c}` : "No colour";
          b.addEventListener("click", () => {
            closeMenu();
            it.run(c);
          });
          row.appendChild(b);
        }
        menu.appendChild(row);
        continue;
      }
      const b = document.createElement("button");
      b.textContent = it.label;
      b.disabled = !!it.disabled;
      if (it.hint) b.title = it.hint;
      b.addEventListener("click", () => {
        closeMenu();
        it.run();
      });
      menu.appendChild(b);
    }
    document.body.appendChild(menu);
    // Keep it on screen.
    const r = menu.getBoundingClientRect();
    menu.style.left = `${Math.min(x, innerWidth - r.width - 4)}px`;
    menu.style.top = `${Math.min(y, innerHeight - r.height - 4)}px`;
  }

  document.addEventListener("pointerdown", (e) => menu && !menu.contains(e.target) && closeMenu(), true);
  document.addEventListener("keydown", (e) => e.key === "Escape" && closeMenu());
  window.addEventListener("blur", closeMenu);

  document.getElementById("preview").addEventListener("contextmenu", (e) => {
    const svg = canvas.querySelector("svg");
    if (!svg) return;
    e.preventDefault();
    if (isStale()) {
      toast("Fix the errors in the code first: the picture is out of date.", true);
      return;
    }
    const code = src.value;
    const libHint = "Library component: its ports are fixed. Declare your own component (with symbol : …) to change them.";
    const hit = portAt(e);
    if (hit) {
      const p = E.portInfo(code, hit.inst, hit.port);
      const declared = p && p.declared;
      const current = E.getPortSide(code, hit.inst, hit.port);
      openMenu(e.clientX, e.clientY, `${hit.inst}.${hit.port}${p && p.signal ? `  (${p.signal})` : ""}`, [
        { label: "Edit port…", run: () => editPortOf(hit.inst, hit.port), disabled: !declared, hint: declared ? "" : libHint },
        { label: "Delete port", run: () => edit((t) => E.removePort(t, p.component, hit.port)), disabled: !declared, hint: declared ? "" : libHint },
        "-",
        // Side on the block: 'INST.PORT ( side => top );' in the layout block. Works for library parts too.
        ...["top", "bottom", "left", "right"].map((side) => ({
          label: `Move to ${side}${current === side ? "  ✓" : ""}`,
          run: () => edit((t) => E.setPortSide(t, hit.inst, hit.port, side)),
          disabled: current === side,
        })),
        { label: "Automatic side", run: () => edit((t) => E.setPortSide(t, hit.inst, hit.port, null)), disabled: !current, hint: "Back to the side its direction gives (in: input side, out: output side)" },
        "-",
        { label: "Connect to a new diagram port…", run: () => diagramPortDlg(hit.inst, hit.port), disabled: !!(p && p.signal), hint: "A signal on this pin alone, drawn as a terminal at the diagram's edge" },
        { label: "Disconnect", run: () => edit((t) => E.removeAssoc(t, hit.inst, hit.port)), disabled: !(p && p.signal) },
      ]);
      return;
    }
    const noteEl = e.target.closest("g.hdl-note[data-note]");
    if (noteEl) {
      const name = noteEl.getAttribute("data-note");
      openMenu(e.clientX, e.clientY, `Note ${name}`, [
        { label: "Edit text…", run: () => editNote(name) },
        { label: "Automatic position", run: () => applyText(clearPosition(src.value, name)), disabled: !hasPosition(code, name), hint: "In the row of notes below the diagram" },
        "-",
        { label: "Delete note", run: () => edit((t) => E.removeNote(t, name)) },
        "-",
        colorItem(name, true), // the text's colour: the same tones as a signal's
      ]);
      return;
    }
    const node = e.target.closest("g.hdl-node[data-instance]");
    if (node && selected.size > 1 && selected.has(node.getAttribute("data-instance"))) {
      const insts = [...selected];
      openMenu(e.clientX, e.clientY, `${insts.length} blocks selected`, [
        { label: "Group…", run: () => groupBlocks(insts) },
        { label: "Clear selection", run: clearSelection },
        "-",
        { colors: null, run: (c) => edit((t) => (selected.clear(), insts.reduce((acc, i) => setColor(acc, i, c), t))) },
      ]);
      return;
    }
    if (node) {
      const inst = node.getAttribute("data-instance");
      const grp = node.getAttribute("data-group");
      const i = E.instances(code).find((x) => x.name === inst);
      const declared = i && E.components(code).some((c) => c.name.toLowerCase() === i.component.toLowerCase());
      const lib = declared ? {} : { disabled: true, hint: libHint };
      openMenu(e.clientX, e.clientY, `${inst} : ${i ? i.component : "?"}`, [
        { label: "Add port: std_logic", run: () => addPortTo(inst, "std_logic"), ...lib },
        { label: "Add port: std_logic_vector", run: () => addPortTo(inst, "std_logic_vector"), ...lib },
        { label: "Add port: bus", run: () => addPortTo(inst, "bus"), ...lib },
        { label: "Add port: any", run: () => addPortTo(inst, "any"), ...lib },
        "-",
        { label: "Rename instance…", run: () => renameInst(inst) },
        { label: "Rename component…", run: () => renameComp(i.component), ...lib },
        { label: "Label…", run: () => editTextSetting(inst, "label"), hint: "The text in the box, in place of the name" },
        { label: "Comment…", run: () => editTextSetting(inst, "comment"), hint: "A small note inside the box" },
        "-",
        { label: "Delete instance", run: () => edit((t) => E.removeInstance(t, inst)) },
        "-",
        { label: "Group…", run: () => groupBlocks([inst]), hint: "Ctrl+click or Shift+click blocks to group several at once" },
        ...(grp ? [{ label: `Remove from group ${grp}`, run: () => leaveGroup([inst], (t) => E.removeFromGroup(t, inst)) }] : []),
        "-",
        colorItem(inst),
      ]);
      return;
    }
    const frame = e.target.closest("g.hdl-group[data-group]");
    if (frame) {
      const name = frame.getAttribute("data-group");
      const g = E.groups(code).find((x) => x.name === name);
      openMenu(e.clientX, e.clientY, `Group ${name}`, [
        { label: "Rename group…", run: () => renameGroupDlg(name) },
        { label: "Label…", run: () => editTextSetting(name, "label"), hint: "The frame's title, in place of the name" },
        { label: "Comment…", run: () => editTextSetting(name, "comment") },
        { label: "Ungroup", run: () => leaveGroup(g ? g.members : [], (t) => E.removeGroup(t, name)) },
        "-",
        { label: "Automatic position", run: () => applyText(clearPosition(src.value, name)), disabled: !hasPosition(code, name) },
        "-",
        colorItem(name),
      ]);
      return;
    }
    // A wire (within a few pixels: lines are thin) or a diagram port: the signal's colour.
    const net = netAt(e) || e.target.closest("g.hdl-terminal[data-signal]");
    if (net) {
      const sig = net.getAttribute("data-signal");
      openMenu(e.clientX, e.clientY, `Signal ${sig}`, [
        { label: "Rename signal…", run: () => renameSignalDlg(sig) },
        { label: "Type…", run: () => signalTypeDlg(sig) },
        "-",
        colorItem(sig, true),
      ]);
      return;
    }
    // Empty space: add a component where the click was.
    const [ox, oy] = (svg.getAttribute("data-offset") || "0,0").split(",").map(Number);
    const p = toSvg(svg, e.clientX, e.clientY);
    openMenu(e.clientX, e.clientY, "Diagram", [
      { label: "Add component here…", run: () => addComponent({ x: p.x - ox, y: p.y - oy }) },
      { label: "Add library part here…", run: () => addLibraryPart({ x: p.x - ox, y: p.y - oy }), hint: "A gate, amplifier, ADC, … with its own ports" },
      { label: "Add note here…", run: () => addNote({ x: p.x - ox, y: p.y - oy }) },
      "-",
      { label: "Diagram title…", run: diagramTitleDlg },
    ]);
  });

  /** The net (g.hdl-net) under the pointer or a few pixels away from it, or null. */
  function netAt(e) {
    // Nearest first, every pixel: zoomed out, a wire can be under a pixel thick.
    for (let r = 0; r <= 6; r++) {
      for (const [dx, dy] of r ? [[r, 0], [-r, 0], [0, r], [0, -r]] : [[0, 0]]) {
        const el = document.elementFromPoint(e.clientX + dx, e.clientY + dy);
        const g = el && el.closest && el.closest("g.hdl-net[data-signal]");
        if (g && canvas.contains(g)) return g;
      }
    }
    return null;
  }

  // ---- drawing connections

  let wire = null;

  /** Pointer down on a pin: start a connection. Returns true when it did. */
  function startWire(e) {
    const svg = canvas.querySelector("svg");
    if (!svg || isStale()) return false;
    const hit = portAt(e, { labels: false });
    if (!hit) return false;
    e.preventDefault();
    e.stopPropagation();
    const from = centreOf(svg, hit.pin);
    const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
    line.setAttribute("class", "hdl-ghost-wire");
    for (const [k, v] of [["x1", from.x], ["y1", from.y], ["x2", from.x], ["y2", from.y]]) line.setAttribute(k, v);
    svg.appendChild(line);
    svg.setPointerCapture(e.pointerId);
    hit.pin.classList.add("hdl-pin-source");
    wire = { svg, from: hit, line, target: null };
    statusEl.textContent = `${hit.inst}.${hit.port} → drop on another pin or a diagram port`;
    return true;
  }

  function wireTarget(e) {
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const term = under && under.closest("g.hdl-terminal[data-signal]");
    if (term) return { terminal: term, signal: term.getAttribute("data-signal") };
    const hit = portAt(e, { labels: false, except: wire.from.pin });
    return hit && !(hit.inst === wire.from.inst && hit.port === wire.from.port) ? hit : null;
  }

  canvas.addEventListener("pointermove", (e) => {
    if (!wire) return;
    const p = toSvg(wire.svg, e.clientX, e.clientY);
    const t = wireTarget(e);
    canvas.querySelectorAll(".hdl-pin-target").forEach((el) => el.classList.remove("hdl-pin-target"));
    let end = p;
    if (t && t.pin) {
      t.pin.classList.add("hdl-pin-target");
      end = centreOf(wire.svg, t.pin);
    } else if (t && t.terminal) t.terminal.classList.add("hdl-pin-target");
    wire.line.setAttribute("x2", end.x);
    wire.line.setAttribute("y2", end.y);
    wire.target = t;
  });

  function endWire(commit) {
    if (!wire) return;
    const w = wire;
    wire = null;
    w.line.remove();
    canvas.querySelectorAll(".hdl-pin-target, .hdl-pin-source").forEach((el) => el.classList.remove("hdl-pin-target", "hdl-pin-source"));
    statusEl.textContent = "";
    const t = w.target;
    if (!commit || !t) return;
    if (t.terminal) {
      edit((code) => ({ text: E.setAssoc(code, w.from.inst, w.from.port, t.signal), note: `${w.from.inst}.${w.from.port} → ${t.signal}` }));
    } else {
      edit((code) => {
        const r = E.connect(code, w.from.inst, w.from.port, t.inst, t.port);
        return { text: r.text, note: r.note || `Connected by ${r.signal}.` };
      });
    }
  }

  canvas.addEventListener("pointerup", () => endWire(true));
  canvas.addEventListener("pointercancel", () => endWire(false));
  document.addEventListener("keydown", (e) => e.key === "Escape" && endWire(false));

  // Selectors follow the code when a file or template is loaded.
  new MutationObserver(syncSelectors).observe(canvas, { childList: true });
  syncSelectors();

  window.hdlCanvas = { setSetting, getSetting, setPosition, clearPosition, clearAllPositions, findHint };
})();
