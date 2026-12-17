// Gathers what goes into the app besides Electron, before electron-builder runs:
//   stage/program/   the Python program (app/, requirements/, CLAUDE.md, ...): the app copies it
//                    to a folder of the user's on first start and keeps it up to date
//   stage/bin/       uv, which makes the Python environment there (and downloads Python itself)
//
//   node scripts/stage.mjs [--uv PATH]
// uv comes from --uv, else $UV_BINARY, else the uv on PATH, and must be for the platform being built.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import "./ui.mjs";                       // the shared glass for the desktop windows

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.resolve(desktop, "..");
const stage = path.join(desktop, "stage");
// What the app carries of the program. The app installs its own Python environment, so the
// developer's setup scripts stay behind.
const PROGRAM = ["app", "requirements", "CLAUDE.md", "README.md"];
const skip = (name) => name === "__pycache__" || name.endsWith(".pyc") || name === ".DS_Store";

fs.rmSync(stage, { recursive: true, force: true });
const hash = createHash("sha256");
for (const item of PROGRAM) {
  const from = path.join(root, item);
  const to = path.join(stage, "program", item);
  fs.cpSync(from, to, { recursive: true, filter: (src) => !skip(path.basename(src)) });
}
// CLAUDE.md's part for developers (between the two marks) is about changing this repository: the
// app's copy, which only guides the work on slides, goes without it.
const guide = path.join(stage, "program", "CLAUDE.md");
fs.writeFileSync(guide, fs.readFileSync(guide, "utf8").replace(/\n*<!-- developers -->[\s\S]*?<!-- \/developers -->\n?/, "\n"));
// A fingerprint of the program, so the app knows when its copy is out of date.
const files = [];
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    entry.isDirectory() ? walk(full) : files.push(full);
  }
};
walk(path.join(stage, "program"));
for (const file of files) {
  hash.update(path.relative(stage, file).split(path.sep).join("/"));
  hash.update(fs.readFileSync(file));
}
const version = JSON.parse(fs.readFileSync(path.join(desktop, "package.json"), "utf8")).version;
fs.writeFileSync(path.join(stage, "program", ".bundle"), `${version}+${hash.digest("hex").slice(0, 12)}\n`);

const flag = process.argv.indexOf("--uv");
const exe = process.platform === "win32" ? "uv.exe" : "uv";
let uv = flag > 0 ? process.argv[flag + 1] : process.env.UV_BINARY;
if (!uv) {
  uv = execFileSync(process.platform === "win32" ? "where" : "which", ["uv"], { encoding: "utf8" }).split(/\r?\n/)[0].trim();
}
fs.mkdirSync(path.join(stage, "bin"), { recursive: true });
fs.copyFileSync(fs.realpathSync(uv), path.join(stage, "bin", exe));
fs.chmodSync(path.join(stage, "bin", exe), 0o755);
console.log(`staged ${files.length} program files (${fs.readFileSync(path.join(stage, "program", ".bundle"), "utf8").trim()}) and ${uv}`);
