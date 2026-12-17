// Seeded-error test for Stage 2. Takes every figure the source check confirms ("belegt"), puts a
// typical drafting error into it, and checks the figure again. An error in the German draft usually
// travels into the English version too, so Stage 1 (German against English) cannot see it; this
// test measures whether the source check does.
// Usage: node scripts/seed_sources.mjs dev|holdout|all
import fs from "node:fs";
import { indexSource, speechFigures, checkFigure, figureAt } from "../src/sources.js";

import { csv, sourcesFor } from "./sources_for.mjs";

const speeches = csv("data/raw/manifest.csv");

// the same kinds of error as the Stage 1 test: last digit off by one, two digits swapped, wrong scale
function mutations(f) {
  const out = [];
  const digits = [...f.raw].map((c, i) => (/\d/.test(c) ? i : -1)).filter((i) => i >= 0);
  if (!digits.length) return out;
  const last = digits[digits.length - 1];
  const d = Number(f.raw[last]);
  out.push({ kind: "digit", raw: f.raw.slice(0, last) + String(d === 9 ? 8 : d + 1) + f.raw.slice(last + 1) });
  if (digits.length >= 2) {
    const [i, j] = digits.slice(-2);
    if (f.raw[i] !== f.raw[j]) {
      const r = [...f.raw]; [r[i], r[j]] = [r[j], r[i]];
      if (r[digits[0]] !== "0") out.push({ kind: "swap", raw: r.join("") });
    }
  }
  return out;
}
const SCALE_SWAP = { de: [["Milliarden", "Millionen"], ["Milliarde", "Million"], ["Millionen", "Milliarden"]],
  en: [["billion", "million"], ["million", "billion"]] };

const [split = "all", only] = process.argv.slice(2);
const splits = JSON.parse(fs.readFileSync("data/split.json", "utf8"));
const ids = split === "all" ? [...splits.dev, ...splits.holdout] : splits[split];
const tally = {}, byEvent = {}, examples = [];
const add = (kind, outcome, ev) => {
  for (const [t, k] of [[tally, kind], [byEvent, ev]]) { t[k] ??= { n: 0, abweichung: 0, flagged: 0, missed: 0 }; t[k].n++; t[k][outcome]++; }
};
for (const pid of ids) {
  if (only && !only.split(",").includes(pid)) continue;
  const idx = [];
  for (const s of sourcesFor(pid)) idx.push(...indexSource(fs.readFileSync(`data/sources/text/${s.file.replace(/\.pdf$/i, ".txt")}`, "utf8"), { name: s.file, quarterly: s.type === "q1_release", big: /annual_report|compensation_report/.test(s.type) }));
  for (const lang of ["de", "en"]) {
    const sp = speeches.find((r) => r.pair_id === pid && r.language === lang);
    const text = fs.readFileSync(`data/text/${sp.file.replace(/\.pdf$/, ".txt")}`, "utf8");
    const figs = speechFigures(text, lang);
    for (const f of figs) {
      if (checkFigure(f, idx).status !== "belegt") continue;
      const variants = mutations(f).map((m) => ({ ...m, text: text.slice(0, f.start) + m.raw + text.slice(f.start + f.raw.length) }));
      const after = text.slice(f.start + f.raw.length, f.start + f.raw.length + 14);
      for (const [a, b] of SCALE_SWAP[lang]) {
        const k = after.indexOf(a);
        if (k >= 0 && k <= 2) { const at = f.start + f.raw.length + k; variants.push({ kind: "scale", raw: f.raw, text: text.slice(0, at) + b + text.slice(at + a.length) }); break; }
      }
      for (const v of variants) {
        const g = figureAt(v.text, lang, f.start);
        if (!g) continue;
        const r = checkFigure(g, idx);
        const outcome = r.status === "belegt" ? "missed" : r.status === "abweichung" ? "abweichung" : "flagged";
        add(v.kind, outcome, pid.startsWith("mc-") ? "media_conference" : "agm");
        if (outcome === "missed" && examples.length < 400) examples.push({ pair: pid, lang, kind: v.kind, from: f.raw, to: v.raw, ctx: g.clause.slice(0, 120), matched: r.source && `${r.source.doc} p${r.source.page}: ${r.source.clause.slice(0, 120)}` });
      }
    }
  }
  console.log(pid, JSON.stringify(tally));
}
const all = Object.values(tally).reduce((a, t) => ({ n: a.n + t.n, abweichung: a.abweichung + t.abweichung, flagged: a.flagged + t.flagged, missed: a.missed + t.missed }), { n: 0, abweichung: 0, flagged: 0, missed: 0 });
console.log("total", JSON.stringify(all));
fs.writeFileSync(only ? (process.env.OUT || "/dev/null") : `results/seeded_sources_${split}.json`, JSON.stringify({ split, tally, by_event: byEvent, total: all, missed_examples: examples }, null, 1));
