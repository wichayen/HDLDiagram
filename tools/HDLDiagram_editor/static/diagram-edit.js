// Text edits on hdldiagram code, used by the preview's context menus and wire dragging:
// components and their ports, instance port maps, signals. Every function takes the code and
// returns new code; comments and formatting elsewhere are kept.
// Plain script (browser) and CommonJS (tests): exposes `hdlEdit`.
"use strict";

(function (root) {
  // Letters a name may use: ASCII, Thai and Japanese (as src/core/lexer.ts LETTER).
  const LETTERS = "A-Za-z_\\u0E00-\\u0E7F\\u3005\\u3040-\\u30FF\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uFF66-\\uFF9F";
  const NAME_CH = `${LETTERS}0-9\\-`;
  const NAME_PAT = `[${LETTERS}][${NAME_CH}]*`;
  const IDENT = new RegExp(`^${NAME_PAT}$`);
  const RESERVED = new Set([
    "diagram", "is", "begin", "end", "component", "port", "map", "signal", "layout", "in", "out",
    "inout", "std_logic", "std_logic_vector", "bus", "any", "downto", "to", "open", "symbol", "entity", "group", "note",
  ]);
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();

  /** Code with comments and strings blanked out (same length), for scanning. */
  function mask(text) {
    return text.replace(/--[^\n]*|\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"?/g, (m) => " ".repeat(m.length));
  }

  /** Index of the ')' matching the '(' at `open`, or -1. */
  function matchParen(m, open) {
    let depth = 0;
    for (let i = open; i < m.length; i++) {
      if (m[i] === "(") depth++;
      else if (m[i] === ")" && --depth === 0) return i;
    }
    return -1;
  }

  /** Split m[from, to) at top-level `sep`: trimmed pieces with their offsets. */
  function split(m, from, to, sep) {
    const out = [];
    let depth = 0;
    let s = from;
    for (let i = from; i <= to; i++) {
      const ch = i < to ? m[i] : sep;
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      else if (ch === sep && depth === 0) {
        let a = s;
        let b = i;
        while (a < b && /\s/.test(m[a])) a++;
        while (b > a && /\s/.test(m[b - 1])) b--;
        if (b > a) out.push({ start: a, end: b });
        s = i + 1;
      }
    }
    return out;
  }

  /** Identifiers in m[from, to) with offsets. */
  function idents(m, from, to) {
    const out = [];
    const re = new RegExp(NAME_PAT, "g");
    re.lastIndex = from;
    let x;
    while ((x = re.exec(m)) && x.index < to) out.push({ name: x[0], start: x.index, end: x.index + x[0].length });
    return out;
  }

  /** Indentation of the line holding offset `at`. */
  function indentAt(text, at) {
    const ls = text.lastIndexOf("\n", at - 1) + 1;
    return /^[ \t]*/.exec(text.slice(ls))[0];
  }

  // ------------------------------------------------------------ reading

  /** Component declarations: name offsets, port clause and port groups. */
  function components(text) {
    const m = mask(text);
    const out = [];
    const re = new RegExp(`\\bcomponent\\s+(${NAME_PAT})`, "gi");
    let x;
    while ((x = re.exec(m))) {
      const before = m.slice(0, x.index).trimEnd();
      if (before.endsWith(":") || /\bend$/i.test(before)) continue; // instance 'U : component X' or 'end component'
      const nameStart = x.index + x[0].length - x[1].length;
      const endRe = new RegExp(`\\bend\\b(\\s+component\\b)?(\\s+(${NAME_PAT}))?\\s*;`, "gi");
      endRe.lastIndex = nameStart;
      const e = endRe.exec(m);
      if (!e) continue;
      // Header ends after the name, or after 'is'.
      const is = /^\s+is\b/i.exec(m.slice(nameStart + x[1].length));
      const headerEnd = nameStart + x[1].length + (is ? is[0].length : 0);
      let port = null;
      const pr = /\bport\s*\(/gi;
      pr.lastIndex = headerEnd;
      const p = pr.exec(m);
      if (p && p.index < e.index) {
        const open = p.index + p[0].length - 1;
        const close = matchParen(m, open);
        const groups = split(m, open + 1, close, ";").map((g) => {
          const colon = m.indexOf(":", g.start);
          const names = idents(m, g.start, colon);
          const dm = /\s*(inout|in|out)\b\s*/iy;
          dm.lastIndex = colon + 1;
          const d = dm.exec(m);
          const typeStart = d ? colon + 1 + d[0].length : colon + 1;
          return {
            ...g,
            names,
            dir: d ? d[1].toLowerCase() : "",
            dirStart: d ? colon + 1 + d[0].indexOf(d[1]) : colon + 1,
            typeStart,
            type: text.slice(typeStart, g.end).trim(),
          };
        });
        port = { start: p.index, open, close, groups };
      }
      let endName = null;
      if (e[3]) {
        const s = e.index + e[0].lastIndexOf(e[3]);
        endName = { start: s, end: s + e[3].length };
      }
      out.push({ name: x[1], nameStart, nameEnd: nameStart + x[1].length, start: x.index, end: e.index + e[0].length, headerEnd, port, endName });
      re.lastIndex = e.index + e[0].length;
    }
    return out;
  }

  /** Instances 'U : X port map ( ... );' with their associations. */
  function instances(text) {
    const m = mask(text);
    const out = [];
    const re = new RegExp(`(${NAME_PAT})\\s*:\\s*(?:component\\s+)?(${NAME_PAT})\\s+port\\s+map\\s*\\(`, "gi");
    let x;
    while ((x = re.exec(m))) {
      if (x.index > 0 && new RegExp(`[${NAME_CH}]`).test(m[x.index - 1])) continue;
      const open = x.index + x[0].length - 1;
      const close = matchParen(m, open);
      if (close < 0) break;
      const compStart = x.index + x[0].search(new RegExp(`(?<![${NAME_CH}])${x[2].replace(/-/g, "\\-")}\\s+port\\b`, "i"));
      const assocs = split(m, open + 1, close, ",").map((a) => {
        const arrow = m.indexOf("=>", a.start);
        if (arrow < 0 || arrow > a.end) return { ...a, formal: null, actual: text.slice(a.start, a.end).trim() };
        const f = idents(m, a.start, arrow)[0];
        let as = arrow + 2;
        while (as < a.end && /\s/.test(m[as])) as++;
        return { ...a, formal: f ? f.name : null, formalStart: f?.start, formalEnd: f?.end, actual: text.slice(as, a.end).trim(), actualStart: as, actualEnd: a.end };
      });
      out.push({ name: x[1], nameStart: x.index, nameEnd: x.index + x[1].length, component: x[2], compStart, compEnd: compStart + x[2].length, open, close, assocs });
      re.lastIndex = close;
    }
    return out;
  }

  /** Declared signals: name, type text (null when left to the ports), declaration end. */
  function signals(text) {
    const m = mask(text);
    const out = [];
    const re = /\bsignal\s+([^;:]+?)\s*(?::\s*([^;]+?))?\s*;/gi;
    let x;
    while ((x = re.exec(m))) {
      const namesStart = x.index + x[0].indexOf(x[1]);
      for (const n of idents(m, namesStart, namesStart + x[1].length)) {
        out.push({ name: n.name, type: x[2] ? text.substr(x.index + x[0].indexOf(x[2]), x[2].length).trim() : null, declEnd: x.index + x[0].length });
      }
    }
    return out;
  }

  const findComp = (text, name) => components(text).find((c) => same(c.name, name));
  const findInst = (text, name) => instances(text).find((i) => same(i.name, name));

  /** The port's group in a declared component: { comp, group, entry } or null. */
  function findPort(text, comp, port) {
    const c = findComp(text, comp);
    if (!c || !c.port) return null;
    for (const g of c.port.groups) {
      const entry = g.names.find((n) => same(n.name, port));
      if (entry) return { comp: c, group: g, entry };
    }
    return null;
  }

  /** What the code says about an instance's port: its declaration (if any) and connected signal. */
  function portInfo(text, inst, port) {
    const i = findInst(text, inst);
    if (!i) return null;
    const p = findPort(text, i.component, port);
    const a = i.assocs.find((x) => x.formal && same(x.formal, port));
    const actual = a && IDENT.test(a.actual) && !same(a.actual, "open") ? a.actual : null;
    return { instance: i.name, component: i.component, declared: !!findComp(text, i.component), dir: p?.group.dir ?? null, type: p?.group.type ?? null, signal: actual };
  }

  /** Ports of a declared component, in order: [{ name, dir, type }]. */
  function portsOf(text, comp) {
    const c = findComp(text, comp);
    if (!c || !c.port) return [];
    return c.port.groups.flatMap((g) => g.names.map((n) => ({ name: n.name, dir: g.dir, type: g.type })));
  }

  // ------------------------------------------------------------ checks

  /** Error message for a bad new name, or null. `taken` lists names already in use. */
  function checkName(name, taken = []) {
    if (!IDENT.test(name)) return `'${name}' is not a valid name: start with a letter or '_', then letters, digits, '_' or '-'.`;
    if (RESERVED.has(name.toLowerCase())) return `'${name}' is a reserved word.`;
    if (taken.some((t) => same(t, name))) return `'${name}' is already used.`;
    return null;
  }

  const usedNames = (text) => [
    ...components(text).map((c) => c.name),
    ...instances(text).map((i) => i.name),
    ...signals(text).map((s) => s.name),
    ...groups(text).map((g) => g.name),
    ...notes(text).map((n) => n.name),
  ];

  // ------------------------------------------------------------ list edits

  /** Remove item k from a separated list of items [{start, end}] (with its separator). */
  function removeItem(text, items, k) {
    const it = items[k];
    if (items.length === 1) return text.slice(0, it.start) + text.slice(it.end);
    if (k > 0) return text.slice(0, items[k - 1].end) + text.slice(it.end);
    return text.slice(0, it.start) + text.slice(items[k + 1].start);
  }

  /** Append `item` to a list that ends at `lastEnd` (multi-line lists get a new line). */
  function appendItem(text, open, close, items, sep, item) {
    if (!items.length) return text.slice(0, open + 1) + ` ${item} ` + text.slice(close);
    const last = items[items.length - 1];
    const multiline = text.slice(open, close).includes("\n");
    const glue = multiline ? `${sep}\n${indentAt(text, last.start)}` : `${sep} `;
    return text.slice(0, last.end) + glue + item + text.slice(last.end);
  }

  // ------------------------------------------------------------ ports

  function addPort(text, comp, { name, dir, type }) {
    const c = findComp(text, comp);
    if (!c) throw new Error(`Component '${comp}' is not declared in this code (library components cannot be changed).`);
    const err = checkName(name, portsOf(text, comp).map((p) => p.name));
    if (err) throw new Error(err);
    const decl = `${name} : ${dir} ${type}`;
    if (!c.port) {
      const ind = indentAt(text, c.start);
      return text.slice(0, c.headerEnd) + `\n${ind}    port ( ${decl} );` + text.slice(c.headerEnd);
    }
    return appendItem(text, c.port.open, c.port.close, c.port.groups, ";", decl);
  }

  /** Take a name out of a port group, leaving the rest of the group. */
  function dropFromGroup(text, comp, port) {
    const f = findPort(text, comp, port);
    if (!f) throw new Error(`Port '${port}' is not declared in component '${comp}'.`);
    const { group: g, entry } = f;
    if (g.names.length > 1) {
      const k = g.names.indexOf(entry);
      const items = g.names;
      return k > 0
        ? text.slice(0, items[k - 1].end) + text.slice(entry.end)
        : text.slice(0, entry.start) + text.slice(items[1].start);
    }
    const groups = f.comp.port.groups;
    return removeItem(text, groups, groups.indexOf(g));
  }

  function removePort(text, comp, port) {
    text = dropFromGroup(text, comp, port);
    // Every instance of the component loses its association for the port.
    for (;;) {
      const i = instances(text).find((x) => same(x.component, comp) && x.assocs.some((a) => a.formal && same(a.formal, port)));
      if (!i) break;
      text = removeItem(text, i.assocs, i.assocs.findIndex((a) => a.formal && same(a.formal, port)));
    }
    for (const i of instances(text).filter((x) => same(x.component, comp))) text = setPortSide(text, i.name, port, null);
    return text;
  }

  /** Change a port's name, direction and type; port maps follow a rename. */
  function editPort(text, comp, port, { name, dir, type }) {
    const f = findPort(text, comp, port);
    if (!f) throw new Error(`Port '${port}' is not declared in component '${comp}'.`);
    if (!same(name, port)) {
      const err = checkName(name, portsOf(text, comp).map((p) => p.name).filter((n) => !same(n, port)));
      if (err) throw new Error(err);
    }
    const g = f.group;
    if (g.names.length === 1) {
      // Replace 'name : dir type' in place.
      text = text.slice(0, g.names[0].start) + name + text.slice(g.names[0].end, g.dirStart) + `${dir} ${type}` + text.slice(g.end);
    } else if (g.dir === dir && g.type === type) {
      text = text.slice(0, f.entry.start) + name + text.slice(f.entry.end);
    } else {
      // Leave the shared group, and declare the port on its own.
      text = addPort(dropFromGroup(text, comp, port), comp, { name, dir, type });
    }
    if (!same(name, port)) {
      for (const i of instances(text).filter((x) => same(x.component, comp)).reverse()) {
        const a = i.assocs.find((x) => x.formal && same(x.formal, port));
        if (a) text = text.slice(0, a.formalStart) + name + text.slice(a.formalEnd);
      }
      for (const i of instances(text).filter((x) => same(x.component, comp))) {
        text = text.replace(sideLineRe(i.name, port), (all, ind, inst, dot) => `${ind}${inst}${dot}${name}${all.slice(ind.length + inst.length + dot.length + port.length)}`);
      }
    }
    return text;
  }

  // ------------------------------------------------------------ connections

  /** Connect an instance's port to `signal` (replacing what it had). */
  function setAssoc(text, inst, port, signal) {
    const i = findInst(text, inst);
    if (!i) throw new Error(`Instance '${inst}' not found.`);
    const a = i.assocs.find((x) => x.formal && same(x.formal, port));
    if (a) return text.slice(0, a.actualStart) + signal + text.slice(a.actualEnd);
    return appendItem(text, i.open, i.close, i.assocs, ",", `${port} => ${signal}`);
  }

  function removeAssoc(text, inst, port) {
    const i = findInst(text, inst);
    const k = i ? i.assocs.findIndex((x) => x.formal && same(x.formal, port)) : -1;
    return k < 0 ? text : removeItem(text, i.assocs, k);
  }

  /** Declare a signal after the last signal declaration (or before 'begin'). */
  function addSignal(text, name, type) {
    const decl = type ? `signal ${name} : ${type};` : `signal ${name};`;
    const sigs = signals(text);
    if (sigs.length) {
      const at = Math.max(...sigs.map((s) => s.declEnd));
      return text.slice(0, at) + `\n${indentAt(text, at - 1)}${decl}` + text.slice(at);
    }
    const b = /^[ \t]*begin\b/im.exec(mask(text));
    if (!b) throw new Error("No 'begin' found.");
    return text.slice(0, b.index) + `    ${decl}\n` + text.slice(b.index);
  }

  /** A signal name not used yet, from `base`. */
  function freshSignal(text, base) {
    const taken = usedNames(text);
    let name = base;
    for (let k = 2; taken.some((t) => same(t, name)); k++) name = `${base}_${k}`;
    return name;
  }

  /**
   * Connect port (instA, portA) to port (instB, portB): both end up on one signal. An existing
   * signal is reused (instA's first); otherwise a new one is declared, typed like the ports.
   * Returns { text, signal, note }.
   */
  function connect(text, instA, portA, instB, portB) {
    if (same(instA, instB) && same(portA, portB)) return { text, signal: null, note: "Same port." };
    const a = portInfo(text, instA, portA);
    const b = portInfo(text, instB, portB);
    if (!a || !b) throw new Error("Instance not found in the code.");
    if (a.signal && b.signal && same(a.signal, b.signal)) return { text, signal: a.signal, note: `Already connected by ${a.signal}.` };
    let signal = a.signal || b.signal;
    let note = "";
    if (a.signal && b.signal) note = `${instB}.${portB} moved from ${b.signal} to ${a.signal}.`;
    if (!signal) {
      // Name it after the driving port; typed like a declared port.
      const out = a.dir === "out" || !b.dir || b.dir === "in" ? [instA, portA] : [instB, portB];
      signal = freshSignal(text, out[1]);
      // Typed like the ports when they agree; untyped (taken from the ports) when they differ.
      // An any port (or one without a type) says nothing about the signal's type.
      const norm = (t) => (t ? t.replace(/\s+/g, " ").toLowerCase() : null);
      const typed = (t) => (t && norm(t) !== "any" ? t : null);
      const ta = typed(a.type);
      const tb = typed(b.type);
      const type = ta && tb && norm(ta) !== norm(tb) ? null : ta || tb || null;
      text = addSignal(text, signal, type);
      note = `New signal ${signal}.`;
    }
    if (!same(a.signal || "", signal)) text = setAssoc(text, instA, portA, signal);
    if (!same(b.signal || "", signal)) text = setAssoc(text, instB, portB, signal);
    return { text, signal, note };
  }

  // ------------------------------------------------------------ components and instances

  /** Declare a component with no ports and place one instance of it. */
  function addComponent(text, comp, inst) {
    for (const [n, what] of [[comp, "component"], [inst, "instance"]]) {
      const err = checkName(n, usedNames(text));
      if (err) throw new Error(`${what}: ${err}`);
    }
    const m = mask(text);
    const comps = components(text);
    let at;
    let ind = "    ";
    if (comps.length) {
      const last = comps[comps.length - 1];
      at = last.end;
      ind = indentAt(text, last.start);
    } else {
      const first = /^[ \t]*(signal|begin)\b/im.exec(m);
      if (!first) throw new Error("No 'begin' found.");
      at = first.index - 1;
    }
    text = text.slice(0, at) + `\n${ind}component ${comp} is\n${ind}end component;` + text.slice(at);
    return addInstanceLine(text, inst, comp);
  }

  /** Place one instance of a component (declared or from the library) with an empty port map. */
  function addInstance(text, comp, inst) {
    const err = checkName(inst, usedNames(text));
    if (err) throw new Error(`instance: ${err}`);
    return addInstanceLine(text, inst, comp);
  }

  /** 'INST : COMP port map ( );' after the last instance (or after 'begin'). */
  function addInstanceLine(text, inst, comp) {
    const insts = instances(text);
    if (insts.length) {
      const last = insts[insts.length - 1];
      const semi = mask(text).indexOf(";", last.close) + 1;
      return text.slice(0, semi) + `\n${indentAt(text, last.nameStart)}${inst} : ${comp} port map ( );` + text.slice(semi);
    }
    const b = /^[ \t]*begin\b[^\n]*/im.exec(mask(text));
    if (!b) throw new Error("No 'begin' found.");
    const at2 = b.index + b[0].length;
    return text.slice(0, at2) + `\n    ${inst} : ${comp} port map ( );` + text.slice(at2);
  }

  /** Rename an instance, and its line in the layout block. */
  function renameInstance(text, old, name) {
    if (same(old, name)) return text;
    const err = checkName(name, usedNames(text));
    if (err) throw new Error(err);
    const i = findInst(text, old);
    if (!i) throw new Error(`Instance '${old}' not found.`);
    text = text.slice(0, i.nameStart) + name + text.slice(i.nameEnd);
    const esc = old.replace(/[-]/g, "\\-");
    // Port side lines: 'OLD.port ( side => ... );'
    text = text.replace(new RegExp(`^([ \\t]*)${esc}(\\s*\\.\\s*${NAME_RE}\\s*\\()`, "gim"), (all, ind, rest) => `${ind}${name}${rest}`);
    // Group member lists.
    for (const g of groups(text)) {
      if (g.members.some((m) => same(m, old))) text = setGroupMembers(text, g.name, g.members.map((m) => (same(m, old) ? name : m)));
    }
    return text.replace(new RegExp(`^([ \\t]*)${esc}(\\s*\\()`, "gim"), (all, ind, rest, off) => {
      // Only inside a layout block: a line that is not a port map.
      const tail = text.slice(off, text.indexOf(";", off) + 1);
      return /\bport\s+map\b/i.test(tail) ? all : `${ind}${name}${rest}`;
    });
  }

  /** Rename a declared component and every instance of it. */
  function renameComponent(text, old, name) {
    if (same(old, name)) return text;
    const err = checkName(name, usedNames(text));
    if (err) throw new Error(err);
    const c = findComp(text, old);
    if (!c) throw new Error(`Component '${old}' is not declared in this code.`);
    const edits = [{ start: c.nameStart, end: c.nameEnd }];
    if (c.endName && same(text.slice(c.endName.start, c.endName.end), old)) edits.push(c.endName);
    for (const i of instances(text)) if (same(i.component, old)) edits.push({ start: i.compStart, end: i.compEnd });
    for (const e of edits.sort((p, q) => q.start - p.start)) text = text.slice(0, e.start) + name + text.slice(e.end);
    return text;
  }

  /** Remove an instance (its declaration line) and its layout line. */
  function removeInstance(text, inst) {
    const i = findInst(text, inst);
    if (!i) return text;
    const semi = mask(text).indexOf(";", i.close) + 1;
    const ls = text.lastIndexOf("\n", i.nameStart - 1) + 1;
    const nl = text.indexOf("\n", semi);
    const lineEnd = nl < 0 ? text.length : nl + 1;
    const whole = text.slice(ls, i.nameStart).trim() === "" && text.slice(semi, lineEnd).trim() === "";
    text = whole ? text.slice(0, ls) + text.slice(lineEnd) : text.slice(0, i.nameStart) + text.slice(semi);
    const esc = inst.replace(/[-]/g, "\\-");
    text = removeFromGroup(text, inst);
    text = text.replace(new RegExp(`^[ \\t]*${esc}\\s*\\.\\s*${NAME_RE}\\s*\\([^;]*\\);[^\\n]*\\n?`, "gim"), "");
    return text.replace(new RegExp(`^[ \\t]*${esc}\\s*\\([^;]*\\);[^\\n]*\\n?`, "gim"), (all) => (/\bport\s+map\b/i.test(all) ? all : ""));
  }

  // ---- port sides: 'INST.PORT ( side => top );' in the layout block

  const NAME_RE = NAME_PAT;
  const escName = (n) => n.replace(/[-]/g, "\\-");
  /** The side line of one port; groups: indent, instance, the dot with spaces. */
  const sideLineRe = (inst, port) => new RegExp(`^([ \\t]*)(${escName(inst)})(\\s*\\.\\s*)${escName(port)}\\s*\\([^;]*\\)\\s*;[^\\n]*\\n?`, "gim");

  /** Side set for a port in the layout block (top, bottom, left, right), or null. */
  function getPortSide(text, inst, port) {
    let side = null;
    for (const m of text.matchAll(sideLineRe(inst, port))) {
      const v = /\bside\s*=>\s*(top|bottom|left|right)\b/i.exec(m[0]);
      if (v) side = v[1].toLowerCase(); // the last one applies
    }
    return side;
  }

  /** Put a port on a side (null: back to automatic, which removes the line). */
  function setPortSide(text, inst, port, side) {
    text = text.replace(sideLineRe(inst, port), "");
    if (!side) return text;
    return addLayoutLine(text, `    ${inst}.${port} ( side => ${side} );\n`);
  }

  /** Add a line at the end of the layout block (making the block when there is none). */
  function addLayoutLine(text, line) {
    const m = mask(text);
    const head = /^[ \t]*layout\b[^;\n]*\bis\b[^\n]*\n?/im.exec(m);
    if (head) {
      const end = /^[ \t]*end(\s+layout\b)?[^;\n]*;/im.exec(m.slice(head.index + head[0].length));
      if (end) {
        const at = head.index + head[0].length + end.index;
        return text.slice(0, at) + line + text.slice(at);
      }
    }
    // No layout block yet: add one after 'end diagram;'.
    const ed = /^[ \t]*end(\s+diagram\b[^;\n]*)?\s*;[^\n]*$/im.exec(m);
    const at = ed ? ed.index + ed[0].length : text.length;
    return text.slice(0, at) + `\n\nlayout is\n${line}end layout;` + text.slice(at);
  }

  // ---- groups: 'group NAME is A, B, C;' in the layout block; settings on 'NAME ( ... );' lines

  const groupLineRe = () => new RegExp(`^([ \\t]*)group\\s+(${NAME_RE})\\s+is\\b([^;]*);[^\\n]*\\n?`, "gim");

  /** Groups in the code: name, members and the offsets of the 'group' line. */
  function groups(text) {
    return [...mask(text).matchAll(groupLineRe())].map((g) => ({
      name: g[2],
      members: g[3].split(",").map((s) => s.trim()).filter(Boolean),
      start: g.index,
      end: g.index + g[0].length,
      indent: g[1],
    }));
  }

  const groupOf = (text, inst) => groups(text).find((g) => g.members.some((m) => same(m, inst)));

  /** Remove 'NAME ( ... );' layout lines (not port maps). */
  const dropSettingLines = (text, name) =>
    text.replace(new RegExp(`^[ \\t]*${escName(name)}\\s*\\([^;]*\\);[^\\n]*\\n?`, "gim"), (all) => (/\bport\s+map\b/i.test(all) ? all : ""));

  /** Rewrite a group's member list; a group left empty is removed. */
  function setGroupMembers(text, name, members) {
    const g = groups(text).find((x) => same(x.name, name));
    if (!g) return text;
    if (!members.length) return removeGroup(text, name);
    const nl = text.slice(g.start, g.end).endsWith("\n") ? "\n" : "";
    return text.slice(0, g.start) + `${g.indent}group ${g.name} is ${members.join(", ")};` + nl + text.slice(g.end);
  }

  /** Remove a group: its 'group' line and its settings lines. The members stay. */
  function removeGroup(text, name) {
    const g = groups(text).find((x) => same(x.name, name));
    if (g) text = text.slice(0, g.start) + text.slice(g.end);
    return dropSettingLines(text, name);
  }

  /** Take an instance out of its group, if it has one. */
  function removeFromGroup(text, inst) {
    const g = groupOf(text, inst);
    return g ? setGroupMembers(text, g.name, g.members.filter((m) => !same(m, inst))) : text;
  }

  /** New group of these instances (each leaves the group it was in), after the other group lines. */
  function addGroup(text, name, members) {
    const err = checkName(name, usedNames(text));
    if (err) throw new Error(err);
    if (!members.length) throw new Error("Select the blocks to group first.");
    for (const m of members) text = removeFromGroup(text, m);
    const line = `    group ${name} is ${members.join(", ")};\n`;
    const last = groups(text).pop();
    if (last) {
      const at = last.end;
      return text.slice(0, at) + (text[at - 1] === "\n" ? "" : "\n") + line + text.slice(at);
    }
    return addLayoutLine(text, line);
  }

  /** Rename a group in its 'group' line and its settings lines. */
  function renameGroup(text, old, name) {
    if (same(old, name)) return text;
    const err = checkName(name, usedNames(text));
    if (err) throw new Error(err);
    const g = groups(text).find((x) => same(x.name, old));
    if (!g) throw new Error(`Group '${old}' not found.`);
    text = setGroupMembers(text, old, g.members).replace(new RegExp(`^([ \\t]*group\\s+)${escName(g.name)}(\\s+is\\b)`, "im"), `$1${name}$2`);
    return text.replace(new RegExp(`^([ \\t]*)${escName(old)}(\\s*\\()`, "gim"), (all, ind, rest, off) => {
      const tail = text.slice(off, text.indexOf(";", off) + 1);
      return /\bport\s+map\b/i.test(tail) ? all : `${ind}${name}${rest}`;
    });
  }

  // ---- notes: 'note NAME is "text";' in the layout block; settings on 'NAME ( ... );' lines

  /** Notes in the code: name, text (real line breaks) and the offsets of the 'note' line. */
  function notes(text) {
    const re = new RegExp(`^([ \\t]*)note\\s+(${NAME_RE})\\s+is\\b[^;]*;[^\\n]*\\n?`, "gim");
    return [...mask(text).matchAll(re)].map((m) => {
      const s = /"([^"\n]*)"/.exec(text.slice(m.index, m.index + m[0].length));
      return { name: m[2], text: s ? s[1].replace(/\\n/g, "\n") : "", start: m.index, end: m.index + m[0].length, indent: m[1] };
    });
  }

  /** Note text as a string literal: line breaks as \n, no double quotes (strings cannot hold them). */
  const noteLiteral = (body) => `"${body.replace(/"/g, "'").replace(/\r?\n/g, "\\n")}"`;

  /** New note, after the other note lines (or at the end of the layout block). */
  function addNote(text, name, body) {
    const err = checkName(name, usedNames(text));
    if (err) throw new Error(err);
    const line = `    note ${name} is ${noteLiteral(body)};\n`;
    const last = notes(text).pop();
    if (last) {
      const at = last.end;
      return text.slice(0, at) + (text[at - 1] === "\n" ? "" : "\n") + line + text.slice(at);
    }
    return addLayoutLine(text, line);
  }

  /** Replace a note's text. */
  function setNoteText(text, name, body) {
    const n = notes(text).find((x) => same(x.name, name));
    if (!n) throw new Error(`Note '${name}' not found.`);
    const nl = text.slice(n.start, n.end).endsWith("\n") ? "\n" : "";
    return text.slice(0, n.start) + `${n.indent}note ${n.name} is ${noteLiteral(body)};` + nl + text.slice(n.end);
  }

  /** Remove a note: its 'note' line and its settings lines. */
  function removeNote(text, name) {
    const n = notes(text).find((x) => same(x.name, name));
    if (n) text = text.slice(0, n.start) + text.slice(n.end);
    return dropSettingLines(text, name);
  }

  // ------------------------------------------------------------ signals and the diagram

  const SIGNAL_DECL = () => /\bsignal\s+([^;:]+?)\s*(?::\s*([^;]+?))?\s*;/gi;

  /** Rename a signal: its declaration, every port map that uses it and its layout line. */
  function renameSignal(text, old, name) {
    if (same(old, name)) return text;
    const err = checkName(name, usedNames(text));
    if (err) throw new Error(err);
    const m = mask(text);
    const hits = [];
    const take = (from, to) => hits.push(...idents(m, from, to).filter((n) => n.start < to && same(n.name, old)));
    for (const x of m.matchAll(SIGNAL_DECL())) {
      const s = x.index + x[0].indexOf(x[1]);
      take(s, s + x[1].length);
    }
    // In a port map only the actual (right of '=>') is a signal; a port may have the same name.
    for (const i of instances(text)) for (const a of i.assocs) a.formal ? take(a.actualStart, a.actualEnd) : take(a.start, a.end);
    // Its settings line in the layout block: 'old ( color => ... );'.
    for (const x of m.matchAll(new RegExp(`^([ \\t]*)(${escName(old)})\\s*\\(`, "gim"))) {
      if (/\bport\s+map\b/i.test(m.slice(x.index, m.indexOf(";", x.index) + 1))) continue;
      const s = x.index + x[1].length;
      hits.push({ start: s, end: s + x[2].length });
    }
    if (!hits.length) throw new Error(`Signal '${old}' not found.`);
    const seen = new Set();
    for (const h of hits.sort((a, b) => b.start - a.start)) {
      if (seen.has(h.start)) continue;
      seen.add(h.start);
      text = text.slice(0, h.start) + name + text.slice(h.end);
    }
    return text;
  }

  /** Set a signal's type (null: none, taken from its ports). A signal declared with others on
   *  one line gets a line of its own. */
  function setSignalType(text, name, type) {
    const m = mask(text);
    for (const x of m.matchAll(SIGNAL_DECL())) {
      const s = x.index + x[0].indexOf(x[1]);
      const names = idents(m, s, s + x[1].length).filter((n) => n.start < s + x[1].length);
      const k = names.findIndex((n) => same(n.name, name));
      if (k < 0) continue;
      const decl = type ? `signal ${names[k].name} : ${type};` : `signal ${names[k].name};`;
      const end = x.index + x[0].length;
      if (names.length === 1) return text.slice(0, x.index) + decl + text.slice(end);
      const t = removeItem(text, names, k);
      const at = end - (text.length - t.length);
      return t.slice(0, at) + `\n${indentAt(t, x.index)}${decl}` + t.slice(at);
    }
    throw new Error(`Signal '${name}' is not declared.`);
  }

  const TITLE_RE = () => new RegExp(`^([ \\t]*diagram\\s+)("(?:[^"\\\\\\n]|\\\\.)*"|${NAME_PAT})(?=\\s+is\\b)`, "im");

  /** The diagram's title (the name after 'diagram'), or null. */
  function diagramTitle(text) {
    const x = TITLE_RE().exec(text);
    if (!x) return null;
    return x[2].startsWith('"') ? x[2].slice(1, -1).replace(/\\n/g, "\n") : x[2];
  }

  /** Set the diagram's title (written as a string). */
  function setDiagramTitle(text, title) {
    if (title.includes('"')) throw new Error('A title cannot hold a double quote (").');
    const x = TITLE_RE().exec(text);
    if (!x) throw new Error("No 'diagram … is' line found.");
    const at = x.index + x[1].length;
    return text.slice(0, at) + `"${title.replace(/\s*\n\s*/g, " ")}"` + text.slice(at + x[2].length);
  }

  /** Type text for a port kind: std_logic, std_logic_vector(W-1 downto 0), bus or any. */
  function typeText(kind, width) {
    if (kind === "std_logic_vector") return `std_logic_vector(${Math.max(1, width | 0) - 1} downto 0)`;
    return kind;
  }

  /** Port kind and width from type text. */
  function parseType(type) {
    const v = /^\s*std_logic_vector\s*\(\s*(\d+)\s+(downto|to)\s+(\d+)\s*\)/i.exec(type || "");
    if (v) return { kind: "std_logic_vector", width: Math.abs(+v[1] - +v[3]) + 1 };
    const k = (type || "").trim().toLowerCase();
    // No type written means any.
    return { kind: k === "bus" ? "bus" : k === "" || k === "any" ? "any" : "std_logic", width: 8 };
  }

  const api = {
    mask, components, instances, signals, portInfo, portsOf, checkName, usedNames,
    addPort, removePort, editPort, setAssoc, removeAssoc, addSignal, freshSignal, connect,
    addComponent, renameInstance, renameComponent, removeInstance, typeText, parseType,
    getPortSide, setPortSide, groups, groupOf, addGroup, removeGroup, removeFromGroup, renameGroup,
    notes, addNote, setNoteText, removeNote,
    addInstance, renameSignal, setSignalType, diagramTitle, setDiagramTitle,
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.hdlEdit = api;
})(typeof window !== "undefined" ? window : globalThis);
