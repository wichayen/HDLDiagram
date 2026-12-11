// Render worker for the HDLDiagram editor.
// Reads one JSON request per line on stdin and writes one JSON reply per line on stdout,
// using the plugin's own core, so the editor shows exactly what Obsidian shows.
//   request : {"id": 1, "source": "diagram ... end diagram;"}
//   reply   : {"id": 1, "svg": "<svg ...>" | null, "title": "...", "diagnostics": [...]}
//   request : {"id": 2, "op": "library"}
//   reply   : {"id": 2, "library": [{"name", "group", "category", "description", "icon", "ports": [...]}]}
import { createInterface } from "node:readline";
import { listBuiltins, renderHdlDiagram } from "../src/core";

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

// Requests are handled one at a time, in order, so replies never interleave.
let queue: Promise<void> = Promise.resolve();

rl.on("line", (line) => {
  if (!line.trim()) return;
  queue = queue.then(() => handle(line));
});

async function handle(line: string): Promise<void> {
  let id: unknown = null;
  try {
    const req = JSON.parse(line) as { id: unknown; op?: string; source: string };
    id = req.id;
    if (req.op === "library") return reply({ id, library: library() });
    const r = await renderHdlDiagram(String(req.source ?? ""));
    reply({
      id,
      svg: r.svg ?? null,
      title: r.diagram?.title ?? null,
      diagnostics: r.diagnostics.map((d) => ({
        severity: d.severity,
        phase: d.phase,
        message: d.message,
        line: d.loc.line,
        col: d.loc.col,
      })),
    });
  } catch (e) {
    reply({
      id,
      svg: null,
      title: null,
      diagnostics: [{ severity: "error", phase: "internal", message: `Internal error: ${e instanceof Error ? e.message : String(e)}`, line: 1, col: 1 }],
    });
  }
}

/** Built-in components with their default ports, for the editor's Insert menu and autocomplete. */
function library() {
  return listBuiltins().map((c) => ({
    name: c.name,
    group: c.builtin?.group ?? "",
    category: c.builtin?.category ?? "",
    description: c.builtin?.description ?? "",
    icon: !!c.builtin && c.builtin.symbol !== "block",
    ports: c.ports.map((p) => ({ name: p.name, dir: p.dir, type: p.type.kind === "analog" ? "std_logic" : p.type.kind })),
  }));
}

function reply(obj: unknown) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

// Tell the Python side the worker is ready.
reply({ ready: true });
