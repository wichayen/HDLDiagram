// Bundles the Simple Markdown editor (tools/SimpleMarkdownEditor/src, CodeMirror 6) into
// tools/SimpleMarkdownEditor/static/editor.js. Run: npm run build:md-editor (add --watch while editing).
import esbuild from "esbuild";

const watch = process.argv.includes("--watch");
const ctx = await esbuild.context({
  entryPoints: ["tools/SimpleMarkdownEditor/src/main.ts"],
  bundle: true,
  format: "iife",
  target: "es2020",
  minify: !watch,
  sourcemap: watch ? "inline" : false,
  legalComments: "eof",
  outfile: "tools/SimpleMarkdownEditor/static/editor.js",
  logLevel: "info",
});
if (watch) await ctx.watch();
else {
  await ctx.rebuild();
  await ctx.dispose();
}
