// Obsidian adapter: registers the `hdldiagram` code block processor, and the Edit button that
// opens the editor page in a modal and writes the code back into the note.
import { App, MarkdownPostProcessorContext, MarkdownRenderChild, Modal, Notice, Plugin, TFile } from "obsidian";
import { Diagnostic, renderHdlDiagram } from "./core";
import { MountedEditor, mountEditor } from "./editorFrame";
import { BlockRef, findBlock, replaceBlock } from "./noteBlock";
import { attachZoom } from "./zoom";

export default class HDLDiagramPlugin extends Plugin {
  async onload() {
    this.registerMarkdownCodeBlockProcessor("hdldiagram", (source, el, ctx) => this.render(source, el, ctx));
  }

  private async render(source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) {
    const root = el.createDiv({ cls: "hdldiagram" });
    try {
      const result = await renderHdlDiagram(source);
      if (result.svg) {
        const doc = new DOMParser().parseFromString(result.svg, "image/svg+xml");
        const svg = doc.documentElement;
        const wrap = root.createDiv({ cls: "hdldiagram-canvas" });
        wrap.appendChild(activeDocument.importNode(svg, true));
        // Zoom toolbar (−, %, +, fit); its resize observer stops when the block is unloaded.
        const child = new MarkdownRenderChild(el);
        child.register(attachZoom(wrap));
        ctx.addChild(child);
      }
      this.renderDiagnostics(root, result.diagnostics, !result.svg);
      this.addEditButton(root, el, ctx, source);
    } catch (e) {
      // Never let a diagram break the note.
      const box = root.createDiv({ cls: "hdldiagram-errors" });
      box.createEl("strong", { text: "HDLDiagram internal error" });
      box.createEl("pre", { text: e instanceof Error ? e.stack ?? e.message : String(e) });
      this.addEditButton(root, el, ctx, source);
    }
  }

  /**
   * Edit: in the zoom toolbar (shown on hover); when nothing rendered, in the error box
   * (or above the warnings), always visible, since fixing errors is what it is for.
   */
  private addEditButton(root: HTMLElement, el: HTMLElement, ctx: MarkdownPostProcessorContext, source: string) {
    const bar = root.querySelector<HTMLElement>(".hdldiagram-toolbar");
    const btn = createEl("button", {
      cls: "hdldiagram-zoom-btn hdldiagram-edit-btn",
      text: "Edit",
      attr: { type: "button", title: "Edit this diagram in the HDLDiagram editor", "aria-label": "Edit diagram" },
    });
    if (bar) bar.prepend(btn);
    else {
      const box = root.querySelector<HTMLElement>(".hdldiagram-errors");
      if (box) {
        btn.addClass("hdldiagram-edit-in-errors");
        box.prepend(btn);
      } else {
        const row = root.createDiv({ cls: "hdldiagram-edit-row" });
        row.appendChild(btn);
        root.prepend(row);
      }
    }
    // Live Preview turns a click on a rendered block into editing its source, on mousedown:
    // keep the button's own presses to itself.
    for (const type of ["mousedown", "pointerdown"]) btn.addEventListener(type, (e) => e.stopPropagation());
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation(); // Live Preview: a click on the block would otherwise open its source
      this.openEditor(el, ctx, source);
    });
  }

  private openEditor(el: HTMLElement, ctx: MarkdownPostProcessorContext, source: string) {
    const file = this.app.vault.getAbstractFileByPath(ctx.sourcePath);
    const info = ctx.getSectionInfo(el);
    if (!(file instanceof TFile) || !info) {
      new Notice("HDLDiagram: cannot tell where this diagram is in its note (for example in an embedded note). Open the note itself to edit it.");
      return;
    }
    const block = findBlock(info.text, info.lineStart, info.lineEnd, source);
    if (!block) {
      new Notice("HDLDiagram: cannot find this diagram's code block in the note.");
      return;
    }
    new EditModal(this.app, file, block).open();
  }

  private renderDiagnostics(root: HTMLElement, diags: Diagnostic[], failed: boolean) {
    if (diags.length === 0) return;
    const errors = diags.filter((d) => d.severity === "error");
    const warnings = diags.filter((d) => d.severity === "warning");

    if (failed) {
      const box = root.createDiv({ cls: "hdldiagram-errors" });
      const phase = errors[0]?.phase === "syntax" ? "Syntax error" : "Validation error";
      box.createEl("strong", { text: `HDLDiagram: ${phase}${errors.length > 1 ? "s" : ""}` });
      const ul = box.createEl("ul");
      for (const d of diags) this.item(ul, d);
      return;
    }
    if (warnings.length > 0) {
      const det = root.createEl("details", { cls: "hdldiagram-warnings" });
      det.createEl("summary", { text: `${warnings.length} warning${warnings.length > 1 ? "s" : ""}` });
      const ul = det.createEl("ul");
      for (const d of warnings) this.item(ul, d);
    }
  }

  private item(ul: HTMLElement, d: Diagnostic) {
    const li = ul.createEl("li", { cls: `hdldiagram-${d.severity}` });
    li.createSpan({ cls: "hdldiagram-loc", text: `line ${d.loc.line}:${d.loc.col}` });
    li.createSpan({ text: ` ${d.severity}: ${d.message}` });
  }
}

/** The editor page, full size, editing one block of one note. */
class EditModal extends Modal {
  private editor?: MountedEditor;
  private closing = false;

  constructor(
    app: App,
    private file: TFile,
    private block: BlockRef,
  ) {
    super(app);
  }

  onOpen() {
    this.modalEl.addClass("hdldiagram-edit-modal");
    this.contentEl.empty();
    this.editor = mountEditor(this.contentEl, {
      source: this.block.source,
      name: this.file.basename,
      dark: activeDocument.body.classList.contains("theme-dark"),
      save: async (next) => {
        // Re-read the note at save time, so changes made elsewhere are never overwritten.
        await this.app.vault.process(this.file, (text) => replaceBlock(text, this.block, next));
        this.block = { start: this.block.start, source: next };
      },
      close: () => {
        this.closing = true;
        this.close();
      },
    });
  }

  /** Esc, the backdrop and the editor's Close all come here: ask before dropping changes. */
  close() {
    if (!this.closing && this.editor && !this.editor.confirmDiscard()) return;
    this.closing = true;
    super.close();
  }

  onClose() {
    this.editor?.destroy();
    this.contentEl.empty();
  }
}
