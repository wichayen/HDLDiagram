// The HDLDiagram editor page (src/editorPage.ts) inside an iframe, with the page's
// /api/* calls answered here instead of by the Python server. No Obsidian imports, so a plain
// test page can host it too; src/main.ts adds the modal and the write into the note.
import { editorLibrary, editorRender } from "./core/editorApi";
import { editorDocument, examples } from "./editorPage";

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
