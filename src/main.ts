// Obsidian adapter: registers the `hdldiagram` code block processor.
import { MarkdownPostProcessorContext, MarkdownRenderChild, Plugin } from "obsidian";
import { Diagnostic, renderHdlDiagram } from "./core";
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
        wrap.appendChild(document.importNode(svg, true));
        // Zoom toolbar (−, %, +, fit); its resize observer stops when the block is unloaded.
        const child = new MarkdownRenderChild(el);
        child.register(attachZoom(wrap));
        ctx.addChild(child);
      }
      this.renderDiagnostics(root, result.diagnostics, !result.svg);
    } catch (e) {
      // Never let a diagram break the note.
      const box = root.createDiv({ cls: "hdldiagram-errors" });
      box.createEl("strong", { text: "HDLDiagram internal error" });
      box.createEl("pre", { text: e instanceof Error ? e.stack ?? e.message : String(e) });
    }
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
