// TinyGantt: a ```tinygantt block is drawn as a timeline (a Gantt chart), as the rest of the
// tiny* blocks: plain text in, a picture out, the note's text never changed.
// The same file as the Hongdian plugin's src/tinygantt/gantt.ts (keep the two the same); only the
// code that puts the chart in a page is each one's own.
//
//   ```tinygantt
//   title: Plan
//   scale: week
//   task,start,end,group
//   Survey,2026-12-28,2027-01-22,Check first
//   Draft,2027-01-04,2w,In proposal
//   Review,2027-02-01,,Milestones
//   ```
//
// - `key: value` lines before the rows: title, scale (day, week, month, year; else chosen from the
//   span), today (a date; else the computer's date).
// - Rows are CSV: task, start, end, group. A first row naming the columns (task,start,end,group,
//   in any order) is optional. A cell with a comma in it is quoted: "Survey, part 1".
// - Dates are YYYY-MM-DD; the end is the last day (inclusive). An end may be a length instead:
//   10d, 2w. With no end the row is a milestone (a diamond).
// - Rows of one group have one colour, named in the legend.
// - `#` starts a comment line.

export type Scale = "day" | "week" | "month" | "year";
export const SCALES: Scale[] = ["day", "week", "month", "year"];

export interface GanttRow {
  task: string;
  /** Days since 1970-01-01 (UTC). */
  start: number;
  /** The last day, inclusive; equal to start for a milestone. */
  end: number;
  milestone: boolean;
  group: string;
  line: number;
}

export interface Gantt {
  title: string;
  scale: Scale | null;
  today: number | null;
  rows: GanttRow[];
  errors: string[];
}

const DAY_MS = 86400000;

/** "2026-12-28" (or 2026/12/28) as a day number, or null. */
export function parseDate(s: string): number | null {
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s.trim());
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null; // 2027-02-30
  return Math.round(t / DAY_MS);
}

/** One CSV line's cells ("a, b" in quotes is one cell; "" is a quote). */
export function csvCells(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"' && !cur.trim()) {
      quoted = true;
      cur = "";
    } else if (c === ",") {
      out.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  out.push(cur.trim());
  return out;
}

const COLUMNS: Record<string, keyof Pick<GanttRow, "task" | "group"> | "start" | "end"> = {
  task: "task", name: "task", item: "task",
  start: "start", from: "start", begin: "start",
  end: "end", finish: "end", to: "end", until: "end",
  group: "group", section: "group", phase: "group", category: "group",
};

export function parseGantt(source: string): Gantt {
  const g: Gantt = { title: "", scale: null, today: null, rows: [], errors: [] };
  let order: string[] | null = null; // column names, from a header row
  source.split("\n").forEach((raw, i) => {
    const line = raw.trim();
    const n = i + 1;
    if (!line || line.startsWith("#")) return;
    const kv = /^(title|type|scale|today)\s*:\s*(.*)$/i.exec(line);
    if (kv && !g.rows.length && !order) {
      const key = kv[1].toLowerCase();
      const value = kv[2].trim();
      if (key === "title") g.title = value;
      else if (key === "scale") {
        const s = value.toLowerCase().replace(/s$/, "") as Scale;
        if (SCALES.includes(s)) g.scale = s;
        else g.errors.push(`Line ${n}: scale is day, week, month or year`);
      } else if (key === "today") {
        g.today = parseDate(value);
        if (g.today === null) g.errors.push(`Line ${n}: today is a date (YYYY-MM-DD)`);
      }
      return; // type: gantt (as other tools write it) says nothing new
    }
    const cells = csvCells(line);
    if (!order && !g.rows.length && cells.some((c) => c.toLowerCase() in COLUMNS) && !cells.some((c) => parseDate(c) !== null)) {
      order = cells.map((c) => COLUMNS[c.toLowerCase()] ?? "");
      return;
    }
    const cols = order ?? ["task", "start", "end", "group"];
    const get = (k: string) => {
      const at = cols.indexOf(k);
      return at >= 0 ? (cells[at] ?? "") : "";
    };
    const task = get("task");
    const start = parseDate(get("start"));
    if (start === null) {
      g.errors.push(`Line ${n}: "${get("start")}" is not a start date (YYYY-MM-DD)`);
      return;
    }
    const endText = get("end");
    let end = start;
    let milestone = false;
    const length = /^(\d+)\s*([dw])$/i.exec(endText);
    if (!endText) milestone = true;
    else if (length) end = start + Math.max(1, +length[1] * (length[2].toLowerCase() === "w" ? 7 : 1)) - 1;
    else {
      const e = parseDate(endText);
      if (e === null) {
        g.errors.push(`Line ${n}: "${endText}" is not an end date (YYYY-MM-DD) or a length (10d, 2w)`);
        return;
      }
      if (e < start) {
        g.errors.push(`Line ${n}: it ends before it starts`);
        return;
      }
      end = e;
    }
    g.rows.push({ task, start, end, milestone, group: get("group"), line: n });
  });
  return g;
}

/** The scale that shows the whole span at a readable size. */
export function autoScale(days: number): Scale {
  return days <= 45 ? "day" : days <= 210 ? "week" : days <= 1100 ? "month" : "year";
}

const PX: Record<Scale, number> = { day: 30, week: 12, month: 4, year: 1.2 };
const PALETTE = ["#3b82f6", "#e8590c", "#2f9e44", "#7048e8", "#d6336c", "#0c8599", "#f08c00", "#868e96"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const dateOf = (day: number) => new Date(day * DAY_MS);
const short = (day: number) => `${MONTHS[dateOf(day).getUTCMonth()]} ${dateOf(day).getUTCDate()}`;
const iso = (day: number) => dateOf(day).toISOString().slice(0, 10);

/** Rough width of a text in px at 12px (wide for Thai, CJK). */
function textWidth(s: string, size = 12): number {
  let w = 0;
  for (const ch of s) w += /[\u0E00-\u0E7F]/.test(ch) ? (/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/.test(ch) ? 0 : 0.55) : /[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 1 : /[A-Z@#%&mw]/.test(ch) ? 0.68 : 0.55;
  return w * size;
}

/** Cuts a text to about `px` wide, with "…". */
function fit(s: string, px: number): string {
  if (textWidth(s) <= px) return s;
  let out = "";
  for (const ch of s) {
    if (textWidth(out + ch + "…") > px) break;
    out += ch;
  }
  return out + "…";
}

/** The chart as SVG, at a scale (null: the block's own, or one chosen from the span). */
export function ganttSvg(g: Gantt, scale: Scale | null, now: number): { svg: string; scale: Scale } {
  const first = Math.min(...g.rows.map((r) => r.start));
  const last = Math.max(...g.rows.map((r) => r.end));
  const sc = scale ?? g.scale ?? autoScale(last - first + 1);
  const px = PX[sc];
  // A little room on each side; a month scale from the 1st of the month.
  const pad = sc === "day" ? 2 : sc === "week" ? 7 : 0;
  let from = first - pad;
  let to = last + pad + 1; // exclusive
  if (sc === "week") from -= (dateOf(from).getUTCDay() + 6) % 7; // a Monday
  if (sc === "month") {
    const a = dateOf(first);
    from = Math.round(Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), 1) / DAY_MS);
    const b = dateOf(last);
    to = Math.round(Date.UTC(b.getUTCFullYear(), b.getUTCMonth() + 1, 1) / DAY_MS);
  }
  if (sc === "year") {
    from = Math.round(Date.UTC(dateOf(first).getUTCFullYear(), 0, 1) / DAY_MS);
    to = Math.round(Date.UTC(dateOf(last).getUTCFullYear() + 1, 0, 1) / DAY_MS);
  }
  const groups = [...new Set(g.rows.map((r) => r.group))];
  const colour = (group: string) => PALETTE[groups.indexOf(group) % PALETTE.length];

  const labelW = Math.min(280, Math.max(120, Math.ceil(Math.max(...g.rows.map((r) => textWidth(r.task))) + 28)));
  const rowH = 34;
  const titleH = g.title ? 32 : 0;
  const named = groups.filter(Boolean);
  const legendH = named.length ? 30 : 0;
  const headH = 48;
  const top = titleH + legendH;
  const bodyTop = top + headH;
  const width = labelW + (to - from) * px + 1;
  const bodyBottom = bodyTop + g.rows.length * rowH;
  const footH = 20; // room for "Today" under the rows
  const height = bodyBottom + footH;
  const x = (day: number) => labelW + (day - from) * px;
  const out: string[] = [];
  // The title, the legend and the task names: kept in view when the chart scrolls sideways (the
  // page moves this group by the scroll; see fixGanttLabels).
  const fixed: string[] = [];

  if (g.title) fixed.push(`<text class="tg-title" x="10" y="22">${esc(g.title)}</text>`);
  // Legend: a dot and the name of each group.
  let lx = 10;
  for (const name of named) {
    const y = titleH + 16;
    fixed.push(`<circle cx="${lx + 6}" cy="${y - 4}" r="5" fill="${colour(name)}"/>`, `<text class="tg-legend" x="${lx + 16}" y="${y}">${esc(name)}</text>`);
    lx += 16 + textWidth(name) + 22;
  }

  // Header: the larger unit above (months; years on a month scale), the ticks below.
  out.push(`<rect class="tg-head" x="0" y="${top}" width="${width}" height="${headH}"/>`);
  fixed.push(
    `<rect class="tg-labels-bg" x="0" y="${top}" width="${labelW}" height="${bodyBottom - top}"/>`,
    `<rect class="tg-head" x="0" y="${top}" width="${labelW}" height="${headH}"/>`,
    `<text class="tg-col" x="10" y="${top + 30}">Task</text>`,
    `<line class="tg-rule" x1="0" y1="${bodyTop}" x2="${labelW}" y2="${bodyTop}"/>`,
    `<line class="tg-rule" x1="${labelW}" y1="${top}" x2="${labelW}" y2="${bodyBottom}"/>`,
  );
  const upper: { day: number; text: string }[] = [];
  const lower: { day: number; text: string; weekend?: boolean }[] = [];
  for (let d = from; d < to; d++) {
    const t = dateOf(d);
    if (sc === "year") {
      // Years above, quarters below.
      if (t.getUTCDate() === 1 && t.getUTCMonth() % 3 === 0) {
        lower.push({ day: d, text: `Q${t.getUTCMonth() / 3 + 1}` });
        if (t.getUTCMonth() === 0) upper.push({ day: d, text: String(t.getUTCFullYear()) });
      }
    } else if (sc === "month") {
      if (t.getUTCDate() === 1) {
        lower.push({ day: d, text: MONTHS[t.getUTCMonth()] });
        if (t.getUTCMonth() === 0 || d === from) upper.push({ day: d, text: String(t.getUTCFullYear()) });
      }
    } else {
      if (t.getUTCDate() === 1 || d === from) upper.push({ day: d, text: `${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}` }); // the year on each month
      if (sc === "day") lower.push({ day: d, text: String(t.getUTCDate()), weekend: t.getUTCDay() === 0 || t.getUTCDay() === 6 });
      else if (t.getUTCDay() === 1) lower.push({ day: d, text: short(d) });
    }
  }
  // Weekends, shaded (day scale).
  for (const l of lower) if (l.weekend) out.push(`<rect class="tg-weekend" x="${x(l.day)}" y="${bodyTop}" width="${px}" height="${bodyBottom - bodyTop}"/>`);
  upper.forEach((u, i) => {
    if (u.day !== from) out.push(`<line class="tg-grid-major" x1="${x(u.day)}" y1="${top}" x2="${x(u.day)}" y2="${bodyBottom}"/>`);
    // A month with only a few days on the chart has no room for its name: it would run into the next.
    if (((upper[i + 1]?.day ?? to) - u.day) * px < textWidth(u.text) + 10) return;
    out.push(`<text class="tg-upper" x="${x(u.day) + 6}" y="${top + 18}">${esc(u.text)}</text>`);
  });
  for (const l of lower) {
    out.push(`<line class="tg-grid" x1="${x(l.day)}" y1="${top + 26}" x2="${x(l.day)}" y2="${bodyBottom}"/>`);
    const tx = sc === "day" ? x(l.day) + px / 2 : x(l.day) + 4;
    out.push(`<text class="tg-lower${sc === "day" ? " tg-mid" : ""}" x="${tx}" y="${top + 41}">${esc(l.text)}</text>`);
  }
  out.push(`<line class="tg-rule" x1="0" y1="${bodyTop}" x2="${width}" y2="${bodyTop}"/>`, `<line class="tg-rule" x1="${labelW}" y1="${top}" x2="${labelW}" y2="${bodyBottom}"/>`, `<line class="tg-row" x1="0" y1="${bodyBottom}" x2="${width}" y2="${bodyBottom}"/>`);

  // Rows: the task's name, its bar (or a diamond), its dates on hover.
  g.rows.forEach((r, i) => {
    const y = bodyTop + i * rowH;
    if (i) out.push(`<line class="tg-row" x1="0" y1="${y}" x2="${width}" y2="${y}"/>`);
    if (i) fixed.push(`<line class="tg-row" x1="0" y1="${y}" x2="${labelW}" y2="${y}"/>`);
    fixed.push(`<text class="tg-task" x="10" y="${y + rowH / 2 + 4}"><title>${esc(r.task)}</title>${esc(fit(r.task, labelW - 20))}</text>`);
    const days = r.end - r.start + 1;
    const tip = `${r.task}${r.group ? ` (${r.group})` : ""}: ${r.milestone ? iso(r.start) : `${iso(r.start)} – ${iso(r.end)}, ${days} ${days === 1 ? "day" : "days"}`}`;
    const c = colour(r.group);
    if (r.milestone) {
      const cx = x(r.start) + px / 2;
      const cy = y + rowH / 2;
      out.push(`<path class="tg-bar" d="M${cx} ${cy - 8}L${cx + 8} ${cy}L${cx} ${cy + 8}L${cx - 8} ${cy}Z" fill="${c}"><title>${esc(tip)}</title></path>`);
    } else {
      const w = Math.max(4, days * px - 2);
      out.push(`<rect class="tg-bar" x="${x(r.start) + 1}" y="${y + 8}" width="${w}" height="${rowH - 16}" rx="5" fill="${c}"><title>${esc(tip)}</title></rect>`);
    }
  });

  // Today
  if (now >= from && now < to) {
    const tx = x(now) + px / 2;
    out.push(`<line class="tg-today" x1="${tx}" y1="${bodyTop}" x2="${tx}" y2="${bodyBottom + 4}"/>`, `<text class="tg-today-label tg-mid" x="${tx}" y="${bodyBottom + 15}">Today</text>`);
  }

  out.push(`<g class="tg-fixed">${fixed.join("")}</g>`);
  return {
    svg: `<svg class="tg-svg" xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${out.join("")}</svg>`,
    scale: sc,
  };
}

/** Today, as a day number (the computer's date, in its own time zone). */
export function localToday(): number {
  const t = new Date();
  return Math.round(Date.UTC(t.getFullYear(), t.getMonth(), t.getDate()) / DAY_MS);
}

/** Keeps the title, the legend and the task names in view while `scroll` (the box the chart
 *  scrolls in) scrolls sideways. */
export function fixGanttLabels(scroll: Element): void {
  const g = scroll.querySelector(".tg-fixed");
  if (g) g.setAttribute("transform", `translate(${scroll.scrollLeft} 0)`);
}
