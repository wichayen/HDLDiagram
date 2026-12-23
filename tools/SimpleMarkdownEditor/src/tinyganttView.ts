// TinyGantt in this page: the chart, with Day / Week / Month / Year buttons above it. The note's text
// is never changed: the scale chosen with the buttons lasts while the page is open.
import { type Scale, SCALES, fixGanttLabels, ganttSvg, localToday, parseGantt } from "./tinygantt/gantt";
import { make, setHtml } from "./dom";

/** The scale chosen with the buttons, by the block's source. */
const chosen = new Map<string, Scale>();
/** Sources by number (data-tg), for the buttons. */
const sources: string[] = [];

/** The block drawn as HTML (Reading view, Live Preview, diffs, export). */
export function renderTinygantt(source: string): string {
  const box = make("div", "tinygantt");
  let id = sources.indexOf(source);
  if (id < 0) id = sources.push(source) - 1;
  box.setAttribute("data-tg", String(id));
  const g = parseGantt(source);
  if (!g.rows.length) box.appendChild(make("div", "tg-empty", "Nothing to draw: add rows as task,start,end,group"));
  else {
    const { svg, scale } = ganttSvg(g, chosen.get(source) ?? null, g.today ?? localToday());
    const tools = make("div", "tg-tools");
    for (const s of SCALES) {
      const b = make("button", s === scale ? "tg-scale is-active" : "tg-scale", s[0].toUpperCase() + s.slice(1));
      b.setAttribute("data-scale", s);
      tools.appendChild(b);
    }
    box.appendChild(tools);
    const scroll = make("div", "tg-scroll");
    setHtml(scroll, svg);
    box.appendChild(scroll);
  }
  for (const e of g.errors) box.appendChild(make("div", "tg-error", e));
  return box.outerHTML;
}

/** The buttons: draws the block again at the scale clicked (one listener for the page). */
export function tinyganttClicks(): void {
  // Scrolling sideways keeps the task names in view (scroll events do not bubble: caught on the way down).
  document.addEventListener("scroll", (e) => {
    const t = e.target;
    if (t instanceof Element && t.classList.contains("tg-scroll")) fixGanttLabels(t);
  }, true);
  document.addEventListener("mousedown", (e) => {
    const b = (e.target as Element).closest?.(".tg-scale");
    if (b) e.preventDefault(); // Live Preview: the click must not move the cursor into the block
  }, true);
  document.addEventListener("click", (e) => {
    const b = (e.target as Element).closest?.<HTMLElement>(".tg-scale");
    const box = b?.closest<HTMLElement>(".tinygantt");
    if (!b || !box) return;
    e.preventDefault();
    e.stopPropagation();
    const source = sources[Number(box.dataset.tg)];
    if (source === undefined) return;
    chosen.set(source, b.dataset.scale as Scale);
    const fresh = document.createElement("div");
    setHtml(fresh, renderTinygantt(source));
    box.replaceWith(fresh.firstElementChild!);
  }, true);
}
