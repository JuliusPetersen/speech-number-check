// Stage 2: checks every figure of every speech against the bank's own publications that were out
// before the speech, and writes results/sources_<split>.json.
// Usage: node scripts/run_sources.mjs dev|holdout|all [pair_id]
import fs from "node:fs";
import { indexSource, checkSpeech, summary } from "../src/sources.js";

import { csv, sourcesFor } from "./sources_for.mjs";

const speeches = csv("data/raw/manifest.csv").filter((r) => r.pair_id);

const cache = new Map();
function indexOf(list) {
  const key = list.map((s) => s.file).join("|");
  if (!cache.has(key)) {
    const idx = [];
    for (const s of list) {
      const txt = fs.readFileSync(`data/sources/text/${s.file.replace(/\.pdf$/i, ".txt")}`, "utf8");
      idx.push(...indexSource(txt, { lang: "en", name: s.file, quarterly: s.type === "q1_release", big: /annual_report|compensation_report/.test(s.type) }));
    }
    cache.set(key, idx);
  }
  return cache.get(key);
}

const [split = "all", only] = process.argv.slice(2);
const splits = JSON.parse(fs.readFileSync("data/split.json", "utf8"));
const ids = split === "all" ? [...splits.dev, ...splits.holdout] : splits[split];
const out = [];
for (const pid of ids) {
  if (only && pid !== only) continue;
  const list = sourcesFor(pid);
  const idx = indexOf(list);
  const row = { pair: pid, sources: list.map((s) => s.file), languages: {} };
  for (const lang of ["de", "en"]) {
    const sp = speeches.find((r) => r.pair_id === pid && r.language === lang);
    const text = fs.readFileSync(`data/text/${sp.file.replace(/\.pdf$/, ".txt")}`, "utf8");
    const res = checkSpeech(text, lang, idx);
    row.languages[lang] = {
      counts: summary(res),
      items: res.map((r) => ({ status: r.status, how: r.how, raw: r.fig.raw, total: r.fig.total, unit: r.fig.unit,
        q: r.fig.qualifier, ctx: r.fig.clause.slice(0, 120),
        source: r.source && { doc: r.source.doc, page: r.source.page, raw: r.source.raw, total: r.source.total, ctx: r.source.clause.slice(0, 120) } })),
    };
  }
  const c = (l) => Object.entries(row.languages[l].counts).map(([k, v]) => `${k} ${v}`).join(", ");
  console.log(`${pid} (${list.length} sources) de: ${c("de")} | en: ${c("en")}`);
  out.push(row);
}
fs.mkdirSync("results", { recursive: true });
if (!only) fs.writeFileSync(`results/sources_${split}.json`, JSON.stringify(out, null, 1));
