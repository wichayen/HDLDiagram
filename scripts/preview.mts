// Renders every ```hdldiagram block of a Markdown file into one standalone HTML page,
// using the same core as the plugin. Usage: tsx scripts/preview.ts <input.md> <output.html>
import { readFileSync, writeFileSync } from "node:fs";
import { transformSync } from "esbuild";
import { renderHdlDiagram } from "../src/core";

// Same zoom toolbar as the plugin (src/zoom.ts), inlined as a script.
const zoomJs = transformSync(readFileSync(new URL("../src/zoom.ts", import.meta.url), "utf8"), {
  loader: "ts",
  format: "iife",
  globalName: "HDLZoom",
}).code;

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error("Usage: tsx scripts/preview.ts <input.md> <output.html>");
  process.exit(1);
}

const md = readFileSync(input, "utf8");
const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Top-level ```hdldiagram fences only: a fence inside a longer one (e.g. ````text) is literal text, as in Obsidian. */
function hdlBlocks(text: string): string[] {
  const out: string[] = [];
  let open: { ticks: number; lang: string; body: string[] } | undefined;
  for (const line of text.split(/\r?\n/)) {
    const m = /^(`{3,})(.*)$/.exec(line);
    if (!open) {
      if (m) open = { ticks: m[1].length, lang: m[2].trim(), body: [] };
    } else if (m && m[1].length >= open.ticks && m[2].trim() === "") {
      if (open.lang === "hdldiagram") out.push(open.body.join("\n") + "\n");
      open = undefined;
    } else {
      open.body.push(line);
    }
  }
  return out;
}

const blocks = hdlBlocks(md);

const sections: string[] = [];
let errorCount = 0;
for (const [i, src] of blocks.entries()) {
  const r = await renderHdlDiagram(src);
  const diags = r.diagnostics
    .map((d) => `<li class="hdldiagram-${d.severity}">line ${d.loc.line}:${d.loc.col} ${d.severity}: ${esc(d.message)}</li>`)
    .join("");
  if (!r.svg) errorCount++;
  sections.push(
    `<section><h2>Block ${i + 1}: ${esc(r.diagram?.title ?? "(unparsed)")}</h2>` +
      `<div class="hdldiagram">${r.svg ? `<div class="hdldiagram-canvas">${r.svg}</div>` : ""}` +
      (diags ? `<div class="${r.svg ? "hdldiagram-warnings" : "hdldiagram-errors"}"><ul>${diags}</ul></div>` : "") +
      `</div></section>`,
  );
}

writeFileSync(
  output,
  `<!DOCTYPE html><html><head><meta charset="utf-8"><title>HDLDiagram preview</title>
<style>body{font-family:system-ui,sans-serif;max-width:1100px;margin:24px auto;padding:0 16px}
section{border-bottom:1px solid #ddd;padding-bottom:16px;margin-bottom:16px}
body.dark{background:#1e1e1e;color:#ddd}
body.dark .hdldiagram{--text-normal:#dcddde;--text-muted:#999;--background-primary:#1e1e1e;--background-secondary:#2a2a2a}
${css}</style></head>
<body><button onclick="document.body.classList.toggle('dark')">Toggle dark</button>
${sections.join("\n")}
<script>${zoomJs}
for (const c of document.querySelectorAll(".hdldiagram-canvas")) HDLZoom.attachZoom(c);</script></body></html>`,
);
console.log(`Rendered ${blocks.length} block(s) to ${output}; ${errorCount} with errors.`);
