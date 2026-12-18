// Putting HTML in the page. Every HTML string the editor shows goes through DOMPurify here, at
// the point it enters the page, and is inserted as nodes (no innerHTML). Markdown is already
// sanitized by markdown.js; this also covers diagram SVGs and the editor's own icons.
import type { Config } from "dompurify";

const CONFIG: Config & { RETURN_DOM_FRAGMENT: true } = {
  RETURN_DOM_FRAGMENT: true,
  ADD_ATTR: ["target"], // links that open in a new window
  // Mermaid writes its labels as HTML inside the SVG; WaveDrom draws waves as <use> of its own
  // shapes. Markdown text cannot bring either: markdown.js removes them before this.
  ADD_TAGS: ["foreignObject", "use"],
};

/** Replace the content of `el` with this HTML, sanitized. */
export function setHtml(el: Element, html: string): void {
  const fragment = window.DOMPurify.sanitize(html, CONFIG);
  if (fragment) el.replaceChildren(fragment);
  else el.replaceChildren();
}

/** A new element with a class and, optionally, its text. */
export function make<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}
