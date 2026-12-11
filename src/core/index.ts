// Public core API: source text -> diagnostics + SVG. Independent of Obsidian.
import { layoutDiagram } from "./layout";
import { Diagnostic, Diagram } from "./model";
import { parse } from "./parser";
import { renderSvg } from "./renderer";
import { validate } from "./validator";

export * from "./model";
export { parse } from "./parser";
export { validate } from "./validator";
export { listBuiltins, lookupBuiltin } from "./library";

export interface RenderResult {
  /** Present when there are no errors. */
  svg?: string;
  diagram?: Diagram;
  diagnostics: Diagnostic[];
}

const byPosition = (a: Diagnostic, b: Diagnostic) => a.loc.line - b.loc.line || a.loc.col - b.loc.col;

export async function renderHdlDiagram(source: string): Promise<RenderResult> {
  const parsed = parse(source);
  if (!parsed.diagram || parsed.diagnostics.some((d) => d.severity === "error")) {
    return { diagram: parsed.diagram, diagnostics: parsed.diagnostics.sort(byPosition) };
  }
  const v = validate(parsed.diagram);
  const diagnostics = [...parsed.diagnostics, ...v.diagnostics].sort(byPosition);
  if (diagnostics.some((d) => d.severity === "error")) return { diagram: parsed.diagram, diagnostics };

  try {
    const geom = await layoutDiagram(v.resolved);
    const svg = renderSvg(parsed.diagram.title, parsed.diagram.profile, geom, parsed.diagram.layout.style);
    return { svg, diagram: parsed.diagram, diagnostics };
  } catch (e) {
    diagnostics.push({
      severity: "error",
      phase: "layout",
      message: `Layout failed: ${e instanceof Error ? e.message : String(e)}`,
      loc: parsed.diagram.loc,
    });
    return { diagram: parsed.diagram, diagnostics };
  }
}
