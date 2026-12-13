// The free part of a film's review, by hand, on any file (nothing leaves this machine, no Claude, no database written):
//   node server/review-cli.js <film.mp4> --out <dir> [--lang ro] [--lines lines.json] [--db <nodd.db> --run <producer run id>]
// --lines: [{"who", "line"}] (the script); --db/--run: the script read from a database, opened read-only.
// Prints the per-line table and writes <dir>/review.json (frames in <dir>/frames, mouth series in <dir>/mouth.json).
import fs from "node:fs";
import path from "node:path";
import { lineTable, measure } from "./review-numbers.js";

const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : null; };
const file = argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--"));
if (!file) { console.error("usage: node server/review-cli.js <film.mp4> --out <dir> [--lang ro] [--lines lines.json] [--db nodd.db --run prod_…]"); process.exit(2); }
const out = path.resolve(opt("out") || `${file}.review`);
let lines = null;
if (opt("lines")) lines = JSON.parse(fs.readFileSync(opt("lines"), "utf8"));
else if (opt("db") && opt("run")) {
  const { DatabaseSync } = await import("node:sqlite");
  const d = new DatabaseSync(opt("db"), { readOnly: true });
  const S = JSON.parse(d.prepare("SELECT state FROM producer_runs WHERE id=?").get(opt("run")).state);
  lines = (JSON.parse(d.prepare("SELECT film FROM films WHERE id=?").get(S.film_id).film || "{}").script || []).map((x) => ({ who: String(x.who || ""), line: String(x.line || "") })).filter((x) => x.line.trim());
  d.close();
}
const m = await measure(path.resolve(file), out, { language: opt("lang") ?? "ro" });
const table = lineTable(lines, m.transcript, m.mouths.faces);
fs.writeFileSync(path.join(out, "review.json"), JSON.stringify({ ...m, lines: table }, null, 2));
console.log(`${m.seconds} s · ${m.frames.length} frames every ${m.step} s · transcript ${m.transcript.model} (${m.transcript.language}) · ${m.mouths.faces.length} face(s) tracked`);
for (const f of m.mouths.faces) console.log(`face ${f.face}: visible ${f.visible.map(([a, b]) => `${a}–${b}`).join(", ")} s; mouth open ${f.open.map(([a, b]) => `${a}–${b}`).join(", ") || "never"} s`);
console.log("\n| who | line | heard | words | syll | from–to (s) | s | syll/s | at 5 syll/s needs | mouth |");
console.log("|---|---|---|---|---|---|---|---|---|---|");
for (const L of table) console.log(`| ${L.who || ""} | ${L.line} | ${L.heard ?? "—"} | ${L.words} | ${L.syllables} | ${L.from != null ? `${L.from}–${L.to}` : "—"} | ${L.seconds ?? "—"} | ${L.syll_per_s ?? "—"} | ${L.needs_s_at_5} | ${L.mouth.verdict}${L.mouth.face ? ` (face ${L.mouth.face}${L.mouth.covered != null ? `, ${Math.round(L.mouth.covered * 100)}% covered, ${L.mouth.overhang_s} s over` : ""}${L.mouth.windows?.length ? `; windows ${L.mouth.windows.map(([a, b]) => `${a}–${b}`).join(", ")}` : ""})` : ""} |`);
