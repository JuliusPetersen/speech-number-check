// Reads speech manuscripts and source documents from files, in the browser and in Node.
// PDF text comes from pdf.js (passed in, so this module has no dependency), Word text from the
// document.xml inside the .docx. Nothing leaves the machine.

const L = "A-Za-zÄÖÜäöüß";
const MARKERS = [new RegExp(`(?<=[${L}%”“"’)])([1-9]\\d?)(?=[\\s,.;:)]|$)`, "gm"),
  new RegExp(`(?<=[${L}%”“"’)][.,;:])([1-9]\\d?)(?=\\s|$)`, "gm")];

// pdf.js gives text runs with positions; runs on one baseline form a line. A wide gap becomes two
// spaces, as in the Python extraction, so table columns stay apart.
function pageLines(items) {
  const runs = items.filter((it) => it.str && it.str.trim() !== "" && it.transform)
    .map((it) => ({ s: it.str, x: it.transform[4], y: it.transform[5], w: it.width || 0, h: Math.abs(it.transform[3]) || it.height || 10 }));
  runs.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const r of runs) {
    // a raised footnote mark sits a little above the baseline, so it joins the line it belongs to
    const line = lines.find((l) => Math.abs(l.y - r.y) <= 0.6 * Math.max(l.h, r.h));
    if (line) line.runs.push(r);
    else lines.push({ y: r.y, h: r.h, runs: [r] });
  }
  lines.sort((a, b) => b.y - a.y);
  return lines.map((l) => {
    l.runs.sort((a, b) => a.x - b.x);
    let out = "", end = null;
    for (const r of l.runs) {
      if (end !== null) {
        const gap = r.x - end;
        if (gap > 1.5 * l.h) out += "  ";
        else if (gap > 0.15 * l.h && !/\s$/.test(out) && !/^\s/.test(r.s)) out += " ";
      }
      out += r.s;
      end = r.x + r.w;
    }
    return { text: out.replace(/[ \t]+$/, ""), y: l.y, h: l.h };
  });
}

// speech pages: page numbers, contents lines and footnotes go, as in scripts/extract_text.py
// running heads and feet ("Deutsche Bank Hauptversammlung 2022", "Redetext ... vorab veröffentlicht am 11. Mai 2022 2")
// repeat on most pages, often with the page number in them
// some PDFs place every letter of the running head on its own ("C hristian S ewing"), so spaces and digits are ignored
const norm = (t) => t.replace(/[\d\s]+/g, "");
function repeatedLines(pages) {
  if (pages.length < 3) return new Set();
  const count = new Map();
  for (const lines of pages) for (const k of new Set(lines.map((l) => norm(l.text)))) count.set(k, (count.get(k) || 0) + 1);
  return new Set([...count].filter(([k, n]) => k && n >= Math.max(3, 0.5 * pages.length)).map(([k]) => k));
}

// a paragraph starts where the gap to the line above is clearly wider than the page's usual line spacing
function lineGap(lines) {
  const gaps = [];
  for (let i = 1; i < lines.length; i++) gaps.push(lines[i - 1].y - lines[i].y);
  gaps.sort((a, b) => a - b);
  return gaps.length ? gaps[Math.floor(gaps.length / 2)] : 0;
}

function cleanSpeechPage(lines, repeated = new Set()) {
  const usual = lineGap(lines);
  const kept = lines.filter((l) => !repeated.has(norm(l.text)) && !/^\s*\d{1,3}\s*$/.test(l.text) && !/\.{5,}|…{3,}/.test(l.text));
  const body = kept.map((l) => l.text).join("\n");
  const markers = new Set();
  for (const rx of MARKERS) for (const m of body.matchAll(rx)) markers.add(m[1]);
  const out = [], found = new Set();
  let inNote = false;
  for (const l of kept) {
    const m = l.text.match(/^\s*([1-9]\d?)\s+[A-ZÄÖÜ„“"]/);
    if (m && markers.has(m[1])) { inNote = true; found.add(m[1]); }
    if (!inNote) out.push(l);
  }
  let text = out.map((l, i) => (i && usual && out[i - 1].y - l.y > 1.3 * usual ? "\n" : "") + l.text).join("\n");
  for (const mk of found) {
    text = text.replace(new RegExp(`(?<=[${L}%”“"’)])${mk}(?=[\\s,.;:)]|$)`, "gm"), "");
    text = text.replace(new RegExp(`(?<=[${L}%”“"’)][.,;:])${mk}(?=\\s|$)`, "gm"), "");
  }
  return text;
}

// a hyphen at a line end joins a split word, but stays before a capital ("Aufwand-Ertrag-Relation")
function tidy(t) {
  return t.replace(/(\p{L})-\n(\p{L})/gu, (m, a, b) => (b === b.toLowerCase() ? a + b : a + "-" + b))
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n");
}

// the lines of every page, read once; assemble() turns them into text for either role
export async function pdfPages(pdfjs, data) {
  const task = pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 });
  try {
    const doc = await task.promise;
    const all = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      all.push(pageLines((await page.getTextContent()).items));
      page.cleanup();
    }
    return all;
  } finally {
    await task.destroy();
  }
}

// kind "speech": one running text. kind "source": pages kept apart by a form feed, so the check can
// name the page.
export function assemble(all, kind = "speech") {
  if (kind === "source") return all.map((lines) => tidy(lines.map((l) => l.text.trim()).join("\n")).trim()).join("\f") + "\n";
  const repeated = repeatedLines(all);
  let t = tidy(all.map((lines) => cleanSpeechPage(lines, repeated)).join("\n"));
  // a number split after its first digit ("6 3%")
  t = t.replace(/(?<![\d.,])\b(\d) (\d{1,3})(?=%| [A-Za-zÄÖÜäöü])/g, "$1$2");
  return t.trim() + "\n";
}

export async function pdfToText(pdfjs, data, kind = "speech") {
  return assemble(await pdfPages(pdfjs, data), kind);
}

// .docx is a zip file; its text sits in word/document.xml, usually deflated
const MAX_XML = 50 * 1024 * 1024;
// errors meant for the reader carry user: true, so the page can show them as they are
const fail = (msg) => Object.assign(new Error(msg), { user: true });
async function unzipEntry(buf, name) {
  const b = new Uint8Array(buf), v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw fail("keine gültige Word-Datei");
  let p = v.getUint32(eocd + 16, true);
  const count = v.getUint16(eocd + 10, true);
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), full = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true), extraLen = v.getUint16(p + 30, true), commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const entry = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen));
    if (entry === name) {
      if (full > MAX_XML) throw fail("der Text der Word-Datei ist zu groß");
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const raw = b.subarray(start, start + size);
      if (method === 0) return new TextDecoder().decode(raw);
      if (method !== 8) throw fail("die Word-Datei ist ungewöhnlich gepackt");
      const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      const out = await new Response(stream).arrayBuffer();
      if (out.byteLength > MAX_XML) throw fail("der Text der Word-Datei ist zu groß");
      return new TextDecoder().decode(out);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  throw fail("in der Word-Datei fehlt der Text");
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescape = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) =>
  e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e] ?? m);

// Word paragraphs become paragraphs. With tracked changes the text reads as if all changes were
// accepted: deleted runs keep their text in w:delText, which is not read, and moved-away text is dropped.
// Paragraph and run properties go first, since they hold tab stops and self-closing change marks.
export async function docxToText(buf) {
  let xml = await unzipEntry(buf, "word/document.xml");
  xml = xml.replace(/<w:pPr\b[^>]*(?<!\/)>[\s\S]*?<\/w:pPr>/g, "").replace(/<w:rPr\b[^>]*(?<!\/)>[\s\S]*?<\/w:rPr>/g, "")
    .replace(/<mc:Fallback\b[^>]*(?<!\/)>[\s\S]*?<\/mc:Fallback>/g, "")
    .replace(/<w:moveFrom\b[^>]*(?<!\/)>[\s\S]*?<\/w:moveFrom>/g, "");
  const paras = [];
  for (const p of xml.matchAll(/<w:p\b[^>]*(?<!\/)>([\s\S]*?)<\/w:p>/g)) {
    let t = "";
    for (const m of p[1].matchAll(/<w:t(?:\s[^>]*)?(?<!\/)>([\s\S]*?)<\/w:t>|<w:(tab|br|cr|noBreakHyphen)\b[^>]*\/>/g)) {
      if (m[1] !== undefined) t += unescape(m[1]);
      else if (m[2] === "tab") t += "\t";
      else if (m[2] === "noBreakHyphen") t += "-";
      else t += "\n";
    }
    paras.push(t);
  }
  return paras.join("\n\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

// which file is what: German or English, speech or published source
const DE_WORDS = /(?<![\p{L}])(?:und|der|die|das|wir|nicht|mit|für|ist|auf)(?![\p{L}])/giu;
const EN_WORDS = /(?<![\p{L}])(?:and|the|of|we|not|with|for|is|on|our)(?![\p{L}])/giu;
export function guessLanguage(text) {
  const t = text.slice(0, 20000);
  return (t.match(DE_WORDS) || []).length >= (t.match(EN_WORDS) || []).length ? "de" : "en";
}
export function guessRole(text, lang) {
  const head = text.slice(0, 4000);
  const source = /Media Release|Press Release|Presse-?Information|Annual Report|Geschäftsbericht|Financial Data Supplement|Earnings Report/i.test(head)
    && !/Check against delivery|Es gilt das gesprochene Wort|Speech|Rede (?:von|bei|zur)/i.test(head);
  return source ? "src" : lang;
}
