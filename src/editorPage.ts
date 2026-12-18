// The HDLDiagram editor page (tools/HDLDiagram_editor/static) as one self-contained document,
// plus its New… menu: shared by the Obsidian plugin (src/editorFrame.ts) and the Simple Markdown
// editor, which both show it in an iframe and answer its /api/* calls themselves.
// No Obsidian imports and no Node: it runs in any browser.
import indexHtml from "editor-static:index.html";
import appCss from "editor-static:app.css";
import appJs from "editor-static:app.js";
import formatJs from "editor-static:format.js";
import assistJs from "editor-static:assist.js";
import diagramEditJs from "editor-static:diagram-edit.js";
import canvasJs from "editor-static:canvas.js";
import pluginCss from "editor-static:../../../styles.css";
import blankHdl from "editor-static:blank.hdl";
import examplesMd from "editor-static:../../../.claude/skills/hdldiagram/references/examples.md";

/** New… menu: the blank diagram, then each block of the skill's examples (as the Python editor). */
export function examples(): { name: string; source: string }[] {
  const items = [{ name: "Blank diagram", source: blankHdl }];
  const re = /^```hdldiagram[^\n]*\n([\s\S]*?)^```\s*$/gm;
  for (const m of examplesMd.replace(/\r\n/g, "\n").matchAll(re)) {
    const source = m[1].replace(/\n$/, "");
    const t = /diagram\s+"([^"]*)"|diagram\s+([\w-]+)/i.exec(source);
    items.push({ name: (t && (t[1] ?? t[2])) || `Example ${items.length}`, source: source + "\n" });
  }
  return items;
}

const SCRIPTS: Record<string, string> = {
  "app.js": appJs,
  "format.js": formatJs,
  "assist.js": assistJs,
  "diagram-edit.js": diagramEditJs,
  "canvas.js": canvasJs,
};

const inlineScript = (code: string) => `<script>${code.replace(/<\/script/gi, "<\\/script")}</script>`;

/** The editor page as one document: styles and scripts inline, the host hook first. */
export function editorDocument(hostKey: string): string {
  let html = indexHtml
    .replace(/<link rel="stylesheet" href="\/plugin.css">/, () => `<style>${pluginCss}</style>`)
    .replace(/<link rel="stylesheet" href="\/static\/app.css">/, () => `<style>${appCss}</style>`);
  html = html.replace(/<script src="\/static\/([\w.-]+)"><\/script>/g, (_m, name: string) => {
    const code = SCRIPTS[name];
    if (code === undefined) throw new Error(`editor page script not bundled: ${name}`);
    // The page is same-origin with its parent (srcdoc), so it can pick up its host directly.
    const hook = name === "app.js" ? inlineScript(`window.HDL_HOST = parent.__hdlEditorHosts && parent.__hdlEditorHosts[${JSON.stringify(hostKey)}];`) : "";
    return hook + inlineScript(code);
  });
  return html;
}

