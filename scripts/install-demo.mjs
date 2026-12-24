// Copies the built plugin into hdldiagram-vault/.obsidian/plugins/hdldiagram and enables it.
// Usage: npm run build && npm run install-demo   (optionally: node scripts/install-demo.mjs <vault-path>)
import { copyFileSync, existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const vault = resolve(process.argv[2] ?? "hdldiagram-vault");
const pluginDir = join(vault, ".obsidian", "plugins", "hdldiagram");

if (!existsSync("main.js")) {
  console.error("main.js not found. Run `npm run build` first.");
  process.exit(1);
}

mkdirSync(pluginDir, { recursive: true });
for (const f of ["main.js", "manifest.json", "styles.css"]) copyFileSync(f, join(pluginDir, f));

// Enable the plugin in the vault's community plugin list.
const listPath = join(vault, ".obsidian", "community-plugins.json");
const list = existsSync(listPath) ? JSON.parse(readFileSync(listPath, "utf8")) : [];
if (!list.includes("hdldiagram")) list.push("hdldiagram");
writeFileSync(listPath, JSON.stringify(list, null, 2));

console.log(`Installed HDLDiagram into ${pluginDir}`);
