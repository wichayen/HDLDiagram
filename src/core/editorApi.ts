// Replies for the HDLDiagram editor page (tools/HDLDiagram_editor/static), shared by the Python
// editor's render worker and the Obsidian plugin's in-note editor, so both answer alike.
import { listBuiltins } from "./library";
import { renderHdlDiagram } from "./index";

export interface EditorDiagnostic {
  severity: string;
  phase: string;
  message: string;
  line: number;
  col: number;
}

export interface EditorRenderReply {
  svg: string | null;
  title: string | null;
  diagnostics: EditorDiagnostic[];
}

/** Render for the editor: SVG, title and flat diagnostics (line/col). Never throws. */
export async function editorRender(source: string): Promise<EditorRenderReply> {
  try {
    const r = await renderHdlDiagram(source);
    return {
      svg: r.svg ?? null,
      title: r.diagram?.title ?? null,
      diagnostics: r.diagnostics.map((d) => ({
        severity: d.severity,
        phase: d.phase,
        message: d.message,
        line: d.loc.line,
        col: d.loc.col,
      })),
    };
  } catch (e) {
    return {
      svg: null,
      title: null,
      diagnostics: [{ severity: "error", phase: "internal", message: `Internal error: ${e instanceof Error ? e.message : String(e)}`, line: 1, col: 1 }],
    };
  }
}

/** Built-in components with their default ports, for the editor's Insert menu and autocomplete. */
export function editorLibrary() {
  return listBuiltins().map((c) => ({
    name: c.name,
    group: c.builtin?.group ?? "",
    category: c.builtin?.category ?? "",
    description: c.builtin?.description ?? "",
    icon: !!c.builtin && c.builtin.symbol !== "block",
    ports: c.ports.map((p) => ({ name: p.name, dir: p.dir, type: p.type.kind === "analog" ? "std_logic" : p.type.kind })),
  }));
}
