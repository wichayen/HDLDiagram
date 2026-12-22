// Fonts and spacing (Settings…): the note text's font and size, line and paragraph spacing, the
// code font and size, and the heading sizes. Kept in localStorage; applied as CSS variables on
// <body>, so the editor, the reading view, the diff and every export (HTML, print, .docx) use them.
import { make } from "./dom";

export interface Typography {
  /** Font family names, comma separated; "" = the default. */
  textFont: string;
  codeFont: string;
  /** px; 0 = the default. */
  textSize: number;
  codeSize: number;
  /** Line height (× the font size) and the gap after a paragraph (em); 0 = the default. */
  lineHeight: number;
  paraSpacing: number;
  /** H1 to H6 sizes (× the text size); 0 = the default. */
  headings: number[];
}

/** The look when nothing is set (as app.css). */
export const DEFAULTS = {
  textFont: "Inter, Segoe UI",
  codeFont: "JetBrains Mono, Cascadia Mono, Consolas",
  textSize: 16,
  codeSize: 14,
  lineHeight: 1.5,
  paraSpacing: 1,
  headings: [1.802, 1.602, 1.424, 1.266, 1.125, 1.125],
};

const KEY = "md-typography";
const EMPTY: Typography = { textFont: "", codeFont: "", textSize: 0, codeSize: 0, lineHeight: 0, paraSpacing: 0, headings: [0, 0, 0, 0, 0, 0] };

export function loadTypography(): Typography {
  try {
    const t = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Typography>;
    const num = (v: unknown) => (typeof v === "number" && isFinite(v) && v > 0 ? v : 0);
    return {
      textFont: typeof t.textFont === "string" ? t.textFont : "",
      codeFont: typeof t.codeFont === "string" ? t.codeFont : "",
      textSize: num(t.textSize),
      codeSize: num(t.codeSize),
      lineHeight: num(t.lineHeight),
      paraSpacing: num(t.paraSpacing),
      headings: EMPTY.headings.map((_, i) => num(t.headings?.[i])),
    };
  } catch {
    return { ...EMPTY, headings: [...EMPTY.headings] };
  }
}

function saveTypography(t: Typography) {
  localStorage.setItem(KEY, JSON.stringify(t));
}

/** A font list as CSS: each name quoted, then the default list (for letters these fonts lack,
 *  such as Thai or Japanese). */
export function fontStack(names: string, fallback: string): string {
  const list = names
    .split(",")
    .map((n) => n.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean)
    .map((n) => (/^(serif|sans-serif|monospace|system-ui|ui-monospace)$/.test(n) ? n : `"${n.replace(/"/g, "")}"`));
  return [...list, fallback].join(", ");
}

/** The CSS variables for these settings (only those set). */
export function typographyVars(t: Typography): [string, string][] {
  const v: [string, string][] = [];
  if (t.textFont.trim()) v.push(["--user-text-font", fontStack(t.textFont, "var(--font-sans)")]);
  if (t.codeFont.trim()) v.push(["--user-code-font", fontStack(t.codeFont, '"Cascadia Mono", Consolas, "BIZ UDGothic", "MS Gothic", "Leelawadee UI", monospace')]);
  if (t.textSize) v.push(["--font-text-size", `${t.textSize}px`]);
  if (t.codeSize) v.push(["--code-size", `${t.codeSize}px`]);
  if (t.lineHeight) v.push(["--line-height", String(t.lineHeight)]);
  if (t.paraSpacing) v.push(["--p-spacing", `${t.paraSpacing}em`]);
  t.headings.forEach((h, i) => h && v.push([`--h${i + 1}-size`, `${h}em`]));
  return v;
}

const ALL_VARS = ["--user-text-font", "--user-code-font", "--font-text-size", "--code-size", "--line-height", "--p-spacing", ...[1, 2, 3, 4, 5, 6].map((i) => `--h${i}-size`)];

export function applyTypography(t: Typography, el: HTMLElement = document.body) {
  for (const n of ALL_VARS) el.style.removeProperty(n);
  for (const [n, val] of typographyVars(t)) el.style.setProperty(n, val);
}

/** The same as a style attribute (the exported HTML's <body>). */
export function typographyStyle(t: Typography): string {
  return typographyVars(t)
    .map(([n, val]) => `${n}: ${val}`)
    .join("; ");
}

// ------------------------------------------------------------------ fonts on this PC

const CANDIDATES = [
  "Segoe UI", "Arial", "Calibri", "Cambria", "Candara", "Georgia", "Times New Roman", "Tahoma", "Verdana", "Trebuchet MS",
  "Aptos", "Inter", "Noto Sans", "Noto Serif", "Roboto", "Open Sans",
  "Leelawadee UI", "Leelawadee", "Noto Sans Thai", "Sarabun", "TH Sarabun New", "TH SarabunPSK", "Angsana New", "Cordia New", "Browallia New",
  "Yu Gothic UI", "Yu Gothic", "Meiryo", "Meiryo UI", "MS Gothic", "BIZ UDGothic", "Noto Sans JP",
  "Cascadia Mono", "Cascadia Code", "Consolas", "JetBrains Mono", "Courier New", "Lucida Console",
];

let installed: string[] | null = null;
/** Fonts from the list above that this PC has (text drawn in them differs from the fallback). */
function installedFonts(): string[] {
  if (installed) return installed;
  const c = document.createElement("canvas").getContext("2d");
  if (!c) return (installed = CANDIDATES);
  const sample = "mmmmmmmmmlli ABC กขค あいう 0123";
  const width = (font: string) => {
    c.font = `40px ${font}`;
    return c.measureText(sample).width;
  };
  const base = ["monospace", "sans-serif", "serif"].map(width);
  installed = CANDIDATES.filter((f) => ["monospace", "sans-serif", "serif"].some((g, i) => width(`"${f}", ${g}`) !== base[i]));
  return installed;
}

// ------------------------------------------------------------------ the dialog

let open: HTMLElement | null = null;

/** Settings…: changes show at once; Reset puts the defaults back. */
export function openTypographyDialog(onChange?: () => void) {
  if (open) return;
  let t = loadTypography();
  const back = make("div", "modal-container");
  const box = make("div", "modal settings-modal");
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", "Settings");
  back.appendChild(box);

  const list = make("datalist");
  list.id = "settings-fonts";
  for (const f of installedFonts()) {
    const o = document.createElement("option");
    o.value = f;
    list.appendChild(o);
  }

  const change = () => {
    saveTypography(t);
    applyTypography(t);
    onChange?.();
  };
  const grid = make("div", "settings-grid");
  const section = (name: string, note?: string) => {
    grid.appendChild(make("div", "settings-section", name));
    if (note) grid.appendChild(make("div", "settings-note", note));
  };
  const row = (label: string, input: HTMLInputElement, unit = "") => {
    const l = make("label", "settings-label", label);
    const id = `set-${label.toLowerCase().replace(/\W+/g, "-")}`;
    input.id = id;
    l.htmlFor = id;
    const cell = make("div", "settings-input");
    cell.append(input, make("span", "settings-unit", unit));
    grid.append(l, cell);
  };
  const fontInput = (get: () => string, set: (v: string) => void, dflt: string) => {
    const i = make("input");
    i.type = "text";
    i.setAttribute("list", list.id);
    i.placeholder = `Default (${dflt})`;
    i.value = get();
    i.spellcheck = false;
    i.addEventListener("input", () => {
      set(i.value);
      change();
    });
    return i;
  };
  const numInput = (get: () => number, set: (v: number) => void, dflt: number, min: number, max: number, step: number) => {
    const i = make("input");
    i.type = "number";
    i.min = String(min);
    i.max = String(max);
    i.step = String(step);
    i.placeholder = String(dflt);
    i.value = get() ? String(get()) : "";
    i.addEventListener("input", () => {
      const v = Number(i.value);
      set(i.value === "" || !isFinite(v) ? 0 : Math.min(max, Math.max(min, v)));
      change();
    });
    return i;
  };

  section("Text", document.body.classList.contains("mono-text") ? "The Monospace font button is on: the text uses the code font below. Turn it off to use this font." : undefined);
  row("Font", fontInput(() => t.textFont, (v) => (t.textFont = v), DEFAULTS.textFont));
  row("Size", numInput(() => t.textSize, (v) => (t.textSize = v), DEFAULTS.textSize, 8, 40, 1), "px");
  row("Line spacing", numInput(() => t.lineHeight, (v) => (t.lineHeight = v), DEFAULTS.lineHeight, 1, 3, 0.05), "× font size");
  row("Paragraph spacing", numInput(() => t.paraSpacing, (v) => (t.paraSpacing = v), DEFAULTS.paraSpacing, 0, 4, 0.1), "em, reading view");
  section("Code", "Code blocks and `inline code`; also the note text while the Monospace font button is on.");
  row("Code font", fontInput(() => t.codeFont, (v) => (t.codeFont = v), DEFAULTS.codeFont));
  row("Code size", numInput(() => t.codeSize, (v) => (t.codeSize = v), DEFAULTS.codeSize, 8, 40, 1), "px");
  section("Headings", "Sizes as a multiple of the text size.");
  for (let h = 0; h < 6; h++) row(`Heading ${h + 1}`, numInput(() => t.headings[h], (v) => (t.headings[h] = v), DEFAULTS.headings[h], 0.5, 4, 0.05), "× text");

  const head = make("div", "settings-head");
  head.append(make("div", "settings-title", "Settings"), make("div", "settings-sub", "Fonts and spacing, for the editor, the reading view and exports. Empty: the default."));
  const foot = make("div", "settings-foot");
  const reset = make("button", "mod-muted", "Reset to defaults");
  const done = make("button", "mod-cta", "Done");
  foot.append(reset, done);
  box.append(head, grid, list, foot);

  const close = () => {
    back.remove();
    document.removeEventListener("keydown", onKey, true);
    open = null;
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };
  reset.addEventListener("click", () => {
    t = { ...EMPTY, headings: [...EMPTY.headings] };
    change();
    for (const i of grid.querySelectorAll("input")) i.value = "";
  });
  done.addEventListener("click", close);
  back.addEventListener("mousedown", (e) => e.target === back && close());
  document.addEventListener("keydown", onKey, true);
  document.body.appendChild(back);
  open = back;
  grid.querySelector("input")?.focus();
}
