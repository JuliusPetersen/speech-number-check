// Runs the check on every DE/EN pair of a split and writes results/<split>_flags.json.
// Usage: node scripts/run_pairs.mjs dev|holdout [pair_id]
import fs from "node:fs";
import { compareTexts } from "../src/align.js";

const [split, only] = process.argv.slice(2);
const ids = JSON.parse(fs.readFileSync("data/split.json", "utf8"))[split];
const rows = fs.readFileSync("data/raw/manifest.csv", "utf8").trim().split("\n").slice(1).map((l) => l.split(","));
const fileOf = (pid, lang) => rows.find((r) => r[7] === pid && r[6] === lang)[0].replace(/\.pdf$/, ".txt");
const out = [];
for (const pid of ids) {
  if (only && pid !== only) continue;
  const de = fs.readFileSync(`data/text/${fileOf(pid, "de")}`, "utf8");
  const en = fs.readFileSync(`data/text/${fileOf(pid, "en")}`, "utf8");
  const r = compareTexts(de, en);
  const by = {};
  for (const f of r.flags) by[f.type] = (by[f.type] || 0) + 1;
  console.log(`${pid}: de ${r.de.length}, en ${r.en.length}, flags ${r.flags.length}`, JSON.stringify(by));
  if (r.placeholders.length) console.log("  placeholders:", r.placeholders.map((p) => `${p.lang}: ${p.context}`));
  out.push({ pair: pid, de_count: r.de.length, en_count: r.en.length, placeholders: r.placeholders, flags: r.flags.map((f) => ({
    type: f.type, severity: f.severity,
    de: f.de && { raw: f.de.raw, total: f.de.total, unit: f.de.unit, q: f.de.qualifier, ctx: f.de.context },
    en: f.en && { raw: f.en.raw, total: f.en.total, unit: f.en.unit, q: f.en.qualifier, ctx: f.en.context } })) });
}
fs.mkdirSync("results", { recursive: true });
if (!only) fs.writeFileSync(`results/${split}_flags.json`, JSON.stringify(out, null, 1));
