// The desktop windows use the annotator page's own design system: tokens and controls (base.css),
// glass (glass.css, glass.js), icons (icons.js) and the parts to build with (kit.js). Copy them next to the windows' pages so both
// are packaged; app/web stays the one source.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const web = path.join(desktop, "..", "app", "web");
const ui = path.join(desktop, "ui");
fs.mkdirSync(ui, { recursive: true });
for (const name of ["base.css", "glass.css", "glass.js", "icons.js", "kit.js"]) fs.copyFileSync(path.join(web, name), path.join(ui, name));
