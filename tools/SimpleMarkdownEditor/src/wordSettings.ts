// Export as Word (.docx): the dialog it opens first, and the settings it keeps. A Word template
// (a .docx whose styles and page the document takes) and the text's fonts, sizes and spacing: the
// template's, or Word's usual ones without one, each of which can be changed. Only for .docx: the
// screen, Export as HTML and print keep the reading view's look. Kept in localStorage.
import { make } from "./dom";
import { type TextLook, type WordTemplate, loadTemplate, readTemplate, saveTemplate, templateLook } from "./wordTemplate";

/** What was changed from the base look (the template's, or Word's usual one); unset: as the base. */
export interface WordSettings {
  /** Font names ("" = as the base). */
  textFont: string;
  eastAsiaFont: string;
  codeFont: string;
  /** Points; 0 = as the base. */
  textSize: number;
  codeSize: number;
  /** Line spacing (× single); 0 = as the base. */
  lineSpacing: number;
  /** Space after a paragraph, points; -1 = as the base (0 is a real value here). */
  paraAfter: number;
  /** H1 to H6 sizes, points; 0 = as the base. */
  headings: number[];
}

/** The look without a template: Word's own defaults, roughly. */
export const WORD_DEFAULTS: TextLook & { codeFont: string; codeSize: number } = {
  font: "Segoe UI",
  eastAsia: "Yu Gothic",
  size: 11,
  lineSpacing: 1.15,
  paraAfter: 8,
  headings: [20, 16, 14, 12, 11, 11],
  codeFont: "Consolas",
  codeSize: 10,
};

const KEY = "md-word-settings";
const empty = (): WordSettings => ({ textFont: "", eastAsiaFont: "", codeFont: "", textSize: 0, codeSize: 0, lineSpacing: 0, paraAfter: -1, headings: [0, 0, 0, 0, 0, 0] });

export function loadWordSettings(): WordSettings {
  try {
    const t = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<WordSettings>;
    const num = (v: unknown) => (typeof v === "number" && isFinite(v) && v > 0 ? v : 0);
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    return {
      textFont: str(t.textFont),
      eastAsiaFont: str(t.eastAsiaFont),
      codeFont: str(t.codeFont),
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

/** The look the settings start from: the template's, or Word's usual one. */
export function baseLook(t: WordTemplate | null = loadTemplate()): TextLook {
  if (t) {
    try {
      return templateLook(t.styles);
    } catch {
      /* unreadable styles: the usual look */
    }
  }
  return WORD_DEFAULTS;
}

/** The changes alone, as a part of a look (for a template's styles). */
export function changedLook(s: WordSettings = loadWordSettings()): Partial<TextLook> {
  const out: Partial<TextLook> = {};
  if (s.textFont.trim()) out.font = s.textFont.trim();
  if (s.eastAsiaFont.trim()) out.eastAsia = s.eastAsiaFont.trim();
  if (s.textSize) out.size = s.textSize;
  if (s.lineSpacing) out.lineSpacing = s.lineSpacing;
  if (s.paraAfter >= 0) out.paraAfter = s.paraAfter;
  if (s.headings.some((h) => h)) out.headings = s.headings;
  return out;
}

/** The look that the export uses: the base with the changes in. */
export function resolvedWordSettings(s: WordSettings = loadWordSettings()) {
  const base = baseLook();
  return {
    textFont: s.textFont.trim() || base.font,
    eastAsiaFont: s.eastAsiaFont.trim() || base.eastAsia,
    codeFont: s.codeFont.trim() || WORD_DEFAULTS.codeFont,
    textSize: s.textSize || base.size,
    codeSize: s.codeSize || WORD_DEFAULTS.codeSize,
    lineSpacing: s.lineSpacing || base.lineSpacing,
    paraAfter: s.paraAfter >= 0 ? s.paraAfter : base.paraAfter,
    headings: s.headings.map((h, i) => h || base.headings[i]),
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

/** Export as Word (.docx)…: the template and the fonts and spacing, then Export. The fields show
 *  the look in use (the template's, or Word's usual one); what is typed is kept for next time. */
export function openWordExport(status: (msg: string, error?: boolean) => void, exportNow: () => void) {
  if (open) return;
  let s = loadWordSettings();
  let template: WordTemplate | null = loadTemplate();
  let base = baseLook(template);
  const back = make("div", "modal-container");
  const box = make("div", "modal settings-modal");
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", "Export as Word");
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
  const section = (name: string, note: string) => {
    grid.appendChild(make("div", "settings-section", name));
    const n = make("div", "settings-note", note);
    grid.appendChild(n);
    return n;
  };
  /** Each field: how to show it again (after a template is chosen or the fields are reset). */
  const refresh: (() => void)[] = [];
  const row = (label: string, input: HTMLInputElement, unit = "") => {
    const l = make("label", "settings-label", label);
    input.id = `set-${label.toLowerCase().replace(/\W+/g, "-")}`;
    l.htmlFor = input.id;
    const cell = make("div", "settings-input");
    cell.append(input, make("span", "settings-unit", unit));
    grid.append(l, cell);
  };
  // A field shows the value in use; a value the same as the base's is not kept as a change.
  const fontInput = (get: () => string, set: (v: string) => void, baseOf: () => string) => {
    const i = make("input");
    i.type = "text";
    i.setAttribute("list", list.id);
    i.spellcheck = false;
    const show = () => {
      i.value = get() || baseOf();
      i.placeholder = baseOf();
    };
    i.addEventListener("input", () => {
      const v = i.value.trim();
      set(v === baseOf() ? "" : v);
      save();
    });
    i.addEventListener("blur", () => !i.value.trim() && show());
    refresh.push(show);
    return i;
  };
  const numInput = (get: () => number, set: (v: number) => void, baseOf: () => number, min: number, max: number, step: number, unset = 0) => {
    const i = make("input");
    i.type = "number";
    i.min = String(min);
    i.max = String(max);
    i.step = String(step);
    const show = () => {
      i.value = String(get() === unset ? baseOf() : get());
      i.placeholder = String(baseOf());
    };
    i.addEventListener("input", () => {
      const v = Number(i.value);
      set(i.value === "" || !isFinite(v) || v === baseOf() ? unset : Math.min(max, Math.max(min, v)));
      save();
    });
    i.addEventListener("blur", () => i.value === "" && show());
    refresh.push(show);
    return i;
  };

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
  const reset = make("button", "mod-muted settings-reset");
  const showAll = () => {
    name.textContent = template ? template.name : "None";
    name.title = template?.name ?? "";
    remove.hidden = !template;
    fontsNote.textContent = template
      ? "From the template. Change any of them for this document's export; the template file itself is not changed."
      : "Word's usual look. Change any of them.";
    reset.textContent = template ? "Back to the template's" : "Reset fonts and spacing";
    for (const f of refresh) f();
  };
  /** A new template (or none): its look, without the changes made to the one before. */
  const useTemplate = (t: WordTemplate | null) => {
    template = t;
    saveTemplate(t);
    base = baseLook(t);
    s = { ...empty(), codeFont: s.codeFont, codeSize: s.codeSize };
    save();
    showAll();
  };
  choose.addEventListener("click", () => picker.click());
  remove.addEventListener("click", () => useTemplate(null));
  picker.addEventListener("change", () => {
    const f = picker.files?.[0];
    picker.value = "";
    if (!f) return;
    void f.arrayBuffer().then(
      (buf) => {
        try {
          useTemplate(readTemplate(f.name, new Uint8Array(buf)));
        } catch (e) {
          status(`Template not used: ${(e as Error).message}`, true);
        }
      },
      () => status("Template not used: the file could not be read.", true),
    );
  });

  row("Font", fontInput(() => s.textFont, (v) => (s.textFont = v), () => base.font));
  row("Asian font", fontInput(() => s.eastAsiaFont, (v) => (s.eastAsiaFont = v), () => base.eastAsia));
  row("Size", numInput(() => s.textSize, (v) => (s.textSize = v), () => base.size, 6, 40, 0.5), "pt");
  row("Line spacing", numInput(() => s.lineSpacing, (v) => (s.lineSpacing = v), () => base.lineSpacing, 0.5, 3, 0.05), "× single");
  row("Space after paragraph", numInput(() => s.paraAfter, (v) => (s.paraAfter = v), () => base.paraAfter, 0, 72, 0.5, -1), "pt");
  for (let h = 0; h < 6; h++) row(`Heading ${h + 1}`, numInput(() => s.headings[h], (v) => (s.headings[h] = v), () => base.headings[h], 6, 72, 0.5), "pt");
  row("Code font", fontInput(() => s.codeFont, (v) => (s.codeFont = v), () => WORD_DEFAULTS.codeFont));
  row("Code size", numInput(() => s.codeSize, (v) => (s.codeSize = v), () => WORD_DEFAULTS.codeSize, 6, 40, 0.5), "pt");
  showAll();

  const head = make("div", "settings-head");
  head.append(
    make("div", "settings-title", "Export as Word (.docx)"),
    make("div", "settings-sub", "These settings are kept for the next export. They are for Word only: the screen, Export as HTML and print keep the reading view's look."),
  );
  const foot = make("div", "settings-foot");
  const cancel = make("button", "", "Cancel");
  const go = make("button", "mod-cta", "Export…");
  foot.append(reset, cancel, go);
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
    showAll();
  });
  cancel.addEventListener("click", close);
  go.addEventListener("click", () => {
    close();
    exportNow();
  });
  back.addEventListener("mousedown", (e) => e.target === back && close());
  document.addEventListener("keydown", onKey, true);
  document.body.appendChild(back);
  open = back;
  go.focus();
}
