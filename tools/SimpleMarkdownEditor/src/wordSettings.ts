// Word export settings…: how Export as Word (.docx) sets the text. Either a Word template (a .docx
// whose styles and page the document takes) or these fonts and sizes. Only for .docx: the screen,
// Export as HTML and print keep the reading view's look. Kept in localStorage.
import { make } from "./dom";
import { type WordTemplate, loadTemplate, readTemplate, saveTemplate } from "./wordTemplate";

export interface WordSettings {
  /** Font names ("" = the default); Word takes the first one. */
  textFont: string;
  codeFont: string;
  /** Points; 0 = the default. */
  textSize: number;
  codeSize: number;
  /** Line spacing (× single); 0 = the default. */
  lineSpacing: number;
  /** Space after a paragraph, points; -1 = the default (0 is a real value here). */
  paraAfter: number;
  /** H1 to H6 sizes, points; 0 = the default. */
  headings: number[];
}

/** The look when nothing is set: Word's own defaults, roughly. */
export const WORD_DEFAULTS = {
  textFont: "Segoe UI",
  codeFont: "Consolas",
  textSize: 11,
  codeSize: 10,
  lineSpacing: 1.15,
  paraAfter: 8,
  headings: [20, 16, 14, 12, 11, 11],
};

const KEY = "md-word-settings";
const empty = (): WordSettings => ({ textFont: "", codeFont: "", textSize: 0, codeSize: 0, lineSpacing: 0, paraAfter: -1, headings: [0, 0, 0, 0, 0, 0] });

export function loadWordSettings(): WordSettings {
  try {
    const t = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<WordSettings>;
    const num = (v: unknown) => (typeof v === "number" && isFinite(v) && v > 0 ? v : 0);
    return {
      textFont: typeof t.textFont === "string" ? t.textFont : "",
      codeFont: typeof t.codeFont === "string" ? t.codeFont : "",
      textSize: num(t.textSize),
      codeSize: num(t.codeSize),
      lineSpacing: num(t.lineSpacing),
      paraAfter: typeof t.paraAfter === "number" && isFinite(t.paraAfter) && t.paraAfter >= 0 ? t.paraAfter : -1,
      headings: empty().headings.map((_, i) => num(t.headings?.[i])),
    };
  } catch {
    return empty();
  }
}

/** The settings with the defaults filled in. */
export function resolvedWordSettings(s: WordSettings = loadWordSettings()) {
  return {
    textFont: s.textFont.trim() || WORD_DEFAULTS.textFont,
    customFont: !!s.textFont.trim(),
    codeFont: s.codeFont.trim() || WORD_DEFAULTS.codeFont,
    textSize: s.textSize || WORD_DEFAULTS.textSize,
    codeSize: s.codeSize || WORD_DEFAULTS.codeSize,
    lineSpacing: s.lineSpacing || WORD_DEFAULTS.lineSpacing,
    paraAfter: s.paraAfter >= 0 ? s.paraAfter : WORD_DEFAULTS.paraAfter,
    headings: s.headings.map((h, i) => h || WORD_DEFAULTS.headings[i]),
  };
}

// ------------------------------------------------------------------ fonts on this PC

const CANDIDATES = [
  "Segoe UI", "Arial", "Calibri", "Cambria", "Candara", "Century", "Georgia", "Times New Roman", "Tahoma", "Verdana", "Trebuchet MS",
  "Aptos", "Inter", "Noto Sans", "Noto Serif", "Roboto", "Open Sans",
  "Leelawadee UI", "Leelawadee", "Noto Sans Thai", "Sarabun", "TH Sarabun New", "TH SarabunPSK", "Angsana New", "Cordia New", "Browallia New",
  "Yu Gothic UI", "Yu Gothic", "Yu Mincho", "Meiryo", "Meiryo UI", "MS Gothic", "MS Mincho", "MS PGothic", "MS PMincho", "BIZ UDGothic", "BIZ UDMincho", "Noto Sans JP",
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
  const generic = ["monospace", "sans-serif", "serif"];
  const base = generic.map(width);
  installed = CANDIDATES.filter((f) => generic.some((g, i) => width(`"${f}", ${g}`) !== base[i]));
  return installed;
}

// ------------------------------------------------------------------ the dialog

let open: HTMLElement | null = null;

/** Word export settings…: a template, or the fonts and sizes; kept as they are typed. */
export function openWordSettings(status: (msg: string, error?: boolean) => void) {
  if (open) return;
  let s = loadWordSettings();
  let template: WordTemplate | null = loadTemplate();
  const back = make("div", "modal-container");
  const box = make("div", "modal settings-modal");
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", "Word export settings");
  back.appendChild(box);

  const list = make("datalist");
  list.id = "settings-fonts";
  for (const f of installedFonts()) {
    const o = document.createElement("option");
    o.value = f;
    list.appendChild(o);
  }

  const save = () => localStorage.setItem(KEY, JSON.stringify(s));
  const grid = make("div", "settings-grid");
  const section = (name: string, note?: string) => {
    grid.appendChild(make("div", "settings-section", name));
    const n = make("div", "settings-note", note ?? "");
    if (note !== undefined) grid.appendChild(n);
    return n;
  };
  const inputs: HTMLInputElement[] = [];
  const row = (label: string, input: HTMLInputElement, unit = "") => {
    const l = make("label", "settings-label", label);
    input.id = `set-${label.toLowerCase().replace(/\W+/g, "-")}`;
    l.htmlFor = input.id;
    const cell = make("div", "settings-input");
    cell.append(input, make("span", "settings-unit", unit));
    grid.append(l, cell);
    inputs.push(input);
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
      save();
    });
    return i;
  };
  const numInput = (get: () => number, set: (v: number) => void, dflt: number, min: number, max: number, step: number, unset = 0) => {
    const i = make("input");
    i.type = "number";
    i.min = String(min);
    i.max = String(max);
    i.step = String(step);
    i.placeholder = String(dflt);
    i.value = get() === unset ? "" : String(get());
    i.addEventListener("input", () => {
      const v = Number(i.value);
      set(i.value === "" || !isFinite(v) ? unset : Math.min(max, Math.max(min, v)));
      save();
    });
    return i;
  };

  // The template: its styles and page, in place of the fonts and sizes below.
  section("Template", "A Word file (.docx) to take the styles (fonts, sizes, headings, heading numbers) and the page (size, margins) from. Only those are kept, not its text.");
  const name = make("span", "settings-template-name");
  const choose = make("button", "", "Choose .docx…");
  const remove = make("button", "", "Remove");
  const picker = make("input");
  picker.type = "file";
  picker.accept = ".docx,.dotx";
  picker.hidden = true;
  const tcell = make("div", "settings-input settings-template");
  tcell.append(name, choose, remove, picker);
  grid.append(make("span", "settings-label", "Word template"), tcell);
  const fontsNote = section("Fonts and spacing", "");
  const showTemplate = () => {
    name.textContent = template ? template.name : "None";
    name.title = template?.name ?? "";
    remove.hidden = !template;
    for (const i of inputs) i.disabled = !!template;
    fontsNote.textContent = template
      ? `Not used: the template's styles set the text. Only the code font and size below apply.`
      : "Empty: the default (shown in grey).";
    for (const i of inputs) if (/code/.test(i.id)) i.disabled = false;
  };
  choose.addEventListener("click", () => picker.click());
  remove.addEventListener("click", () => {
    template = null;
    saveTemplate(null);
    showTemplate();
  });
  picker.addEventListener("change", () => {
    const f = picker.files?.[0];
    picker.value = "";
    if (!f) return;
    void f.arrayBuffer().then(
      (buf) => {
        try {
          template = readTemplate(f.name, new Uint8Array(buf));
          saveTemplate(template);
          showTemplate();
        } catch (e) {
          status(`Template not used: ${(e as Error).message}`, true);
        }
      },
      () => status("Template not used: the file could not be read.", true),
    );
  });

  row("Font", fontInput(() => s.textFont, (v) => (s.textFont = v), WORD_DEFAULTS.textFont));
  row("Size", numInput(() => s.textSize, (v) => (s.textSize = v), WORD_DEFAULTS.textSize, 6, 40, 0.5), "pt");
  row("Line spacing", numInput(() => s.lineSpacing, (v) => (s.lineSpacing = v), WORD_DEFAULTS.lineSpacing, 1, 3, 0.05), "× single");
  row("Space after paragraph", numInput(() => s.paraAfter, (v) => (s.paraAfter = v), WORD_DEFAULTS.paraAfter, 0, 72, 1, -1), "pt");
  for (let h = 0; h < 6; h++) row(`Heading ${h + 1}`, numInput(() => s.headings[h], (v) => (s.headings[h] = v), WORD_DEFAULTS.headings[h], 6, 72, 0.5), "pt");
  row("Code font", fontInput(() => s.codeFont, (v) => (s.codeFont = v), WORD_DEFAULTS.codeFont));
  row("Code size", numInput(() => s.codeSize, (v) => (s.codeSize = v), WORD_DEFAULTS.codeSize, 6, 40, 0.5), "pt");
  showTemplate();

  const head = make("div", "settings-head");
  head.append(
    make("div", "settings-title", "Word export settings"),
    make("div", "settings-sub", "For Export as Word (.docx) only. The screen, Export as HTML and print keep the reading view's look."),
  );
  const foot = make("div", "settings-foot");
  const reset = make("button", "mod-muted", "Reset fonts and spacing");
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
    s = empty();
    save();
    for (const i of inputs) i.value = "";
  });
  done.addEventListener("click", close);
  back.addEventListener("mousedown", (e) => e.target === back && close());
  document.addEventListener("keydown", onKey, true);
  document.body.appendChild(back);
  open = back;
  done.focus();
}
