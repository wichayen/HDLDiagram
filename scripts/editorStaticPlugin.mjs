// esbuild plugin: "editor-static:x" imports tools/HDLDiagram_editor/static/x as text (the HDLDiagram
// editor page, src/editorPage.ts). Used by the plugin build (HongMdEditor has its own copy, reading this repo as a package).
import { readFile } from "node:fs/promises";
import path from "node:path";

export const editorStatic = {
  name: "editor-static",
  setup(build) {
    build.onResolve({ filter: /^editor-static:/ }, (a) => ({
      path: path.resolve("tools/HDLDiagram_editor/static", a.path.slice("editor-static:".length)),
      namespace: "editor-static",
    }));
    build.onLoad({ filter: /.*/, namespace: "editor-static" }, async (a) => ({
      contents: await readFile(a.path, "utf8"),
      loader: "text",
      watchFiles: [a.path],
    }));
  },
};
