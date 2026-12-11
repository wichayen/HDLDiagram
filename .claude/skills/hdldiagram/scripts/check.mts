// Validates HDLDiagram code with the plugin's own parser, validator and renderer.
// Usage (from the repo root):
//   npx tsx .claude/skills/hdldiagram/scripts/check.mts <note.md | diagram.hdl>
//   cat diagram.hdl | npx tsx .claude/skills/hdldiagram/scripts/check.mts -
// A .md file: every top-level ```hdldiagram block is checked (fences nested inside longer
// fences are skipped, as in Obsidian). Any other input is treated as one bare diagram.
// Exit code: 0 = no errors (warnings allowed), 1 = errors, 2 = bad usage.
import { readFileSync } from "node:fs";
import { renderHdlDiagram } from "../../../../src/core";

const arg = process.argv[2];
if (!arg) {
  console.error("Usage: check.mts <note.md | diagram.hdl | ->");
  process.exit(2);
}
const text = readFileSync(arg === "-" ? 0 : arg, "utf8").replace(/\r\n/g, "\n");

/** Top-level ```hdldiagram blocks of a Markdown file, with the line where each body starts. */
function hdlBlocks(md: string): { src: string; startLine: number }[] {
  const lines = md.split("\n");
  const out: { src: string; startLine: number }[] = [];
  let fence: { mark: string; lang: string; start: number } | null = null;
  let body: string[] = [];
  lines.forEach((line, i) => {
    const m = /^ {0,3}(`{3,}|~{3,})\s*([\w-]*)/.exec(line);
    if (!fence) {
      if (m) {
        fence = { mark: m[1], lang: m[2].toLowerCase(), start: i + 2 };
        body = [];
      }
      return;
    }
    const close = new RegExp(`^ {0,3}${fence.mark[0]}{${fence.mark.length},}\\s*$`);
    if (close.test(line)) {
      if (fence.lang === "hdldiagram") out.push({ src: body.join("\n"), startLine: fence.start });
      fence = null;
      return;
    }
    body.push(line);
  });
  return out;
}

const isMarkdown = arg !== "-" && /\.md$/i.test(arg);
const blocks = isMarkdown ? hdlBlocks(text) : [{ src: text, startLine: 1 }];
if (blocks.length === 0) {
  console.log("No ```hdldiagram blocks found.");
  process.exit(0);
}

let errors = 0;
let warnings = 0;
for (const [i, b] of blocks.entries()) {
  const r = await renderHdlDiagram(b.src);
  const title = r.diagram?.title ? ` "${r.diagram.title}"` : "";
  if (r.diagnostics.length === 0) {
    console.log(`block ${i + 1}${title}: OK`);
    continue;
  }
  for (const d of r.diagnostics) {
    if (d.severity === "error") errors++;
    else warnings++;
    // Line inside the block, plus the file line for Markdown notes.
    const where = isMarkdown ? `line ${d.loc.line}:${d.loc.col} (file line ${b.startLine + d.loc.line - 1})` : `line ${d.loc.line}:${d.loc.col}`;
    console.log(`block ${i + 1}${title} ${where} ${d.severity}: ${d.message}`);
  }
}
console.log(`${blocks.length} block(s), ${errors} error(s), ${warnings} warning(s).`);
process.exit(errors > 0 ? 1 : 0);
