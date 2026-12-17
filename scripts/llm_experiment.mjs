// Two small experiments with a language model through the local proxy (proxy/, `wrangler dev --port 8847`).
// A: the model as a filter. It sees each medium/high flag of the rules with both passages and says
//    whether the figure means the same. Measured against the hand labels in results/labels_flags.csv.
// B: the model alone. It gets a German and an English passage, some with one seeded error, some clean,
//    and must list every figure that differs. Same error types as scripts/seed_errors.mjs.
// Answers are cached in .cache/llm so a rerun costs nothing. Writes results/llm_experiment.json.
// Usage: node scripts/llm_experiment.mjs [model]
import fs from "node:fs";
import crypto from "node:crypto";
import { compareTexts } from "../src/align.js";

const MODEL = process.argv[2] || "llama-3.3-70b";
// prompt variant for A: 1 names only the two figures, 2 also passes the exact wording and how the rules read it
const VARIANT = Number(process.env.VARIANT || 1);
const URL = "http://localhost:8847/chat";
const split = JSON.parse(fs.readFileSync("data/split.json", "utf8"));
const rows = fs.readFileSync("data/raw/manifest.csv", "utf8").trim().split("\n").slice(1).map((l) => l.split(","));
const fileOf = (pid, lang) => rows.find((r) => r[7] === pid && r[6] === lang)[0].replace(/\.pdf$/, ".txt");
const text = (pid, lang) => fs.readFileSync(`data/text/${fileOf(pid, lang)}`, "utf8");
const win = (t, pos, r = 450) => t.slice(Math.max(0, pos - r), pos + r).replace(/\s+/g, " ").trim();

fs.mkdirSync(".cache/llm", { recursive: true });
let neurons = 0;
async function ask(system, user, maxTokens = 300) {
  const key = crypto.createHash("sha256").update(MODEL + system + user).digest("hex").slice(0, 24);
  const file = `.cache/llm/${key}.json`;
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8")).text;
  const res = await fetch(URL, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: MODEL, max_tokens: MODEL.includes("gpt-oss") ? maxTokens + 700 : maxTokens,
      messages: [{ role: "system", content: system }, { role: "user", content: user }] }) });
  const out = await res.json();
  if (!res.ok || out.error) throw new Error(out.error || res.status);
  neurons += (out.usage && out.usage.neurons) || 0;
  fs.writeFileSync(file, JSON.stringify(out));
  return out.text;
}
const json = (s) => { try { return JSON.parse(s.slice(s.indexOf("{"), s.lastIndexOf("}") + 1)); } catch { return null; } };

const SYSTEM = "You check English translations of German speeches by bank executives. You are precise about figures and answer with JSON only.";

// ---------- A: the model as a filter on the rule flags ----------
const labels = fs.readFileSync("results/labels_flags.csv", "utf8").trim().split("\n").slice(1)
  .map((l) => l.match(/("[^"]*"|[^,]*)(,|$)/g).map((c) => c.replace(/,$/, "").replace(/^"|"$/g, "")))
  .map(([sp, pair, type, de, en, label]) => ({ sp, pair, type, de, en, label }));

const QW = { approx: "around", above: "more than", almost: "almost", atleast: "at least", upto: "up to", below: "less than" };
function reading(m) { return [QW[m.qualifier] || "(no precision word)", m.raw, m.unit || ""].join(" ").trim(); }
const flagCases = [];
for (const sp of ["dev", "holdout"]) {
  for (const pid of split[sp]) {
    const de = text(pid, "de"), en = text(pid, "en");
    const r = compareTexts(de, en);
    for (const f of r.flags.filter((x) => x.severity !== "low")) {
      const lab = labels.find((l) => l.sp === sp && l.pair === pid && l.type === f.type &&
        l.de === (f.de ? f.de.raw : "") && l.en === (f.en ? f.en.raw : ""));
      const deAt = f.de ? f.de.start : Math.round((f.en.start / en.length) * de.length);
      const enAt = f.en ? f.en.start : Math.round((f.de.start / de.length) * en.length);
      const wording = (t, m) => t.slice(Math.max(0, m.start - 35), m.start + m.raw.length + 25).replace(/\s+/g, " ");
      flagCases.push({ sp, pair: pid, type: f.type, de: f.de && f.de.raw, en: f.en && f.en.raw,
        deWords: f.de && wording(de, f.de), enWords: f.en && wording(en, f.en), deRead: f.de && reading(f.de), enRead: f.en && reading(f.en),
        label: lab ? lab.label : "unlabelled", dePassage: win(de, deAt, f.de ? 350 : 700), enPassage: win(en, enAt, f.en ? 350 : 700) });
    }
  }
}


async function filterTwo(c) {
  const side = (lang, w, r) => `${lang} wording: "...${w}..." (the rules read: ${r})`;
  const what = [c.de ? side("German", c.deWords, c.deRead) : "German: no matching figure found nearby",
    c.en ? side("English", c.enWords, c.enRead) : "English: no matching figure found nearby"].join("\n");
  const user = `German passage:\n<<<${c.dePassage}>>>\n\nEnglish passage:\n<<<${c.enPassage}>>>\n\n` +
    `An automatic check flagged this figure:\n${what}\n\n` +
    `Does the English translation change what the German says about this figure? It is "different" if the value, scale or unit changed, or if a precision word was added, dropped or changed (rund 12 Prozent -> 12 percent is different; 12 Prozent -> about 12 percent is different). ` +
    `It is "same" if the meaning is kept: a paraphrase (zwei von zehn = 20 percent), a synonym (mehr als 3 Milliarden -> over 3 billion), German "über" meaning "of" (Kredite über 5 Milliarden = loans of 5 billion), or a figure that is only repeated or added as background in one language.\n` +
    `Answer with JSON only: {"verdict": "same" or "different", "why": "at most 20 words"}`;
  const a = json(await ask(SYSTEM, user, 120));
  return { ...c, verdict: a ? a.verdict : "unparsed", why: a ? a.why : "" };
}

async function filterOne(c) {
  const what = c.de && c.en ? `German "${c.de}" and English "${c.en}"` : c.de ? `German "${c.de}", which has no counterpart in the English passage` : `English "${c.en}", which has no counterpart in the German passage`;
  const user = `German passage:\n<<<${c.dePassage}>>>\n\nEnglish passage:\n<<<${c.enPassage}>>>\n\n` +
    `An automatic check flagged ${what}.\nDoes the English passage say the same as the German one about this figure: same value, scale and unit, and the same precision words (rund = around, mehr als = more than, über can mean more than or simply of, fast or knapp = almost, mindestens = at least)? ` +
    `A paraphrase that keeps the meaning counts as the same (drei von fünf = 60 percent; eineinhalb Jahrzehnte = 15 years; 2,4 Prozentpunkte = 240 basis points). A figure that is only repeated, or only added as background in one language, counts as the same.\n` +
    `Answer with JSON only: {"verdict": "same" or "different", "why": "at most 20 words"}`;
  const a = json(await ask(SYSTEM, user, 120));
  return { ...c, verdict: a ? a.verdict : "unparsed", why: a ? a.why : "" };
}

// ---------- B: the model alone on seeded errors ----------
let state = 20261218;
const rand = () => ((state = (state * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const MUT = {
  digit: (m, en) => { const i = [...m.raw].findLastIndex((c) => /\d/.test(c)); const d = (Number(m.raw[i]) + 3) % 10;
    const raw = m.raw.slice(0, i) + d + m.raw.slice(i + 1); return { t: en.slice(0, m.start) + raw + en.slice(m.start + m.raw.length), mark: raw }; },
  decimal: (m, en) => ({ t: en.slice(0, m.start) + m.raw.replace(".", "") + en.slice(m.start + m.raw.length), mark: m.raw.replace(".", "") }),
  scale: (m, en) => { const after = en.slice(m.start + m.raw.length); const w = after.match(/^\s*(billion|million)/)[1];
    return { t: en.slice(0, m.start + m.raw.length) + after.replace(w, w === "billion" ? "million" : "billion"), mark: m.raw }; },
  qualifier: (m, en) => { const before = en.slice(0, m.start);
    const sw = before.replace(/(around|about|approximately|more than|over|almost|nearly)\s+$/i, (w) => (/(more than|over)/i.test(w) ? "around " : "more than "));
    return { t: (sw !== before ? sw : before + "more than ") + en.slice(m.start), mark: m.raw }; },
};
const OK = {
  digit: (m) => /\d/.test(m.raw) && m.kind === "number",
  decimal: (m) => /^\d+\.\d+$/.test(m.raw),
  scale: (m, en) => /^\s*(billion|million)\b/.test(en.slice(m.start + m.raw.length)),
  qualifier: (m) => m.kind === "number" && m.unit,
};
const seedCases = [];
const allPairs = [...split.dev, ...split.holdout];
for (const type of [...Object.keys(MUT), "clean"]) {
  const n = type === "clean" ? 20 : 10;
  let guard = 0;
  while (seedCases.filter((c) => c.type === type).length < n && guard++ < 500) {
    const pid = pick(allPairs);
    const de = text(pid, "de"), en = text(pid, "en");
    const r = compareTexts(de, en);
    const ok = r.rows.filter((x) => x.type === "ok" && x.de && x.en);
    const row = pick(ok);
    if (!row) continue;
    const m = row.en;
    // keep away from passages where the rules already see a difference, so the seeded error is the only one
    const busy = r.flags.some((f) => f.severity !== "low" && f.en && Math.abs(f.en.start - m.start) < 500);
    if (busy) continue;
    if (type !== "clean" && !OK[type](m, en)) continue;
    const mut = type === "clean" ? { t: en, mark: null } : MUT[type](m, en);
    seedCases.push({ type, pair: pid, raw: m.raw, mark: mut.mark, dePassage: win(de, row.de.start), enPassage: win(mut.t, m.start) });
  }
}

async function aloneOne(c) {
  const user = `German original:\n<<<${c.dePassage}>>>\n\nEnglish translation:\n<<<${c.enPassage}>>>\n\n` +
    `The passages are cut from longer texts, so the first and last sentence may not match. List every figure where the English translation does not say the same as the German: a different value, scale (million, billion, trillion) or unit, or different precision words (around, more than, almost, at least). Ignore paraphrases that keep the meaning.\n` +
    `Answer with JSON only: {"differences": [{"german": "figure with its words", "english": "figure with its words"}]}. Use an empty list if there is none.`;
  const a = json(await ask(SYSTEM, user, 300));
  const diffs = a && Array.isArray(a.differences) ? a.differences : [];
  const hit = c.mark !== null && diffs.some((d) => String(d.english || "").includes(c.mark) || String(d.english || "").replace(/,/g, "").includes(c.mark));
  return { ...c, parsed: Boolean(a), differences: diffs, found: hit, any: diffs.length > 0 };
}

async function pool(items, fn, k = 4) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: k }, async () => { while (i < items.length) { const j = i++; out[j] = await fn(items[j]); } }));
  return out;
}

const A = await pool(flagCases, VARIANT === 2 ? filterTwo : filterOne);
const B = VARIANT === 2 ? [] : await pool(seedCases, aloneOne);

const sumA = {};
for (const c of A) {
  const s = (sumA[c.label] ||= { flags: 0, kept: 0 });
  s.flags++;
  if (c.verdict !== "same") s.kept++;
}
const sumB = {};
for (const c of B) {
  const s = (sumB[c.type] ||= { cases: 0, found: 0, reported_any: 0 });
  s.cases++;
  if (c.found) s.found++;
  if (c.any) s.reported_any++;
}
console.log("A: model as filter (kept = model says different)");
console.table(sumA);
console.log("B: model alone (found = seeded error named; reported_any = any difference listed)");
console.table(sumB);
console.log("neurons used this run:", Math.round(neurons));
// passages stay out of the saved file: they are long quotes from the speeches
const strip = (cs) => cs.map(({ dePassage, enPassage, ...rest }) => rest);
fs.writeFileSync(VARIANT === 2 ? `results/llm_filter_v2_${MODEL}.json` : "results/llm_experiment.json", JSON.stringify({ model: MODEL, filter: { summary: sumA, cases: strip(A) }, alone: { summary: sumB, cases: strip(B) } }, null, 1));
for (const c of A.filter((x) => (x.label === "real") === (x.verdict === "same"))) console.log("A-MISS", c.label, c.pair, c.de, c.en, c.verdict, "::", c.why);
