// Finds every number in a German or English speech text and turns it into a
// comparable value: 2 Milliarden Euro and €2 billion both become 2e9 EUR.
// Runs in the browser and in Node, no dependencies.

const SCALE = {
  de: [
    [/^(?:Billionen|Billion)\b/, 1e12],
    [/^(?:Milliarden|Milliarde|Mrd\.?)(?=\s|$|[,;:)])/, 1e9],
    [/^(?:Millionen|Million|Mio\.?)(?=\s|$|[,;:)])/, 1e6],
    [/^(?:Tausend|Tsd\.?)(?=\s|$|[,;:)])/, 1e3],
  ],
  en: [
    [/^(?:trillion|tn)\b/, 1e12],
    [/^(?:billion|bn)\b/, 1e9],
    [/^(?:million|mn|m)\b/, 1e6],
    [/^(?:thousand)\b/, 1e3],
  ],
};

// unit words after the number (after an optional scale word)
const UNIT_AFTER = {
  de: [
    [/^(?:Prozentpunkte[n]?|Prozentpunkt)\b/, "pp"],
    [/^(?:Prozent|%)/, "%"],
    [/^(?:Basispunkte[n]?|Basispunkt|bp|bps)\b/, "bp"],
    [/^(?:Euro|EUR|€)/, "EUR"],
    [/^(?:US-Dollar|Dollar|USD|\$)/, "USD"],
  ],
  en: [
    [/^(?:percentage points?|pp)\b/, "pp"],
    [/^(?:percent|per cent|%)/, "%"],
    [/^(?:basis points?|bps|bp)\b/, "bp"],
    [/^(?:euros?|EUR|€)/, "EUR"],
    [/^(?:US dollars?|dollars?|USD|\$)/, "USD"],
  ],
};
const UNIT_BEFORE = [
  [/(?:€|EUR|Euro)\s?$/, "EUR"],
  [/(?:US\$|\$|USD)\s?$/, "USD"],
];

// qualifiers, grouped by meaning so "rund" and "around" compare as equal
const B = "(?<![\\p{L}])"; // word start that also works for umlauts (\\b does not)
const q = (words) => new RegExp(`${B}(?:${words})\\s+$`, "iu");
// order matters: the first match wins, so longer phrases come before the words they contain
const QUALIFIERS = {
  de: [
    [q("knapp unterhalb von|knapp unter|knapp|fast|beinahe|nahezu"), "almost"],
    [q("bis zu"), "upto"],
    [q("weniger als|unterhalb von|unter"), "below"],
    [q("mindestens"), "atleast"],
    [q("mehr als|oberhalb von|deutlich über|etwas über|weit über|gut|über"), "above"],
    [q("rund|etwa|ungefähr|circa|ca\\.|annähernd|um die"), "approx"],
  ],
  en: [
    [q("almost|nearly|just under|just below|close to|a little under|slightly under|slightly below"), "almost"],
    [q("up to"), "upto"],
    [q("less than|fewer than|under|below"), "below"],
    [q("at least|no less than"), "atleast"],
    [q("more than|greater than|well over|well above|in excess of|upwards of|a little over|just over|slightly over|a good|a little more than|over|above"), "above"],
    [q("around|about|approximately|roughly|some|circa|c\\."), "approx"],
  ],
};
// "über fünf Jahre" and "over five years" describe a period, not "more than"
const OF_BEFORE = /(?:rückkauf|rückkaufs|programm|programms|anleihe|kredit|kredite|auftrag|aufträge|vertrag|verträge|vergleich|zahlung|zahlungen|summe|volumen|betrag|scheck|zusage|investition|investitionen|anleihen)\s+über $/iu;
const PERIOD_AFTER = /^(?:years?|months?|decades?|Jahre[n]?|Monate[n]?|Jahrzehnte[n]?)\b/iu;

const WORDS = {
  de: { zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, zwölf: 12,
    zwanzig: 20, dreißig: 30, vierzig: 40, fünfzig: 50 },
  en: { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
    twenty: 20, thirty: 30, forty: 40, fifty: 50, twice: 2 },
};

// numbers that are names, not quantities: Tier 1, CET1, Q1, G20, Covid-19, Basel 3
const NAME_BEFORE = /(?:\b(?:Tier|Level|Säule|Pillar|Basel|Stufe|Phase|Artikel|Article|Art\.|§|Nr\.|No\.|Top)\s*|[A-Za-zÄÖÜäöü]-?)$/;
const MONTHS = /^\.?\s*(?:Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember|January|February|March|May|June|July|October|December)\b/;

const DIGITS = /\d{1,3}(?:[.,\u00a0\u202f]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/g;

export function parseDigits(raw, lang) {
  let s = raw.replace(/[\u00a0\u202f ]/g, "");
  const thou = lang === "de" ? "." : ",";
  const dec = lang === "de" ? "," : ".";
  // a single separator followed by exactly three digits is a thousands separator
  const groups = s.split(thou);
  if (groups.length > 1 && groups.slice(1).every((g) => /^\d{3}(?:[.,]\d+)?$/.test(g))) s = groups.join("");
  // the other language's style (e.g. "1,500" in a German text) stays ambiguous; read it in the text's language
  s = s.replace(dec, ".");
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

function matchStart(list, text) {
  for (const [re, val] of list) {
    const m = text.match(re);
    if (m) return { val, len: m[0].length };
  }
  return null;
}

function contextOf(text, start, end) {
  const a = Math.max(0, text.lastIndexOf(" ", Math.max(0, start - 70)));
  const b = text.indexOf(" ", Math.min(text.length, end + 70));
  return text.slice(a, b === -1 ? text.length : b).replace(/\s+/g, " ").trim();
}

export function extractMentions(text, lang) {
  const t = text.replace(/\r/g, "");
  const out = [];
  const take = (start, end, value, raw) => {
    const before = t.slice(Math.max(0, start - 40), start).replace(/\s+/g, " ");
    let after = t.slice(end, end + 80).replace(/\s+/g, " ").replace(/^ /, "");
    let consumed = t.slice(end).match(/^\s*/)[0].length;
    let scale = 1;
    const sc = matchStart(SCALE[lang], after);
    if (sc) {
      scale = sc.val;
      consumed += sc.len;
      consumed += t.slice(end + consumed).match(/^\s*/)[0].length;
      after = after.slice(sc.len).replace(/^ /, "");
    }
    let unit = null;
    const u = matchStart(UNIT_AFTER[lang], after.replace(/^(?:more|further|additional|weitere) /iu, ""));
    if (u) unit = u.val;
    if (!unit) for (const [re, val] of UNIT_BEFORE) if (re.test(before)) unit = val;
    let qualifier = null;
    const qbefore = before.replace(/(?:€|EUR|US\$|\$|USD)\s?$/, "").replace(/(?:weitere|weiteren|zusätzliche|further|additional|another) $/iu, "");
    for (const [re, val] of QUALIFIERS[lang]) if (re.test(qbefore)) { qualifier = val; break; }
    if (qualifier === "above" && /(?:über|over) $/iu.test(qbefore)) {
      // "über fünf Jahre" / "over five years" is a period; "Aktienrückkauf über 1 Milliarde Euro" is "of";
      // "über 2,5 Milliarden Euro hinaus" is "beyond"; "Wertschöpfung über drei Hebel" is "via"
      if (PERIOD_AFTER.test(after) || OF_BEFORE.test(qbefore) || /^[^.;:!?]{0,60}?\bhinaus\b/u.test(after)) qualifier = null;
    }
    let kind = "number";
    if (!unit && scale === 1 && Number.isInteger(value) && value >= 1900 && value <= 2100 && !/[.,]/.test(raw)) kind = "year";
    if (MONTHS.test(t.slice(end, end + 12)) && value <= 31) kind = "day";
    if (/^\.\s*(?:Jahrhundert|Mal|Platz|Stelle)\b/u.test(t.slice(end, end + 16))) kind = "day"; // ordinals
    if (kind === "year" || kind === "day") qualifier = null;
    out.push({ raw, value, scale, total: value * scale, unit, qualifier, kind, start, end: end + consumed,
      context: contextOf(t, start, end), lang });
  };

  for (const m of t.matchAll(DIGITS)) {
    const start = m.index;
    const end = start + m[0].length;
    const prev = t.slice(Math.max(0, start - 12), start);
    if (NAME_BEFORE.test(prev)) continue;
    if (/[A-Za-zÄÖÜäöüß]/.test(t[end] || "") && !/^(?:bn|m|tn|pp|bps|bp)\b/.test(t.slice(end))) continue; // e.g. 2028er
    if (/[:/]$/.test(prev) || /^[:/]\d/.test(t.slice(end, end + 2))) continue; // times, fractions, dates like 1/2
    // a number glued to the previous one by a dash is the second end of a range, still a number
    const raw = m[0].replace(/[\s  ]+$/, "");
    const value = parseDigits(raw, lang);
    if (value === null) continue;
    take(start, start + raw.length, value, raw);
  }
  const words = WORDS[lang];
  const wordRe = new RegExp(`(?<![\\p{L}-])(${Object.keys(words).join("|")})(?![\\p{L}-])`, "giu");
  for (const m of t.matchAll(wordRe)) take(m.index, m.index + m[0].length, words[m[1].toLowerCase()], m[0]);
  // "one" and "ein" only count before a scale or unit word: "one billion euros", "eine Milliarde Euro"
  const oneRe = lang === "de"
    ? /(?<![\p{L}-])(?:eine[rnm]?|ein)\s+(?=(?:Milliarde|Million|Billion|Prozent|Euro|Cent)\b)/giu
    : /(?<![\p{L}-])one\s+(?=(?:billion|million|trillion|percent|euro|euros|cent)\b)/giu;
  for (const m of t.matchAll(oneRe)) take(m.index, m.index + m[0].trimEnd().length, 1, m[0].trimEnd());
  out.sort((a, b) => a.start - b.start);

  // ranges: "13,5 bis 14 Prozent" gives the first number the unit and scale of the second
  for (let i = 0; i + 1 < out.length; i++) {
    const a = out[i], b = out[i + 1];
    const between = t.slice(a.end, b.start);
    if (!a.unit && b.unit && a.kind !== "year" && /^\s*(?:bis|und|to|and|–|-|or|oder)\s*$/i.test(between)) {
      a.unit = b.unit;
      if (a.scale === 1 && b.scale !== 1) { a.scale = b.scale; a.total = a.value * a.scale; }
    }
  }
  return out;
}

// a dash, "x" or "XX" where a number belongs: "um 50% auf - Cent je Aktie"
const PLACEHOLDER = /(?<=\s)(?:[-–—]|x{1,3}|X{1,3}|\?{2,}|\[[^\]]{0,6}\]|TBD|tbd)(?=\s+(?:Cent|Euro|Prozent|Prozentpunkte|Basispunkte|Milliarden|Millionen|Mrd\.|Mio\.|cents?|euros?|percent|billion|million|basis points)\b)/gu;

export function findPlaceholders(text) {
  const t = text.replace(/\r/g, "");
  return [...t.matchAll(PLACEHOLDER)].map((m) => ({ raw: m[0], start: m.index, context: contextOf(t, m.index, m.index + m[0].length) }));
}

export function sameValue(a, b) {
  const x = a.total, y = b.total;
  return Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x), Math.abs(y));
}

// unit classes compare equal when one side leaves the unit implicit ("13.8" vs "13,8 Prozent" is rare;
// "€2bn" vs "2 Milliarden" without Euro happens when the currency is said once for a list)
export function unitClash(a, b) {
  if (!a.unit || !b.unit) return false;
  return a.unit !== b.unit;
}

export function describe(m) {
  const fmt = (v) => (Math.abs(v) >= 1e6 ? `${+(v / 1e9).toPrecision(6)} Mrd.` : `${+v.toPrecision(8)}`);
  return `${m.qualifier ? m.qualifier + " " : ""}${fmt(m.total)}${m.unit ? " " + m.unit : ""}`;
}
