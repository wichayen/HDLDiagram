// The HDLDiagram editor page (tools/HDLDiagram_editor/static) inside an iframe, with the page's
// /api/* calls answered here instead of by the Python server. No Obsidian imports, so a plain
// test page can host it too; src/main.ts adds the modal and the write into the note.
import { editorLibrary, editorRender } from "./core/editorApi";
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
function examples(): { name: string; source: string }[] {
  const items = [{ name: "Blank diagram", source: blankHdl }];
  const re = /^```hdldiagram[^\n]*\n([\s\S]*?)^```\s*$/gm;
  for (const m of examplesMd.replace(/\r\n/g, "\n").matchAll(re)) {
    const source = m[1].replace(/\n$/, "");
    const t = /diagram\s+"([^"]*)"|diagram\s+([\w-]+)/i.exec(source);
    items.push({ name: (t && (t[1] ?? t[2])) || `Example ${items.length}`, source: source + "\n" });
  }
  return items;
}

export interface EditorHostOptions {
  /** Code of the block, without its fences. */
  source: string;
  /** Shown as the file name in the editor's toolbar. */
  name: string;
  dark: boolean;
  /** Writes the code back; throws (with a message for the user) when it cannot. */
  save(source: string): Promise<void>;
  /** Close the editor (unsaved changes were already confirmed). */
  close(): void;
}

export interface MountedEditor {
  iframe: HTMLIFrameElement;
  isDirty(): boolean;
  /** True when there is nothing unsaved, or the user agreed to drop it. */
  confirmDiscard(): boolean;
  destroy(): void;
}

type HostWindow = Window & { __hdlEditorHosts?: Record<string, unknown> };
type PageWindow = Window & { hdlEditor?: { isDirty(): boolean; confirmDiscard(): boolean } };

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

let counter = 0;

/** Opens the editor in an iframe filling `container`. */
export function mountEditor(container: HTMLElement, opts: EditorHostOptions): MountedEditor {
  const key = `h${Date.now().toString(36)}${counter++}`;
  const win = window as HostWindow;
  const hosts = (win.__hdlEditorHosts ??= {});
  hosts[key] = {
    dark: opts.dark,
    close: () => opts.close(),
    async call(path: string, body?: { source?: string }) {
      switch (path) {
        case "/api/render":
          return editorRender(String(body?.source ?? ""));
        case "/api/library":
          return editorLibrary();
        case "/api/state":
          // As a note's block in the Python editor: one trailing newline while editing.
          return { file: { path: opts.name, kind: "text", source: opts.source + "\n" } };
        case "/api/examples":
          return examples();
        case "/api/open":
          return { cancelled: true };
        case "/api/save":
          await opts.save(String(body?.source ?? "").replace(/\s+$/, ""));
          return { path: opts.name, kind: "text" };
      }
      throw new Error(`not available in Obsidian: ${path}`);
    },
  };

  const iframe = createEl("iframe", { cls: "hdldiagram-editor-frame", attr: { title: "HDLDiagram editor" } });
  iframe.srcdoc = editorDocument(key);
  container.appendChild(iframe);

  const page = () => {
    const w: PageWindow | null = iframe.contentWindow;
    return w?.hdlEditor;
  };
  return {
    iframe,
    isDirty: () => page()?.isDirty() ?? false,
    confirmDiscard: () => page()?.confirmDiscard() ?? true,
    destroy: () => {
      delete hosts[key];
      iframe.remove();
    },
  };
}
