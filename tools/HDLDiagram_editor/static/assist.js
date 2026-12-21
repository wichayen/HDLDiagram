// Code helpers for the HDLDiagram editor: an Insert menu that writes code in the right place,
// and context-aware autocomplete (ports inside a port map, signals after '=>', types, layout values).
// Uses src, replaceSelection and onInput from app.js.
"use strict";

// Own scope: app.js already defines names like TYPES at the top level.
(function () {

let LIBRARY = [];

// ---------------------------------------------------------------- reading the current code

// Letters a name may use: ASCII, Thai and Japanese (as src/core/lexer.ts LETTER).
const LETTERS = "A-Za-z_\\u0E00-\\u0E7F\\u3005\\u3040-\\u30FF\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uFF66-\\uFF9F";
const NAME_CH = `${LETTERS}0-9\\-`;
const NAME_PAT = `[${LETTERS}][${NAME_CH}]*`;
const NAME = NAME_PAT;
const TYPE_RE = "std_logic_vector\\s*\\([^)]*\\)|std_logic|bus|any";

/** Components, signals, instances and section positions, read with tolerant regexes. */
function scan(text) {
  const doc = { components: [], signals: [], instances: [], text };
  // Component declarations (not 'U : component X port map', which has ':' before it).
  const compRe = new RegExp(`(?<!:\\s*)\\bcomponent\\s+(${NAME})(?:\\s+is)?\\b([\\s\\S]*?)\\bend\\b(?:\\s+component)?(?:\\s+${NAME})?\\s*;`, "gi");
  for (const m of text.matchAll(compRe)) {
    const body = m[2];
    const ports = [];
    const portRe = new RegExp(`(${NAME}(?:\\s*,\\s*${NAME})*)\\s*:\\s*(inout|in|out)\\b(?:\\s+(${TYPE_RE}))?`, "gi");
    for (const p of body.matchAll(portRe)) {
      for (const n of p[1].split(",")) ports.push({ name: n.trim(), dir: p[2].toLowerCase(), type: p[3] ? p[3].replace(/\s+/g, " ") : "any" });
    }
    const sym = new RegExp(`\\bsymbol\\s*:\\s*(${NAME})`, "i").exec(body);
    doc.components.push({ name: m[1], ports, symbol: sym ? sym[1] : null });
  }
  for (const m of text.matchAll(/\bsignal\s+([^:;]+?)\s*(?::\s*([^;]+))?;/gi)) {
    for (const n of m[1].split(",")) if (n.trim()) doc.signals.push({ name: n.trim(), type: (m[2] || "").trim() });
  }
  for (const m of text.matchAll(new RegExp(`^\\s*(${NAME})\\s*:\\s*(?:component\\s+)?(${NAME})\\s+port\\s+map`, "gim"))) {
    doc.instances.push({ name: m[1], comp: m[2] });
  }
  return doc;
}

/** Offsets of the main sections (-1 when missing). */
function sections(text) {
  const find = (re, from = 0) => {
    re.lastIndex = from;
    const m = re.exec(text);
    return m ? m.index : -1;
  };
  const diag = find(/\bdiagram\b/gi);
  const begin = find(/^\s*begin\b/gim, Math.max(0, diag));
  const endDiag = find(/^\s*end(\s+diagram\b[^;]*)?\s*;/gim, begin < 0 ? 0 : begin);
  const layout = find(/^\s*layout\b[^;\n]*\bis\b/gim);
  const endLayout = layout < 0 ? -1 : find(/^\s*end(\s+layout\b)?\s*;/gim, layout);
  const firstSignal = find(/^\s*signal\b/gim);
  return { diag, begin, endDiag, layout, endLayout, firstSignal };
}

const lineStartAt = (text, pos) => text.lastIndexOf("\n", pos - 1) + 1;
const lineEndAt = (text, pos) => {
  const i = text.indexOf("\n", pos);
  return i < 0 ? text.length : i;
};

function lookup(doc, name) {
  return doc.components.find((c) => c.name === name) || LIBRARY.find((c) => c.name.toLowerCase() === String(name).toLowerCase());
}

function uniqueName(base, taken) {
  const set = new Set(taken.map((t) => t.toLowerCase()));
  if (!set.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) if (!set.has(`${base}${i}`.toLowerCase())) return `${base}${i}`;
}

// ---------------------------------------------------------------- inserting code

/** Insert `code` (whole lines) at offset `pos`; select [selFrom, selTo) relative to the inserted text. */
function insertAt(pos, code, selFrom, selTo) {
  src.focus();
  src.setSelectionRange(pos, pos);
  assist.suppress = true;
  replaceSelection(code);
  assist.suppress = false;
  if (selFrom !== undefined) src.setSelectionRange(pos + selFrom, pos + (selTo ?? selFrom));
  else src.setSelectionRange(pos + code.length, pos + code.length);
  // Bring the insertion into view.
  const line = src.value.slice(0, pos).split("\n").length;
  if (line * 20 < src.scrollTop || line * 20 > src.scrollTop + src.clientHeight - 40) src.scrollTop = Math.max(0, (line - 5) * 20);
}

/** Start of the line holding `pos`, used to insert whole lines before a keyword line. */
function beforeLine(text, pos) {
  return lineStartAt(text, pos);
}

function portLines(ports, indent) {
  if (!ports.length) return "";
  const w = Math.max(...ports.map((p) => p.name.length));
  const dw = Math.max(...ports.map((p) => p.dir.length));
  const typeOf = (p) => (p.type === "std_logic_vector" ? "std_logic_vector(7 downto 0)" : p.type);
  return ports.map((p, i) => `${indent}${p.name.padEnd(w)} : ${p.dir.padEnd(dw)} ${typeOf(p)}${i < ports.length - 1 ? ";" : ""}`).join("\n");
}

function componentCode(name, ports, symbol) {
  const body = ports.length ? `        port (\n${portLines(ports, "            ")}\n        );\n` : "";
  return `    component ${name} is\n${symbol ? `        symbol : ${symbol};\n` : ""}${body}    end component;\n\n`;
}

/** Where declarations go: before the first signal (components) or before 'begin'. */
function declarationPos(text, kind) {
  const s = sections(text);
  if (s.begin < 0) return src.selectionStart;
  if (kind === "component" && s.firstSignal >= 0 && s.firstSignal < s.begin) return beforeLine(text, s.firstSignal + (text[s.firstSignal] === "\n" ? 1 : 0));
  return beforeLine(text, s.begin + (text[s.begin] === "\n" ? 1 : 0));
}

function insertComponent(fromLibrary) {
  const text = src.value;
  const doc = scan(text);
  let ports = [
    { name: "din", dir: "in", type: "std_logic" },
    { name: "dout", dir: "out", type: "std_logic" },
  ];
  let symbol = null;
  let base = "Block";
  if (fromLibrary) {
    const lib = LIBRARY.find((c) => c.name === fromLibrary);
    ports = lib.ports.map((p) => ({ ...p }));
    symbol = lib.name;
    // Own name, so it does not shadow the library part of the same name.
    base = lib.name.replace(/^gate-/, "").replace(/(^|[-_])(\w)/g, (_, s, c) => (s ? "_" : "") + c.toUpperCase()) + "_Block";
  }
  const name = uniqueName(base, doc.components.map((c) => c.name).concat(LIBRARY.map((c) => c.name)));
  const code = componentCode(name, ports, symbol);
  const at = code.indexOf(name);
  insertAt(declarationPos(text, "component"), code, at, at + name.length);
}

function insertSignal() {
  const text = src.value;
  const doc = scan(text);
  const name = uniqueName("s_new", doc.signals.map((s) => s.name));
  const code = `    signal ${name};\n`;
  const at = code.indexOf(name);
  insertAt(declarationPos(text, "signal"), code, at, at + name.length);
}

function insertInstance(compName) {
  const text = src.value;
  const doc = scan(text);
  const comp = lookup(doc, compName);
  if (!comp) return;
  const base = "U_" + comp.name.replace(/^gate-/, "").replace(/-/g, "_").toUpperCase();
  const inst = uniqueName(base, doc.instances.map((i) => i.name));
  const signals = new Set(doc.signals.map((s) => s.name));
  // Map a port to a declared signal of the same name when there is one; leave the rest empty.
  const pairs = comp.ports.map((p) => `${p.name} => ${signals.has(p.name) ? p.name : ""}`);
  let code;
  if (pairs.length <= 3) {
    code = `    ${inst} : ${comp.name} port map ( ${pairs.join(", ")} );\n`;
  } else {
    const w = Math.max(...comp.ports.map((p) => p.name.length));
    const lines = comp.ports.map((p, i) => `        ${p.name.padEnd(w)} => ${signals.has(p.name) ? p.name : ""}${i < comp.ports.length - 1 ? "," : ""}`);
    code = `    ${inst} : ${comp.name} port map (\n${lines.join("\n")}\n    );\n`;
  }
  const s = sections(text);
  const pos = s.endDiag >= 0 ? beforeLine(text, s.endDiag + (text[s.endDiag] === "\n" ? 1 : 0)) : src.selectionStart;
  // Put the caret after the first empty '=> ' so the signal can be typed (autocomplete helps).
  const empty = code.search(/=> (?=[,\s)])/);
  insertAt(pos, code, empty >= 0 ? empty + 3 : 0);
  if (empty >= 0) setTimeout(() => assist.open(true), 0);
}

function ensureLayout() {
  let text = src.value;
  let s = sections(text);
  if (s.layout >= 0 && s.endLayout >= 0) return s;
  const block = `\nlayout is\n    style : classic;     -- classic | simple | schematic | rtl\nend layout;\n`;
  const end = s.endDiag >= 0 ? lineEndAt(text, s.endDiag + 1) : text.length;
  insertAt(end, (text[end - 1] === "\n" || end === text.length ? "" : "") + "\n" + block.trimEnd() + "\n");
  text = src.value;
  return sections(text);
}

function insertLayout() {
  const before = sections(src.value);
  const s = ensureLayout();
  if (before.layout >= 0) {
    // Already there: just move to it.
    const p = lineEndAt(src.value, s.layout + 1);
    src.setSelectionRange(p, p);
    src.scrollTop = Math.max(0, (src.value.slice(0, p).split("\n").length - 5) * 20);
  }
}

function insertHint(inst) {
  const s = ensureLayout();
  const text = src.value;
  const pos = beforeLine(text, s.endLayout + (text[s.endLayout] === "\n" ? 1 : 0));
  const code = `    ${inst} ( row => 1 );\n`;
  const at = code.indexOf("row");
  insertAt(pos, code, at, at + "row => 1".length);
}

// ---------------------------------------------------------------- Insert menu

function buildInsertMenu() {
  const sel = document.getElementById("insert");
  const doc = scan(src.value);
  sel.innerHTML = "";
  sel.add(new Option("Insert…", ""));
  const group = (label, items) => {
    if (!items.length) return;
    const g = document.createElement("optgroup");
    g.label = label;
    for (const [text, value] of items) g.appendChild(new Option(text, value));
    sel.appendChild(g);
  };
  group("Declarations", [
    ["Component", "comp"],
    ["Signal", "signal"],
  ]);
  group("Component with a library icon", LIBRARY.filter((c) => c.icon).map((c) => [`${c.name} — ${c.description}`, `icon:${c.name}`]));
  group("Instance of your component", doc.components.map((c) => [`${c.name} (${c.ports.length} ports)`, `inst:${c.name}`]));
  group("Instance of a library part", LIBRARY.map((c) => [`${c.name} — ${c.description}`, `inst:${c.name}`]));
  group("Layout", [["Layout block", "layout"], ...doc.instances.map((i) => [`Hint for ${i.name}`, `hint:${i.name}`])]);
}

function onInsert(e) {
  const v = e.target.value;
  e.target.value = "";
  if (!v) return;
  const [kind, arg] = [v.split(":")[0], v.slice(v.indexOf(":") + 1)];
  if (kind === "comp") insertComponent(null);
  else if (kind === "signal") insertSignal();
  else if (kind === "icon") insertComponent(arg);
  else if (kind === "inst") insertInstance(arg);
  else if (kind === "layout") insertLayout();
  else if (kind === "hint") insertHint(arg);
}

// ---------------------------------------------------------------- autocomplete

const KEYWORD_ITEMS = [
  ["component", "component Name is\n        port ( a : in std_logic; y : out std_logic );\n    end component;", "declare a block"],
  ["signal", "signal name;", "declare a connection"],
  ["begin", "begin", ""],
  ["end diagram;", "end diagram;", ""],
  ["end component;", "end component;", ""],
  ["end layout;", "end layout;", ""],
  ["layout", "layout is\n    \nend layout;", "layout block"],
  ["port map", "port map ( ", ""],
  ["symbol", "symbol : ", "library icon"],
];
const DIRS = ["in", "out", "inout"];
const TYPES = [
  ["std_logic", "std_logic", "single wire"],
  ["std_logic_vector", "std_logic_vector(7 downto 0)", "multi-bit"],
  ["bus", "bus", "interface / data flow"],
  ["any", "any", "type left open (takes the signal's)"],
];
const LAYOUT_SETTINGS = {
  style: ["classic", "simple", "schematic", "rtl"],
  mode: ["auto", "hybrid", "manual"],
  direction: ["left-to-right", "right-to-left", "top-to-bottom", "bottom-to-top"],
  routing: ["orthogonal", "straight", "polyline"],
};
const HINT_KEYS = ["row", "column", "region", "size", "label", "comment", "color", "position", "locked", "ports"];
const HINT_VALUES = {
  region: ["left", "center", "right", "top", "middle", "bottom", "top-left", "top-right", "bottom-left", "bottom-right"],
  size: ["small", "medium", "large", "(200, 120)"],
  ports: ["declared", "auto"],
  locked: ["true", "false"],
  position: ["(100, 100)", "auto"],
  label: ['""'],
  comment: ['""'],
  color: ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "pink", "gray"],
};

const item = (label, insert = label, detail = "") => ({ label, insert, detail });

/** Suggestions for the caret position: { prefix, items, strong } (strong = show even without a prefix). */
function suggestions() {
  const text = src.value;
  const pos = src.selectionStart;
  const before = text.slice(0, pos);
  const line = before.slice(lineStartAt(text, pos));
  const prefix = new RegExp(`[${NAME_CH}]*$`).exec(line)[0];
  const head = line.slice(0, line.length - prefix.length);
  const doc = scan(text);
  const s = sections(text);

  // Inside the layout block.
  if (s.layout >= 0 && pos > s.layout && (s.endLayout < 0 || pos <= s.endLayout + 1)) {
    // 'group NAME is A, B, ': instance names.
    if (new RegExp(`^\\s*group\\s+${NAME}\\s+is\\b[^;]*(\\bis|,)\\s*$`, "i").test(head)) {
      return { prefix, strong: true, items: doc.instances.map((i) => item(i.name, i.name, i.comp)) };
    }
    let m = /^\s*(\w+)\s*:\s*$/.exec(head);
    if (m && LAYOUT_SETTINGS[m[1].toLowerCase()]) return { prefix, strong: true, items: LAYOUT_SETTINGS[m[1].toLowerCase()].map((v) => item(v, v + ";")) };
    // Port sides: 'U1.' lists the instance's ports, 'U1.clk ( side => ' the sides.
    m = new RegExp(`^\\s*(${NAME})\\s*\\.\\s*$`).exec(head);
    if (m) {
      const inst = doc.instances.find((i) => i.name.toLowerCase() === m[1].toLowerCase());
      const comp = inst && (doc.components.find((c) => c.name.toLowerCase() === inst.comp.toLowerCase()) || LIBRARY.find((c) => c.name === inst.comp.toLowerCase()));
      return { prefix, strong: true, items: (comp ? comp.ports : []).map((p) => item(p.name, `${p.name} ( side => `, "side on the block")) };
    }
    m = new RegExp(`^\\s*${NAME}\\s*\\.\\s*${NAME}\\s*\\(([^)]*)$`).exec(head);
    if (m) {
      if (/\bside\s*=>\s*$/i.test(m[1])) return { prefix, strong: true, items: ["top", "bottom", "left", "right"].map((v) => item(v, `${v} );`)) };
      return { prefix, strong: !m[1].trim(), items: m[1].trim() ? [] : [item("side", "side => ")] };
    }
    m = new RegExp(`^\\s*(${NAME})\\s*\\(([^)]*)$`).exec(head);
    if (m) {
      const inner = m[2];
      const kv = /(\w+)\s*=>\s*$/.exec(inner);
      if (kv) return { prefix, strong: true, items: (HINT_VALUES[kv[1].toLowerCase()] || []).map((v) => item(v)) };
      if (/(^|,)\s*$/.test(inner)) {
        const used = new Set([...inner.matchAll(/(\w+)\s*=>/g)].map((x) => x[1].toLowerCase()));
        // A signal takes color (its wire's colour) and, when it is a diagram port, position.
        const isInst = doc.instances.some((i) => i.name.toLowerCase() === m[1].toLowerCase());
        const isSignal = !isInst && doc.signals.some((g) => g.name.toLowerCase() === m[1].toLowerCase());
        // A note takes position, size and color.
        const isNote = !isInst && new RegExp(`^\\s*note\\s+${m[1].replace(/-/g, "\\-")}\\s+is\\b`, "im").test(text.slice(s.layout));
        const keys = isSignal ? ["color", "position"] : isNote ? ["position", "size", "color"] : HINT_KEYS;
        return { prefix, strong: true, items: keys.filter((k) => !used.has(k)).map((k) => item(k, `${k} => `)) };
      }
      return { prefix, items: [] };
    }
    if (/^\s*$/.test(head)) {
      return {
        prefix,
        items: [
          ...doc.instances.map((i) => item(i.name, `${i.name} ( `, `hint for ${i.comp}`)),
          // Groups declared in the layout block take settings like an instance.
          ...[...text.slice(s.layout).matchAll(new RegExp(`^\\s*group\\s+(${NAME})\\s+is\\b`, "gim"))].map((g) => item(g[1], `${g[1]} ( `, "group settings")),
          ...[...text.slice(s.layout).matchAll(new RegExp(`^\\s*note\\s+(${NAME})\\s+is\\b`, "gim"))].map((g) => item(g[1], `${g[1]} ( position => `, "note position")),
          ...doc.signals.map((g) => item(g.name, `${g.name} ( color => `, "signal colour")),
          item("group", "group NAME is ", "instances in a titled frame"),
          item("note", 'note NAME is "', "free text box (\\n: new line)"),
          ...Object.keys(LAYOUT_SETTINGS).map((k) => item(k, `${k} : `, "setting")),
          item("end layout;"),
        ],
      };
    }
    return { prefix, items: [] };
  }

  // Inside an open 'port map ('.
  const pm = before.toLowerCase().lastIndexOf("port map");
  if (pm >= 0) {
    const open = before.indexOf("(", pm);
    if (open >= 0 && !before.slice(open).includes(")")) {
      const header = new RegExp(`(${NAME})\\s*:\\s*(?:component\\s+)?(${NAME})\\s+port\\s+map\\s*$`, "i").exec(before.slice(0, pm + 8));
      const inner = before.slice(open + 1);
      const last = inner.slice(inner.lastIndexOf(",") + 1);
      if (/=>\s*[\w-]*$/.test(last)) {
        const comp = header && lookup(doc, header[2]);
        const portName = new RegExp(`([${NAME_CH}]+)\\s*=>`).exec(last)?.[1];
        const port = comp?.ports.find((p) => p.name === portName);
        // Signals whose declared type matches the port first.
        const sigs = [...doc.signals].sort((a, b) => Number(!!b.type && port && b.type.startsWith(port.type)) - Number(!!a.type && port && a.type.startsWith(port.type)));
        return { prefix, strong: true, items: sigs.map((g) => item(g.name, g.name, g.type || "untyped")) };
      }
      const comp = header && lookup(doc, header[2]);
      if (comp) {
        const used = new Set([...inner.matchAll(new RegExp(`([${NAME_CH}]+)\\s*=>`, "g"))].map((x) => x[1]));
        return { prefix, strong: true, items: comp.ports.filter((p) => !used.has(p.name)).map((p) => item(p.name, `${p.name} => `, `${p.dir} ${p.type}`)) };
      }
      return { prefix, items: [] };
    }
  }

  // Port declarations inside 'port (' of a component.
  const pd = before.toLowerCase().lastIndexOf("port");
  if (pd >= 0 && !/^\s*map/i.test(before.slice(pd + 4))) {
    const open = before.indexOf("(", pd);
    if (open >= 0 && !before.slice(open).includes(")")) {
      const last = before.slice(open + 1).split(";").pop();
      if (new RegExp(`${NAME}\\s*:\\s*(inout|in|out)\\s+[\\w-]*$`, "i").test(last)) return { prefix, strong: true, items: TYPES.map(([l, i, d]) => item(l, i, d)) };
      if (new RegExp(`${NAME}\\s*:\\s*[\\w-]*$`).test(last)) return { prefix, strong: true, items: DIRS.map((d) => item(d, d + " ")) };
      return { prefix, items: [] };
    }
  }

  // 'signal x :' and 'symbol :'.
  if (/^\s*signal\b[^;]*:\s*$/i.test(head)) return { prefix, strong: true, items: TYPES.map(([l, i, d]) => item(l, i + ";", d)) };
  if (/^\s*symbol\s*:\s*$/i.test(head)) return { prefix, strong: true, items: LIBRARY.filter((c) => c.icon).map((c) => item(c.name, c.name + ";", c.description)) };

  // Instance header 'U1 : '.
  if (s.begin >= 0 && pos > s.begin && new RegExp(`^\\s*${NAME}\\s*:\\s*(component\\s+)?$`, "i").test(head)) {
    return {
      prefix,
      strong: true,
      items: [
        ...doc.components.map((c) => item(c.name, `${c.name} port map ( `, `${c.ports.length} ports`)),
        ...LIBRARY.map((c) => item(c.name, `${c.name} port map ( `, c.description)),
      ],
    };
  }

  // Anything else: keywords and names.
  if (/^\s*$/.test(head) || /\s$/.test(head)) {
    return {
      prefix,
      items: [
        ...KEYWORD_ITEMS.map(([l, i, d]) => item(l, i, d)),
        ...TYPES.map(([l, i, d]) => item(l, i, d)),
        ...doc.signals.map((g) => item(g.name, g.name, "signal")),
      ],
    };
  }
  return { prefix, items: [] };
}

const assist = {
  box: null,
  items: [],
  index: 0,
  prefix: "",
  suppress: false,

  init() {
    this.box = document.createElement("ul");
    this.box.className = "complete";
    this.box.hidden = true;
    document.querySelector(".code").appendChild(this.box);
    this.box.addEventListener("mousedown", (e) => {
      const li = e.target.closest("li");
      if (!li) return;
      e.preventDefault();
      this.index = Number(li.dataset.i);
      this.accept();
    });
  },

  /** Show suggestions; `force` = also with an empty prefix in a weak context (Ctrl+Space). */
  open(force = false) {
    const { prefix, items, strong } = suggestions();
    const p = prefix.toLowerCase();
    if (!prefix && !strong && !force) return this.close();
    const starts = items.filter((i) => i.label.toLowerCase().startsWith(p));
    const contains = items.filter((i) => !i.label.toLowerCase().startsWith(p) && i.label.toLowerCase().includes(p));
    const list = [...starts, ...contains].slice(0, 12);
    // Nothing to add if the only match is already typed in full and inserts nothing more.
    if (!list.length || (list.length === 1 && list[0].insert === prefix)) return this.close();
    this.items = list;
    this.prefix = prefix;
    this.index = 0;
    this.render();
  },

  render() {
    this.box.innerHTML = this.items
      .map((it, i) => `<li data-i="${i}" class="${i === this.index ? "active" : ""}"><span>${esc(it.label)}</span>${it.detail ? `<em>${esc(it.detail)}</em>` : ""}</li>`)
      .join("");
    const { x, y } = caretXY();
    this.box.style.left = `${x}px`;
    this.box.style.top = `${y + 20}px`;
    this.box.hidden = false;
    // Scroll only the list itself (scrollIntoView would also scroll the editor container).
    const li = this.box.querySelector("li.active");
    if (li) {
      if (li.offsetTop < this.box.scrollTop) this.box.scrollTop = li.offsetTop;
      else if (li.offsetTop + li.offsetHeight > this.box.scrollTop + this.box.clientHeight) this.box.scrollTop = li.offsetTop + li.offsetHeight - this.box.clientHeight;
    }
  },

  close() {
    this.box.hidden = true;
    this.items = [];
  },

  get isOpen() {
    return !this.box.hidden;
  },

  move(d) {
    this.index = (this.index + d + this.items.length) % this.items.length;
    this.render();
  },

  accept() {
    const it = this.items[this.index];
    if (!it) return this.close();
    const end = src.selectionStart;
    // Replace the typed prefix, and the rest of the word to the right of the caret.
    const after = new RegExp(`^[${NAME_CH}]*`).exec(src.value.slice(end))[0];
    src.setSelectionRange(end - this.prefix.length, end + after.length);
    this.close();
    this.suppress = true;
    replaceSelection(it.insert);
    this.suppress = false;
    // Values that need typing next (a signal after 'port =>', a type after ':') open the list again.
    if (/(=>|:|\(|,)\s*$/.test(it.insert)) setTimeout(() => this.open(), 0);
  },
};

/** Pixel position of the caret inside .code (monospace font, 20 px lines). */
let charW = 0;
function caretXY() {
  if (!charW) {
    const probe = document.createElement("span");
    probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre;font:13px/20px var(--mono)";
    probe.textContent = "M".repeat(50);
    document.body.appendChild(probe);
    charW = probe.getBoundingClientRect().width / 50;
    probe.remove();
  }
  const before = src.value.slice(0, src.selectionStart).split("\n");
  const col = before[before.length - 1].replace(/\t/g, "    ").length;
  return { x: 10 + col * charW - src.scrollLeft, y: 8 + (before.length - 1) * 20 - src.scrollTop };
}

// Capture on document so these keys are handled before the editor's own Tab/Enter handling.
document.addEventListener(
  "keydown",
  (e) => {
    if (e.target !== src) return;
    if ((e.ctrlKey || e.metaKey) && e.code === "Space") {
      e.preventDefault();
      assist.open(true);
      return;
    }
    if (!assist.isOpen) return;
    const handled = { ArrowDown: () => assist.move(1), ArrowUp: () => assist.move(-1), Enter: () => assist.accept(), Tab: () => assist.accept(), Escape: () => assist.close() }[e.key];
    if (handled) {
      e.preventDefault();
      e.stopImmediatePropagation();
      handled();
    }
  },
  true,
);

src.addEventListener("input", (e) => {
  if (assist.suppress) return;
  const typed = e.data ?? "";
  // Open on word characters, and after ' ', '(' or ',' where a strong context may follow.
  if (new RegExp(`[${NAME_CH}]$`).test(typed) || /[ (,]$/.test(typed)) assist.open();
  else assist.close();
});
src.addEventListener("blur", () => setTimeout(() => assist.close(), 100));
src.addEventListener("click", () => assist.close());
src.addEventListener("scroll", () => assist.isOpen && assist.render());

document.getElementById("insert").addEventListener("focus", buildInsertMenu);
document.getElementById("insert").addEventListener("mousedown", buildInsertMenu);
document.getElementById("insert").addEventListener("change", onInsert);

assist.init();
// For debugging in the browser console.
window.hdlAssist = { suggestions, scan, sections, assist };
api("/api/library")
  .then((lib) => {
    LIBRARY = lib;
    buildInsertMenu();
  })
  .catch((e) => console.error("library", e));
})();
