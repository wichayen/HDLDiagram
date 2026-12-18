// Bundles src/main.ts into main.js for Obsidian.
import esbuild from "esbuild";
import { builtinModules } from "node:module";
import { readFile } from "node:fs/promises";
import path from "node:path";

// "editor-static:x" imports tools/HDLDiagram_editor/static/x as text: the editor page the plugin
// opens in an iframe (src/editorFrame.ts).
const editorStatic = {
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

const prod = process.argv[2] === "production";

const ctx = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  // Obsidian provides these at runtime; never bundle them.
  external: [
    "obsidian",
    "electron",
    "@codemirror/*",
    "@lezer/*",
    ...builtinModules,
  ],
  format: "cjs",
  target: "es2020",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  minify: prod,
  outfile: "main.js",
  plugins: [editorStatic],
});

if (prod) {
  await ctx.rebuild();
  await ctx.dispose();
} else {
  await ctx.watch();
}
