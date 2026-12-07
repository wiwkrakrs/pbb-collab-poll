// build.mjs - produce a single-file artifact with the scoreboard image inlined.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname);
const html = readFileSync(join(root, "index.html"), "utf8");
const poster = readFileSync(join(root, "assets", "poster-web.jpg")).toString("base64");
const uri = "data:image/jpeg;base64," + poster;

const marker = 'src="assets/poster-web.jpg"';
if (!html.includes(marker)) throw new Error("poster marker missing from index.html");

const out = html.replace(marker, 'src="' + uri + '"');
mkdirSync(join(root, "dist"), { recursive: true });
writeFileSync(join(root, "dist", "index.html"), out);

const kb = (n) => (n / 1024).toFixed(1) + " KB";
console.log("dist/index.html  " + kb(Buffer.byteLength(out)));
console.log("  html  " + kb(Buffer.byteLength(html)));
console.log("  image " + kb(Buffer.byteLength(poster)) + " (base64)");