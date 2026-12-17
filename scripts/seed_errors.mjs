// Seeds one translation error at a time into the English text of every pair and checks whether
// the comparison flags it at that spot. Writes results/seeded_<split>.json.
// Usage: node scripts/seed_errors.mjs dev|holdout [perType]
import fs from "node:fs";
import { compareTexts } from "../src/align.js";
import { extractMentions } from "../src/numbers.js";

const [split, perTypeArg] = process.argv.slice(2);
const PER_TYPE = Number(perTypeArg || 3);
const ids = JSON.parse(fs.readFileSync("data/split.json", "utf8"))[split];
const rows = fs.readFileSync("data/raw/manifest.csv", "utf8").trim().split("\n").slice(1).map((l) => l.split(","));
const fileOf = (pid, lang) => rows.find((r) => r[7] === pid && r[6] === lang)[0].replace(/\.pdf$/, ".txt");

// deterministic random numbers so every run seeds the same errors
let state = 20261217;
const rand = () => ((state = (state * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];

const isDigits = (m) => /\d/.test(m.raw);
const MUTATORS = {
  // 40 -> 60: one digit changed
  digit: {
    ok: (m) => isDigits(m) && m.kind !== "year" && m.kind !== "day",
    make: (m) => {
      const pos = [...m.raw].map((c, i) => (/\d/.test(c) ? i : -1)).filter((i) => i >= 0);
      const i = pick(pos);
      const d = Number(m.raw[i]);
      const nd = (d + 1 + Math.floor(rand() * 8)) % 10;
      return m.raw.slice(0, i) + nd + m.raw.slice(i + 1);
    },
  },
  // 73 -> 37: neighbouring digits swapped
  swap: {
    ok: (m) => isDigits(m) && m.kind !== "year" && /\d\d/.test(m.raw) && /(\d)(?!\1)\d/.test(m.raw),
    make: (m) => {
      const i = [...m.raw].findIndex((c, k) => /\d/.test(c) && /\d/.test(m.raw[k + 1] || "") && c !== m.raw[k + 1]);
      return m.raw.slice(0, i) + m.raw[i + 1] + m.raw[i] + m.raw.slice(i + 2);
    },
  },
  // 13.8 -> 138: decimal point lost
  decimal: {
    ok: (m) => /^\d+\.\d+$/.test(m.raw),
    make: (m) => m.raw.replace(".", ""),
  },
  // billion <-> million
  scale: {
    ok: (m, text) => /^\s*(billion|million)\b/.test(text.slice(m.end_raw)),
    make: null,
    edit: (m, text) => {
      const after = text.slice(m.end_raw);
      const w = after.match(/^\s*(billion|million)/)[1];
      return text.slice(0, m.end_raw) + after.replace(w, w === "billion" ? "million" : "billion");
    },
  },
  // around -> more than, or an added "more than"
  qualifier: {
    ok: (m) => m.kind !== "year" && m.kind !== "day" && m.unit,
    edit: (m, text) => {
      const before = text.slice(0, m.start);
      const swapped = before.replace(/(around|about|approximately|more than|over|almost|nearly|up to|less than)\s+$/i,
        (w) => (/(more than|over)/i.test(w) ? "around " : "more than "));
      return (swapped !== before ? swapped : before + "more than ") + text.slice(m.start);
    },
  },
  // a dash left where the number belongs, as in "um 50% auf - Cent je Aktie"
  placeholder: {
    ok: (m) => isDigits(m) && m.unit && m.kind !== "year",
    make: () => "-",
  },
  // 2028 -> 2027
  year: {
    ok: (m) => m.kind === "year",
    make: (m) => String(Number(m.raw) + (rand() < 0.5 ? -1 : 1)),
  },
};

const results = [];
for (const pid of ids) {
  const de = fs.readFileSync(`data/text/${fileOf(pid, "de")}`, "utf8");
  const en = fs.readFileSync(`data/text/${fileOf(pid, "en")}`, "utf8");
  const base = compareTexts(de, en);
  // only seed into numbers that the clean comparison matched, so a hit is the seeded error and nothing else
  const matched = new Set(base.rows.filter((r) => r.type === "ok" && r.en).map((r) => r.en.start));
  const ens = extractMentions(en, "en").filter((m) => matched.has(m.start)).map((m) => ({ ...m, end_raw: m.start + m.raw.length }));
  for (const [type, mu] of Object.entries(MUTATORS)) {
    const eligible = ens.filter((m) => mu.ok(m, en));
    for (let k = 0; k < Math.min(PER_TYPE, eligible.length); k++) {
      const m = pick(eligible);
      const text = mu.edit ? mu.edit(m, en) : en.slice(0, m.start) + mu.make(m) + en.slice(m.end_raw);
      const r = compareTexts(de, text);
      const shift = text.length - en.length;
      const near = (x) => x >= m.start - 25 && x <= m.end_raw + Math.max(0, shift) + 25;
      const hit = r.flags.filter((f) => (f.en && near(f.en.start)) ||
        (f.de && !f.en && base.rows.some((b) => b.en && b.en.start === m.start && b.de && b.de.start === f.de.start)))
        .concat(r.placeholders.filter((p) => p.lang === "en" && near(p.start)));
      const best = hit.find((f) => f.severity === "high") || hit.find((f) => f.severity === "medium") || hit[0];
      results.push({ pair: pid, type, raw: m.raw, context: m.context.slice(0, 160),
        flagged: Boolean(best), severity: best ? best.severity : null, flag_type: best ? best.type : null });
    }
  }
}
const summary = {};
for (const r of results) {
  const s = (summary[r.type] ||= { seeded: 0, flagged: 0, flagged_medium_or_high: 0 });
  s.seeded++;
  if (r.flagged) s.flagged++;
  if (r.severity === "high" || r.severity === "medium") s.flagged_medium_or_high++;
}
const all = Object.values(summary).reduce((a, s) => ({ seeded: a.seeded + s.seeded, flagged: a.flagged + s.flagged,
  flagged_medium_or_high: a.flagged_medium_or_high + s.flagged_medium_or_high }), { seeded: 0, flagged: 0, flagged_medium_or_high: 0 });
console.table({ ...summary, all });
fs.writeFileSync(`results/seeded_${split}.json`, JSON.stringify({ split, per_type: PER_TYPE, summary, all, results }, null, 1));
for (const r of results.filter((x) => !x.flagged || x.severity === "low")) console.log("MISS", r.pair, r.type, r.raw, "::", r.context.slice(0, 120));
