// TinyCalc: a ```tinycalc block shows its tables and results in place of its code, as the
// Hongdian plugin shows it in Obsidian. The note's text is never changed.
// src/tinycalc/ is a copy of the Hongdian plugin's src/tinycalc (keep the two the same); only
// this file, which draws the results in this page, is the editor's own.
import { type Row, calcBlock } from "./tinycalc/block";
import { make, setHtml } from "./dom";

/** The block's results as HTML (drawn like a diagram: Reading view, Live Preview, diffs, export). */
export function renderTinycalc(source: string): string {
  const box = make("div", "tinycalc");
  const parts = calcBlock(source);
  if (!parts.length) box.appendChild(make("div", "tinycalc-rows tinycalc-empty", "Nothing to calculate"));
  for (const part of parts) {
    if (part.kind === "table") box.appendChild(table(part.markdown, part.errors));
    else box.appendChild(rows(part.rows));
  }
  return box.outerHTML;
}

/** A table as the rest of the note's tables are drawn; a cell with an error says why on hover. */
function table(markdown: string, errors: Map<string, string>): HTMLElement {
  const el = make("div", "tinycalc-table markdown-rendered"); // styled as the note's tables
  setHtml(el, window.mdRender.render(markdown).html);
  el.querySelectorAll("tbody tr").forEach((tr, r) => {
    [...tr.children].forEach((td, c) => {
      const why = errors.get(column(c) + (r + 1));
      if (!why) return;
      td.classList.add("tinycalc-cell-error");
      td.setAttribute("title", why);
    });
  });
  for (const x of el.querySelectorAll("[data-line]")) x.removeAttribute("data-line"); // lines of the table, not the note
  return el;
}

/** A, B ... Z, AA ... for 0, 1 ... */
function column(n: number): string {
  let s = "";
  for (n += 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function rows(list: Row[]): HTMLElement {
  const box = make("div", "tinycalc-rows");
  // A name column only when these lines assign variables; otherwise just the results.
  const named = list.some((r) => r.name);
  box.classList.toggle("tinycalc-named", named);
  for (const r of list) {
    if (r.error !== undefined) {
      box.appendChild(make("div", "tinycalc-error", `Line ${r.line}: ${r.error}`));
      continue;
    }
    if (named) box.appendChild(make("div", "tinycalc-name", r.name ?? ""));
    box.appendChild(make("div", r.numeric ? "tinycalc-value tinycalc-num" : "tinycalc-value", r.value ?? ""));
  }
  return box;
}
