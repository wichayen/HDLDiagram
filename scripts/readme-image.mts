// Render the first ```hdldiagram block of README.md to docs/images/readme-example.svg,
// the picture shown under that code on GitHub (which cannot run the plugin).
// Run after changing the README example or the drawing code: npm run readme-image
import { readFileSync, writeFileSync } from "node:fs";
import { renderHdlDiagram } from "../src/core";

const readme = readFileSync("README.md", "utf8").replace(/\r\n/g, "\n");
const code = /```hdldiagram\n([\s\S]*?)```/.exec(readme)?.[1];
if (!code) throw new Error("README.md has no ```hdldiagram block");

const r = await renderHdlDiagram(code);
const errors = r.diagnostics.filter((d) => d.severity === "error");
if (!r.svg || errors.length) throw new Error(`README example does not render: ${errors.map((d) => d.message).join("; ")}`);

// GitHub shows the SVG as an image in light and dark themes: give it a white background
// so the dark lines stay readable on a dark page.
const svg = r.svg.replace(/(<\/style>)/, `$1\n<rect width="100%" height="100%" fill="#ffffff"/>`);
writeFileSync("docs/images/readme-example.svg", svg + "\n");
console.log(`docs/images/readme-example.svg (${svg.length} bytes)`);
