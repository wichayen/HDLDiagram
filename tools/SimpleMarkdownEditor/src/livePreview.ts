// Live Preview, as in Obsidian: the note is edited in place and shown formatted.
//   - Markup (#, **, `, [](url), >, -) is hidden except where the cursor is.
//   - Headings, quotes and code blocks get their own line styles.
//   - Rendered in place when the cursor is elsewhere: mermaid / wavedrom / hdldiagram blocks,
//     tables, callouts, front matter (as properties), images, task boxes, bullets, rules.
// Click a rendered block to edit its source.
import { EditorState, Extension, Range, StateEffect, StateField } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from "@codemirror/view";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { SyntaxNodeRef } from "@lezer/common";
import type { HdlReply } from "./globals";

export interface Host {
  isDark(): boolean;
  renderHdl(source: string): Promise<HdlReply>;
  /** Open the HDLDiagram editor on the hdldiagram block whose fence is on `line` (0-based). */
  editHdl(line: number, source: string): void;
}

let host: Host;
export const setHost = (h: Host) => (host = h);

/** Dispatch this to redraw the rendered blocks (after a theme change). */
export const refreshWidgets = StateEffect.define<null>();

const DIAGRAMS = new Set(["mermaid", "wavedrom", "hdldiagram"]);
const IMAGE = /\.(png|jpe?g|gif|svg|webp|bmp)$/i;

/** Does the selection touch [from, to]? */
function touches(state: EditorState, from: number, to: number): boolean {
  return state.selection.ranges.some((r) => r.from <= to && r.to >= from);
}

/** Does the selection touch any line of [from, to]? */
function touchesLines(state: EditorState, from: number, to: number): boolean {
  return touches(state, state.doc.lineAt(from).from, state.doc.lineAt(to).to);
}

/** Leading '---' front matter: its range and text, or null. */
function frontMatter(state: EditorState): { from: number; to: number; text: string } | null {
  if (state.doc.lines < 2 || state.doc.line(1).text.trim() !== "---") return null;
  for (let n = 2; n <= Math.min(state.doc.lines, 200); n++) {
    const l = state.doc.line(n);
    if (/^(---|\.\.\.)\s*$/.test(l.text)) return { from: 0, to: l.to, text: state.doc.sliceString(0, l.to) };
  }
  return null;
}

// ------------------------------------------------------------------ widgets

/** The Edit button of an hdldiagram block (shown on hover; always when the block has errors). */
export function editButton(failed: boolean, onClick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `diagram-edit-btn${failed ? " always" : ""}`;
  b.textContent = "Edit";
  b.title = "Edit this diagram in the HDLDiagram editor";
  // Keep the press away from the block (which would open its source) and from CodeMirror.
  for (const type of ["mousedown", "pointerdown"]) b.addEventListener(type, (e) => (e.stopPropagation(), e.preventDefault()));
  b.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick();
  });
  return b;
}

/** Click on a rendered block: put the cursor in its source. */
function editOnClick(dom: HTMLElement, view: EditorView) {
  dom.addEventListener("mousedown", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest("a, input, button, .callout.foldable > .callout-title")) return;
    e.preventDefault();
    const pos = view.posAtDOM(dom);
    view.dispatch({ selection: { anchor: pos } });
    view.focus();
  });
}

const heights = new Map<string, number>(); // last height of each rendered source, for steady scrolling

class DiagramWidget extends WidgetType {
  constructor(readonly kind: string, readonly src: string, readonly dark: boolean) {
    super();
  }
  eq(o: DiagramWidget) {
    return o.kind === this.kind && o.src === this.src && o.dark === this.dark;
  }
  get estimatedHeight() {
    return heights.get(this.kind + this.src) ?? 120;
  }
  toDOM(view: EditorView) {
    const dom = document.createElement("div");
    dom.className = `cm-lp-block diagram ${this.kind}`;
    const show = (r: { html?: string; error?: string }) => {
      dom.classList.remove("pending");
      dom.innerHTML = r.error ? `<div class="diagram-error">${r.error}</div>` : r.html ?? "";
      if (this.kind === "hdldiagram") {
        dom.appendChild(editButton(!!r.error, () => host.editHdl(view.state.doc.lineAt(view.posAtDOM(dom)).number - 1, this.src)));
      }
      requestAnimationFrame(() => {
        if (dom.isConnected) heights.set(this.kind + this.src, dom.offsetHeight);
        view.requestMeasure();
      });
    };
    const ready = window.mdRender.peekDiagram(this.kind, this.src, this.dark);
    if (ready) show(ready);
    else {
      dom.classList.add("pending");
      dom.textContent = `Rendering ${this.kind}…`;
      void window.mdRender.diagram(this.kind, this.src, { dark: this.dark, renderHdl: (s) => host.renderHdl(s) }).then(show);
    }
    editOnClick(dom, view);
    return dom;
  }
  ignoreEvent() {
    return true;
  }
}

/** Markdown rendered as HTML (tables, callouts, properties). */
class HtmlWidget extends WidgetType {
  constructor(readonly src: string, readonly html: () => string, readonly cls: string) {
    super();
  }
  eq(o: HtmlWidget) {
    return o.src === this.src && o.cls === this.cls;
  }
  get estimatedHeight() {
    return heights.get(this.cls + this.src) ?? -1;
  }
  toDOM(view: EditorView) {
    const dom = document.createElement("div");
    dom.className = `cm-lp-block markdown-rendered ${this.cls}`;
    dom.innerHTML = this.html();
    window.mdRender.callouts(dom);
    editOnClick(dom, view);
    requestAnimationFrame(() => dom.isConnected && heights.set(this.cls + this.src, dom.offsetHeight));
    return dom;
  }
  ignoreEvent() {
    return true;
  }
}

const renderMd = (src: string) => () => window.mdRender.render(src).html;

function propertiesHtml(text: string) {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const rows = text
    .split("\n")
    .slice(1, -1)
    .map((l) => /^([\w -]+):\s*(.*)$/.exec(l))
    .filter((m): m is RegExpExecArray => !!m)
    .map(([, k, v]) => `<div><span class="k">${esc(k.trim())}</span><span>${esc(v.replace(/^["']|["']$/g, ""))}</span></div>`);
  return () => `<div class="properties"><div class="properties-head">Properties</div>${rows.join("")}</div>`;
}

class ImageWidget extends WidgetType {
  constructor(readonly src: string, readonly alt: string, readonly width: string) {
    super();
  }
  eq(o: ImageWidget) {
    return o.src === this.src && o.width === this.width;
  }
  toDOM(view: EditorView) {
    const img = document.createElement("img");
    img.className = "cm-lp-image";
    img.src = window.mdRender.docUrl(this.src);
    img.alt = this.alt;
    if (this.width) img.width = +this.width;
    img.onload = () => view.requestMeasure();
    editOnClick(img, view);
    return img;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  eq(o: CheckboxWidget) {
    return o.checked === this.checked;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "task-list-item-checkbox";
    box.checked = this.checked;
    box.addEventListener("mousedown", (e) => {
      e.preventDefault();
      // The widget stands for '[ ]' / '[x]': flip the character between the brackets.
      const pos = view.posAtDOM(box) + 1;
      view.dispatch({ changes: { from: pos, to: pos + 1, insert: this.checked ? " " : "x" } });
    });
    return box;
  }
  ignoreEvent() {
    return false;
  }
}

class BulletWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-lp-bullet";
    s.textContent = "•";
    return s;
  }
}

class RuleWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-lp-hr";
    return s;
  }
}

const hide = Decoration.replace({});
const faint = Decoration.mark({ class: "cm-formatting" });

// ------------------------------------------------------------------ block widgets (state field)

function codeInfo(state: EditorState, node: SyntaxNodeRef): string {
  const info = node.node.getChild("CodeInfo");
  return info ? state.doc.sliceString(info.from, info.to).trim().split(/\s+/)[0].toLowerCase() : "";
}

function codeText(state: EditorState, node: SyntaxNodeRef): string {
  const first = state.doc.lineAt(node.from);
  const last = state.doc.lineAt(node.to);
  if (last.number <= first.number + 1) return "";
  return state.doc.sliceString(state.doc.line(first.number + 1).from, state.doc.line(last.number - 1).to) + "\n";
}

function buildBlocks(state: EditorState): DecorationSet {
  const tree = ensureSyntaxTree(state, state.doc.length, 200) ?? syntaxTree(state);
  const out: Range<Decoration>[] = [];
  const dark = host.isDark();
  const fm = frontMatter(state);
  if (fm && !touches(state, fm.from, fm.to)) {
    out.push(Decoration.replace({ widget: new HtmlWidget(fm.text, propertiesHtml(fm.text), "cm-lp-properties"), block: true }).range(fm.from, fm.to));
  }
  tree.iterate({
    enter: (n) => {
      if (fm && n.from <= fm.to) return n.name === "Document";
      const from = state.doc.lineAt(n.from).from;
      const to = state.doc.lineAt(n.to).to;
      if (n.name === "FencedCode") {
        const kind = codeInfo(state, n);
        // Only a closed fence is drawn, so typing a new block does not swallow the rest of the note.
        const closed = /^\s*(`{3,}|~{3,})\s*$/.test(state.doc.lineAt(n.to).text) && state.doc.lineAt(n.to).number > state.doc.lineAt(n.from).number;
        if (DIAGRAMS.has(kind) && closed && !touches(state, from, to)) {
          out.push(Decoration.replace({ widget: new DiagramWidget(kind, codeText(state, n), dark), block: true }).range(from, to));
        }
        return false;
      }
      if (n.name === "Table") {
        if (!touches(state, from, to)) {
          const src = state.doc.sliceString(from, to);
          out.push(Decoration.replace({ widget: new HtmlWidget(src, renderMd(src), "cm-lp-table"), block: true }).range(from, to));
        }
        return false;
      }
      if (n.name === "Blockquote") {
        if (/^\s*>\s*\[![\w-]+\]/.test(state.doc.lineAt(n.from).text) && !touches(state, from, to)) {
          const src = state.doc.sliceString(from, to);
          out.push(Decoration.replace({ widget: new HtmlWidget(src, renderMd(src), "cm-lp-callout"), block: true }).range(from, to));
        }
        return false;
      }
      return undefined;
    },
  });
  return Decoration.set(out, true);
}

const blockField = StateField.define<DecorationSet>({
  create: buildBlocks,
  update(deco, tr) {
    if (tr.docChanged || tr.selection || tr.effects.some((e) => e.is(refreshWidgets)) || syntaxTree(tr.state) !== syntaxTree(tr.startState)) {
      return buildBlocks(tr.state);
    }
    return deco.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

// ------------------------------------------------------------------ inline decorations (view plugin)

function buildInline(view: EditorView): DecorationSet {
  const state = view.state;
  const out: Range<Decoration>[] = [];
  const code: [number, number][] = []; // code spans and blocks: no Obsidian extras inside
  const fm = frontMatter(state);
  const lineClass = (pos: number, cls: string) => out.push(Decoration.line({ class: cls }).range(state.doc.lineAt(pos).from));

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (n) => {
        if (fm && n.from <= fm.to) {
          if (n.name === "Document") return undefined;
          return false;
        }
        const name = n.name;
        const h = /^ATXHeading(\d)$/.exec(name);
        if (h) {
          lineClass(n.from, `HyperMD-header HyperMD-header-${h[1]}`);
          const mark = n.node.getChild("HeaderMark");
          if (mark) {
            const end = Math.min(mark.to + 1, n.to);
            out.push((touchesLines(state, n.from, n.to) ? faint : hide).range(mark.from, end));
          }
          return undefined;
        }
        switch (name) {
          case "SetextHeading1":
          case "SetextHeading2":
            for (let p = n.from; p <= n.to; ) {
              const l = state.doc.lineAt(p);
              lineClass(l.from, `HyperMD-header HyperMD-header-${name.slice(-1)}`);
              p = l.to + 1;
            }
            return undefined;
          case "EmphasisMark":
          case "StrikethroughMark": {
            const parent = n.node.parent!;
            out.push((touches(state, parent.from, parent.to) ? faint : hide).range(n.from, n.to));
            return undefined;
          }
          case "InlineCode": {
            code.push([n.from, n.to]);
            const active = touches(state, n.from, n.to);
            for (const m of n.node.getChildren("CodeMark")) out.push((active ? faint : hide).range(m.from, m.to));
            return false;
          }
          case "FencedCode":
          case "CodeBlock": {
            code.push([n.from, n.to]);
            const first = state.doc.lineAt(n.from).number;
            const last = state.doc.lineAt(n.to).number;
            for (let i = first; i <= last; i++) {
              const edge = name === "FencedCode" && (i === first || i === last);
              const cls = `HyperMD-codeblock${i === first ? " HyperMD-codeblock-begin" : ""}${i === last ? " HyperMD-codeblock-end" : ""}${edge ? " cm-fence" : ""}`;
              out.push(Decoration.line({ class: cls }).range(state.doc.line(i).from));
            }
            return false;
          }
          case "Link":
          case "Image": {
            const active = touches(state, n.from, n.to);
            const marks = n.node.getChildren("LinkMark");
            const url = n.node.getChild("URL");
            if (name === "Image" && !active && url) {
              const alt = marks.length >= 2 ? state.doc.sliceString(marks[0].to, marks[1].from) : "";
              const [, width = ""] = /\|(\d+)$/.exec(alt) ?? [];
              out.push(Decoration.replace({ widget: new ImageWidget(state.doc.sliceString(url.from, url.to), alt, width) }).range(n.from, n.to));
              return false;
            }
            if (marks.length >= 2) {
              out.push(Decoration.mark({ class: "cm-lp-link" }).range(marks[0].to, marks[1].from));
              if (!active) {
                out.push(hide.range(marks[0].from, marks[0].to));
                out.push(hide.range(marks[1].from, n.to));
              } else for (const m of marks) out.push(faint.range(m.from, m.to));
            }
            return undefined;
          }
          case "Blockquote": {
            for (let p = n.from; p <= n.to; ) {
              const l = state.doc.lineAt(p);
              lineClass(l.from, "HyperMD-quote");
              p = l.to + 1;
            }
            return undefined;
          }
          case "QuoteMark": {
            const l = state.doc.lineAt(n.from);
            const end = state.doc.sliceString(n.to, n.to + 1) === " " ? n.to + 1 : n.to;
            out.push((touches(state, l.from, l.to) ? faint : hide).range(n.from, end));
            return undefined;
          }
          case "ListMark": {
            const item = n.node.parent;
            const bullet = item?.parent?.name === "BulletList";
            const task = item?.getChild("Task");
            const end = n.to + (state.doc.sliceString(n.to, n.to + 1) === " " ? 1 : 0);
            if (bullet && !task && !touches(state, n.from, end)) out.push(Decoration.replace({ widget: new BulletWidget() }).range(n.from, n.to));
            else if (bullet && task && !touches(state, n.from, task.from + 3)) out.push(hide.range(n.from, end));
            else out.push(Decoration.mark({ class: "cm-formatting-list" }).range(n.from, n.to));
            return undefined;
          }
          case "TaskMarker": {
            const checked = /x/i.test(state.doc.sliceString(n.from, n.to));
            if (checked) lineClass(n.from, "task-done");
            const item = n.node.parent!.parent!;
            const mark = item.getChild("ListMark");
            if (!touches(state, mark ? mark.from : n.from, n.to)) out.push(Decoration.replace({ widget: new CheckboxWidget(checked) }).range(n.from, n.to));
            return undefined;
          }
          case "HorizontalRule": {
            const l = state.doc.lineAt(n.from);
            if (!touches(state, l.from, l.to)) out.push(Decoration.replace({ widget: new RuleWidget() }).range(n.from, n.to));
            else out.push(faint.range(n.from, n.to));
            return undefined;
          }
          case "URL":
            // A bare autolink: style it, keep it.
            if (n.node.parent?.name !== "Link" && n.node.parent?.name !== "Image") out.push(Decoration.mark({ class: "cm-lp-link" }).range(n.from, n.to));
            return undefined;
        }
        return undefined;
      },
    });

    // Obsidian extras the Markdown parser does not know: ==mark==, [[links]], ![[images]], #tags, %%comments%%
    const inCode = (a: number, b: number) => code.some(([c, d]) => a < d && b > c);
    for (let p = from; p <= to; ) {
      const line = state.doc.lineAt(p);
      p = line.to + 1;
      if (fm && line.from <= fm.to) continue;
      const t = line.text;
      const at = line.from;
      const rules: [RegExp, (m: RegExpExecArray, a: number, b: number) => void][] = [
        [
          /%%.*?%%/g,
          (m, a, b) => out.push(Decoration.mark({ class: "cm-comment" }).range(a, b)),
        ],
        [
          /==(?=\S)(.+?\S)==/g,
          (m, a, b) => {
            const active = touches(state, a, b);
            out.push((active ? faint : hide).range(a, a + 2), Decoration.mark({ class: "cm-highlight" }).range(a + 2, b - 2), (active ? faint : hide).range(b - 2, b));
          },
        ],
        [
          /(!?)\[\[([^\]\n|]*)(?:\|([^\]\n]*))?\]\]/g,
          (m, a, b) => {
            const active = touches(state, a, b);
            const [, bang, target, alias] = m;
            if (bang && IMAGE.test(target) && !active) {
              out.push(Decoration.replace({ widget: new ImageWidget(target.trim(), target, alias !== undefined && /^\d+$/.test(alias) ? alias : "") }).range(a, b));
              return;
            }
            const textFrom = alias !== undefined ? b - 2 - alias.length : a + 2 + bang.length;
            const textTo = b - 2;
            out.push(Decoration.mark({ class: "cm-lp-link cm-internal-link" }).range(textFrom, textTo));
            out.push((active ? faint : hide).range(a, textFrom), (active ? faint : hide).range(textTo, b));
          },
        ],
        [
          /(^|\s)(#[\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu,
          (m, a, b) => out.push(Decoration.mark({ class: "cm-tag" }).range(a + m[1].length, b)),
        ],
      ];
      for (const [re, add] of rules) {
        re.lastIndex = 0;
        for (let m = re.exec(t); m; m = re.exec(t)) {
          const a = at + m.index;
          const b = a + m[0].length;
          if (b > a && !inCode(a, b)) add(m, a, b);
        }
      }
    }
  }
  return Decoration.set(out, true);
}

const inlinePlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildInline(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged || syntaxTree(u.state) !== syntaxTree(u.startState)) {
        this.decorations = buildInline(u.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

/** The Live Preview extension (leave it out for source mode). */
export function livePreview(): Extension {
  return [blockField, inlinePlugin, EditorView.contentAttributes.of({ class: "is-live-preview" })];
}
