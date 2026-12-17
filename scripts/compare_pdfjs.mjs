// Checks that the browser's file reading (src/extract.js with the vendored pdf.js) gives the same results
// as the Python extraction the measurements use. Needs the PDFs in data/raw and data/sources/raw.
//   node scripts/compare_pdfjs.mjs   -> results/pdfjs_parity.json
import fs from "node:fs";
import * as pdfjs from "../public/vendor/pdfjs/pdf.min.js";
import { pdfToText, guessLanguage, guessRole } from "../src/extract.js";
import { compareTexts } from "../src/align.js";
import { indexSource, checkSpeech, summary } from "../src/sources.js";
import { sourcesFor } from "./sources_for.mjs";

process.chdir(new URL("..", import.meta.url).pathname);
pdfjs.GlobalWorkerOptions.workerSrc = new URL("../public/vendor/pdfjs/pdf.worker.min.js", import.meta.url).href;
const rows = fs.readFileSync("data/raw/manifest.csv", "utf8").trim().split("\n").slice(1).map((l) => l.split(","));
const split = JSON.parse(fs.readFileSync("data/split.json", "utf8"));
const file = (pid, lang) => rows.find((r) => r[7] === pid && r[6] === lang)[0];
const read = (path, kind) => pdfToText(pdfjs, new Uint8Array(fs.readFileSync(path)), kind);
const pyText = (name) => fs.readFileSync(`data/text/${name.replace(/\.pdf$/, ".txt")}`, "utf8");
const flagKey = (f) => `${f.type}|${f.de?.raw ?? ""}|${f.en?.raw ?? ""}`;

const stage1 = [];
for (const pid of [...split.dev, ...split.holdout]) {
  const de = await read(`data/raw/${file(pid, "de")}`), en = await read(`data/raw/${file(pid, "en")}`);
  const a = compareTexts(pyText(file(pid, "de")), pyText(file(pid, "en"))), b = compareTexts(de, en);
  const ka = a.flags.map(flagKey), kb = b.flags.map(flagKey);
  stage1.push({ pair: pid, roles: [guessRole(de, guessLanguage(de)), guessRole(en, guessLanguage(en))],
    flags_python: ka.length, flags_pdfjs: kb.length,
    only_python: ka.filter((k) => !kb.includes(k)), only_pdfjs: kb.filter((k) => !ka.includes(k)) });
}

const stage2 = [];
for (const pid of split.dev.filter((p) => p.startsWith("mc-"))) {
  const s = sourcesFor(pid)[0];
  const srcJ = await read(`data/sources/raw/${s.file}`, "source");
  const ixJ = indexSource(srcJ, { name: s.file });
  const ixP = indexSource(fs.readFileSync(`data/sources/text/${s.file.replace(/\.pdf$/, ".txt")}`, "utf8"), { name: s.file });
  for (const lang of ["de", "en"]) {
    const a = checkSpeech(pyText(file(pid, lang)), lang, ixP), b = checkSpeech(await read(`data/raw/${file(pid, lang)}`), lang, ixJ);
    const conf = (r) => r.filter((x) => x.status === "abweichung").map((x) => `${x.fig.raw}->${x.source.raw}`);
    stage2.push({ pair: pid, lang, source_role: guessRole(srcJ, guessLanguage(srcJ)), python: summary(a), pdfjs: summary(b), conflicts_python: conf(a), conflicts_pdfjs: conf(b) });
  }
}

const same = stage1.filter((r) => !r.only_python.length && !r.only_pdfjs.length).length;
const out = { note: "Stage 1 flags and stage 2 results on text read by pdf.js in src/extract.js, compared with the pypdf text in data/text.", pairs_same_flags: same, pairs_different: stage1.length - same, stage1, stage2 };
fs.writeFileSync("results/pdfjs_parity.json", JSON.stringify(out, null, 1) + "\n");
console.log(`pairs with the same flags: ${same} of ${stage1.length}`);
for (const r of stage1) if (r.only_python.length || r.only_pdfjs.length) console.log(r.pair, "only python:", r.only_python.join("; "), "| only pdf.js:", r.only_pdfjs.join("; "));
for (const r of stage2) console.log(r.pair, r.lang, r.source_role, JSON.stringify(r.python), JSON.stringify(r.pdfjs), r.conflicts_python.join(","), "|", r.conflicts_pdfjs.join(","));
