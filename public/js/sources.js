// Stage 2: checks every figure of a speech against the bank's own earlier publications
// (results release, annual report). A figure is "belegt" when a source states the same value,
// or a value that rounds to it, next to the same metric. Runs in the browser and in Node.
import { extractMentions } from "./numbers.js";

// Metrics and business units, each with German and English wording.
// A figure and a source value only count as the same fact when they share a metric
// and do not name different business units.
const METRICS = {
  pbt: ["Vorsteuergewinn|Gewinn vor Steuern|Ergebnis vor Steuern|vor Steuern|Vorsteuer-?[Ee]rgebnis", "profit before tax(?:es)?|pre-?tax profit|before tax"],
  net: ["Nachsteuergewinn|Gewinn nach Steuern|Nettogewinn|Konzernergebnis|Reingewinn|nach Steuern|Jahresüberschuss", "net profit|net income|profit after tax|after tax|post-tax profit"],
  rev: ["Erträge|Ertrag|Erträgen|Umsatz|Umsätze|Erlöse|Einnahmen", "revenues?|net revenues"],
  cost: ["Kosten|Aufwendungen|Aufwand|zinsunabhängige", "costs?|expenses|noninterest"],
  cir: ["Aufwand-Ertrag|Aufwands?-Ertrags|Kosten-Ertrag|Cost-?Income", "cost[/ -]income"],
  rote: ["Eigenkapitalrendite|Rendite auf das materielle|(?<!\\p{L})RoTE(?!\\p{L})|Nachsteuerrendite", "return on tangible|RoTE|return on equity"],
  cet1: ["Kernkapitalquote|(?<!\\p{L})CET ?1|Kapitalquote", "CET ?1|Common Equity Tier|capital ratio"],
  lev: ["Verschuldungsquote|Leverage", "leverage"],
  pcl: ["Risikovorsorge|Kreditausfall|Kreditausfälle|Kreditverluste", "provision for credit|credit loss|credit provisions"],
  aum: ["verwaltete[sn]? Vermögen|verwalteten Vermögens|Vermögen unter Verwaltung|Assets under Management", "assets under management|AuM|invested assets"],
  flow: ["Mittelzuflüsse|Mittelzufluss|Nettomittel|Zuflüsse|Neugeld|neue Kundengelder|Kundengelder", "inflows?|net new money|new client money|net new|net flows"],
  prof: ["(?<!Vorsteuer|Nachsteuer|Vorsteuer-|Nachsteuer-)Gewinne?(?! vor| nach)|(?<!Vorsteuer|Nachsteuer)Gewinns", "(?<!post-tax |pre-tax |net )profits?(?! before| after)"],
  fee: ["Provisionsüberschuss|Provisionserträge|Provisionen|Gebühren|Verwaltungsgebühren", "commissions? and fee|fee income|management fees|fees"],
  legal: ["Rechtsstreitigkeiten|Rechtsstreit|Rechtsfälle|Rechtsfällen|Vergleichszahlung", "litigation|legal|settlements?"],
  mcap: ["Marktkapitalisierung|Börsenwert", "market capitali[sz]ation|market value"],
  div: ["Dividende|Dividenden|je Aktie|pro Aktie", "dividends?|per share"],
  buy: ["Rückk[aä]uf|zurückzukaufen|zurückgekauft|zurückkaufen", "buy-?backs?|repurchases?"],
  dist: ["Ausschüttung|auszuschütten|ausschütten|ausgeschüttet|Kapitalrückgabe|an unsere Aktionäre|an die Aktionäre", "distributions?|returned to shareholders|capital return"],
  loan: ["Kredite|Kreditvolumen|Kreditbuch|Darlehen|Kreditvergabe|Kreditbestand", "loans?|lending|loan book"],
  dep: ["Einlagen", "deposits"],
  nii: ["Zinsüberschuss|Zinsüberschüsse|Zinserträge", "net interest income|NII|net interest margin"],
  staff: ["Mitarbeitende|Mitarbeiterinnen|Mitarbeiter|Beschäftigte|Arbeitsplätze|Kolleginnen|Vollzeitkräfte", "employees|staff|colleagues|FTEs?|headcount|positions|jobs"],
  rwa: ["risikogewichtete|Risikoaktiva|(?<!\\p{L})RWA(?!\\p{L})", "risk-weighted|RWA"],
  liq: ["Liquiditätsreserven|Liquidität", "liquidity reserves|liquidity coverage|LCR"],
  bv: ["Buchwert|Tangible Book", "book value|tangible book"],
  eps: ["Ergebnis je Aktie", "earnings per share|EPS"],
  share: ["Marktanteil", "market share|share of"],
  dta: ["latente[nr]? Steuer|Steueransprüche", "deferred tax|DTA"],
  save: ["Einsparung|Einsparpotenzial|einsparen|eingespart|Effizienzen", "savings|efficiencies"],
  esg: ["nachhaltige Finanzierung|nachhaltigen Finanzierungen|(?<!\\p{L})ESG(?!\\p{L})|Nachhaltigkeit", "sustainable financing|ESG|sustainab"],
};
const UNITS = {
  pb: ["Privatkundenbank|Private Bank|Privatkunden", "Private Bank|private clients"],
  cb: ["Unternehmensbank|Corporate Bank", "Corporate Bank"],
  ib: ["Investmentbank|Investment Bank", "Investment Bank"],
  am: ["Vermögensverwaltung|Asset Management|DWS", "Asset Management|DWS"],
  cru: ["Abbaueinheit|Capital Release Unit|CRU", "Capital Release Unit|CRU"],
};
// German builds compounds (Gesamterträge, Nettozuflüsse), so German metric words may end a longer word
const compile = (table, deInside = false) => Object.fromEntries(Object.entries(table).map(([k, [de, en]]) => [k, {
  de: new RegExp(deInside ? `(?:${de})` : `(?<![\\p{L}])(?:${de})`, "iu"), en: new RegExp(`(?<![\\p{L}])(?:${en})`, "iu") }]));
const METRIC_RE = compile(METRICS, true);
const UNIT_RE = compile(UNITS);

function tags(text, lang, table) {
  const out = new Set();
  const t = text.replace(/\s+/g, " ");
  for (const [k, re] of Object.entries(table)) if (re[lang].test(t)) out.add(k);
  return out;
}

// two windows of words per figure: its own stretch (between the neighbouring figures, never past a
// sentence end) and the whole sentence. Metric words in the own stretch weigh more.
const END = /[.;!?•](?=\s|$)|\n\s*\n/g;
// a mention may carry the blank line after it ("1.7 billion\n\n"), which must still end the sentence
const endOf = (text, m) => m.start + text.slice(m.start, m.end).trimEnd().length;
// sentence ends are collected once per text; a long pasted source would otherwise be scanned once per figure
let endsFor = { text: null, at: [], len: [] };
function sentenceEnds(text) {
  if (endsFor.text !== text) {
    const at = [], len = [];
    for (const e of text.matchAll(END)) { at.push(e.index); len.push(e[0].length); }
    endsFor = { text, at, len };
  }
  return endsFor;
}
// first index i with at[i] >= x
function lowerBound(at, x) {
  let lo = 0, hi = at.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (at[mid] < x) lo = mid + 1; else hi = mid; }
  return lo;
}
function sentenceAround(text, m) {
  const { at, len } = sentenceEnds(text);
  const mEnd = endOf(text, m);
  const i = lowerBound(at, m.start) - 1;
  let a = i >= 0 ? at[i] + len[i] : 0;
  const j = lowerBound(at, mEnd);
  let b = j < at.length ? at[j] : text.length;
  a = Math.max(a, m.start - 260);
  b = Math.min(b, m.end + 200);
  return [a, b];
}
// after the figure, its own words end at the next comma or linking word ("…um 66 Prozent, angetrieben durch …")
const CLAUSE_END = /,|;|\s(?:as|while|whereas|driven|während|wobei|angetrieben|weil|da)\s/iu;
const CLAUSE_START = /(?:,|;|\s(?:and|und|while|whereas|während|wobei)\s)(?![\s\S]*(?:,|;|\s(?:and|und|while|whereas|während|wobei)\s))/iu;
function stretch(text, m, prev, next, [a, b]) {
  const mEnd = endOf(text, m);
  const e = Math.min(b, next ? next.start : b, mEnd + 60);
  const cut = text.slice(mEnd, e).search(CLAUSE_END);
  const start = Math.max(a, prev ? endOf(text, prev) : a, m.start - 90);
  const back = text.slice(start, m.start).search(CLAUSE_START);
  const tight = back >= 0 ? start + back : start;
  return [start, cut >= 0 ? mEnd + cut : e, e, tight];
}
const squash = (x) => x.replace(/\s+/g, " ").trim();
const yearsIn = (x) => new Set(x.match(/(?<!\d)20[0-3]\d(?!\d)/g) || []);
// outlook, targets, hypotheticals and adjusted figures: a results release can confirm them, but a
// different reported value does not contradict them
const HEDGED = {
  de: /(?<![\p{L}])(?:erwarten|erwartet|gehen davon aus|rechnen mit|Ziel|Ziele|Zielen|Ziels|wollen|will|werden|planen|plant|anstreben|streben|Ausblick|Ambition|Ambitionen|bis 20[23]\d|kämen|würden|sollen|hätte|hätten|wäre|wären|läge|lägen|ohne|bereinigt|bereinigte[nmr]?|ausklammert|Sondereffekte?n?)(?![\p{L}])/iu,
  en: /(?<![\p{L}])(?:expect|expects|expected|aim|aims|target|targets|plan|plans|ambition|ambitions|will|would|outlook|guidance|by 20[23]\d|intend|intends|seek|want|wants|going to|could have|excluding|adjusted|without|if adjusted)(?![\p{L}])/iu,
};
// a list item inherits the sentence that introduces the list ("targets that we want to achieve in 2025:")
function leadIn(text, at) {
  const back = text.slice(Math.max(0, at - 600), at);
  const k = back.search(/:\s*\n\s*[-–•][^:]*$/u);
  if (k < 0) return "";
  const before = back.slice(0, k);
  const e = Math.max(before.lastIndexOf(". "), before.lastIndexOf(".\n"), before.lastIndexOf("\n\n"));
  return squash(before.slice(e + 1));
}

// a figure worth checking: has a currency, percent or scale word, or counts 100 or more
export function checkable(m) {
  if (m.kind !== "number") return false;
  if (m.unit || m.scale > 1) return true;
  return m.value >= 100 && !/^\d{4}$/.test(m.raw);
}

function decimals(raw) {
  const r = raw.replace(/[\s  ]/g, "");
  const m = r.match(/[.,](\d{1,2})$/);
  return m && !/[.,]\d{3}$/.test(r) ? m[1].length : 0;
}

// what a percentage says: a share ("43 Prozent der Erträge"), a change ("um 73 Prozent gestiegen") or a level
const SHARE_OF = /^\s*(?:Prozent|%|percent|per cent)\s+(?:der|des|aller|unserer|unseres|unserer|of)(?![\p{L}])/iu;
const CHANGE = /(?<![\p{L}])(?:um|by|up|down|Anstieg|Rückgang|Plus|Minus|Wachstum|gestiegen|gesunken|gesteigert|gestiegene|stieg|stiegen|sank|sanken|steigerte|steigerten|wuchs|wuchsen|zulegen|zugelegt|verbessert|grew|grow|rose|rise|fell|increase|increased|decrease|decreased|decline|declined|growth|higher|lower|höher|niedriger|more than doubled|verdoppelt)(?![\p{L}])/iu;
const UP = { de: /(?<![\p{L}])(?:Anstieg|gestiegen|stieg|stiegen|steigerte|steigerten|gesteigert|Wachstum|wuchs|wuchsen|zugelegt|Zuwachs|erhöht|erhöhte|erhöhten|verbessert|verdoppelt|höher|Plus)(?![\p{L}])/iu,
  en: /(?<![\p{L}])(?:up|rose|rise|rising|grew|grow|growth|increase|increased|higher|improved|doubled)(?![\p{L}])/iu };
const DOWN = { de: /(?<![\p{L}])(?:Rückgang|[\p{L}]*rückgang|gesunken|sank|sanken|gesenkt|senkte|senkten|reduziert|niedriger|zurück|rückläufig|Minus|verringert|verringerte)(?![\p{L}])/iu,
  en: /(?<![\p{L}])(?:down|fell|fall|decline|declined|decrease|decreased|lower|reduction|reduced|cut)(?![\p{L}])/iu };
const LOSS = { de: /(?<![\p{L}])(?:Verlust|Verluste|Verlusten|minus|negativ|negative[nmrs]?|Abfluss|Abflüsse|Abflüssen)(?![\p{L}])/iu,
  en: /(?<![\p{L}])(?:loss|losses|minus|negative|outflows?)(?![\p{L}])/iu };
function direction(own, lang) {
  const u = UP[lang].test(own), d = DOWN[lang].test(own);
  return u === d ? 0 : u ? 1 : -1;
}
function percentKind(text, m, own) {
  if (m.unit !== "%") return null;
  if (SHARE_OF.test(text.slice(m.end, m.end + 40))) return "share";
  return CHANGE.test(own) ? "change" : "level";
}

// sentences that point back ("Diese sanken um 1 Prozent", "Most of this growth ...")
const PRONOUN = { de: /^(?:[-–•]\s*)?(?:Diese[rsnm]?|Dies|Das|Davon|Damit|Sie|Er|Es|Dabei|Insgesamt|[\d.,]+\s+(?:Milliarden|Millionen|Prozent))(?![\p{L}])/u,
  en: /^(?:[-–•]\s*)?(?:This|These|That|It|They|Of this|Of these|Of which|Most of this|In total|[\d.,]+\s+(?:billion|million|percent))(?![\p{L}])/u };

const QUARTER = { de: /Quartal|Quartals|Q[1-4](?![\d])/iu, en: /quarter|quarterly|Q[1-4](?![\d])/iu };

// a speech names the business unit or the quarter once ("Businesses in the fourth quarter") and then
// talks about it for several sentences, so both carry over from the text just before the sentence
function annotate(text, lang, mentions) {
  return mentions.map((m, i) => annotateOne(text, lang, mentions, i));
}
function annotateOne(text, lang, mentions, i) {
  const m = mentions[i];
  {
    const sent = sentenceAround(text, m);
    const [a, b, wide, tight] = stretch(text, m, mentions[i - 1], mentions[i + 1], sent);
    // if the clause names no metric ("Most of this growth, or 52 billion euros, was net new client money"),
    // the rest of the sentence up to the next figure does
    const pkind = percentKind(text, m, text.slice(a, b));
    const dir = pkind === "change" ? direction(text.slice(tight, b), lang) : 0;
    // a negative source value ("(2,262)", "€ -1.2 billion") only supports a figure spoken as a fall or a loss
    const downish = DOWN[lang].test(text.slice(a, b)) || LOSS[lang].test(text.slice(a, b));
    // "1,3 Milliarden Euro entfielen auf Dividenden, 2 Milliarden Euro auf Aktienrückkäufe": the words of the
    // second figure start after the comma; only when that clause names no metric does the stretch widen
    let ownTags = tags(text.slice(tight, b), lang, METRIC_RE);
    if (!ownTags.size) ownTags = tags(text.slice(a, b), lang, METRIC_RE);
    if (!ownTags.size) ownTags = tags(text.slice(a, wide), lang, METRIC_RE);
    const whole = squash(text.slice(sent[0], sent[1]));
    const before = squash(text.slice(Math.max(0, sent[0] - 600), sent[0]));
    // the business unit is the one named last before the figure, in this sentence or shortly before it;
    // results releases put the unit first ("Private Bank: profit before tax ...") and the bullets after it
    const lead = squash(text.slice(Math.max(0, sent[0] - 600), m.start));
    let units = new Set(), at = -1;
    for (const [k, re] of Object.entries(UNIT_RE)) {
      for (const x of lead.matchAll(new RegExp(re[lang].source, "giu"))) {
        if (x.index > at) { at = x.index; units = new Set([k]); } else if (x.index === at) units.add(k);
      }
    }
    // a unit carried over from an earlier sentence that lists several units ("across Private Bank and
    // Asset Management") means the group, not one unit
    const sentStartInLead = lead.length - squash(text.slice(sent[0], m.start)).length;
    if (at >= 0 && at < sentStartInLead) {
      const before = lead.slice(0, at), after = lead.slice(at);
      const s0 = Math.max(before.lastIndexOf(". "), before.lastIndexOf("• "), 0);
      const e0 = after.search(/[.;!?•](?=\s|$)/);
      if (tags(lead.slice(s0, e0 < 0 ? lead.length : at + e0), lang, UNIT_RE).size > 1) units = new Set();
    }
    const quarter = QUARTER[lang].test(whole) || QUARTER[lang].test(before.slice(-400));
    // the metric named closest before the figure in its sentence
    const head = squash(text.slice(sent[0], m.start));
    let lastMetric = null, end = -1;
    for (const [k, re] of Object.entries(METRIC_RE)) {
      for (const x of head.matchAll(new RegExp(re[lang].source, "giu"))) {
        const e = x.index + x[0].length;
        if (e > end) { end = e; lastMetric = k; }
      }
    }
    // "Diese sanken um 1 Prozent": with no metric in the sentence, the one in the sentence before counts
    let metrics = tags(whole, lang, METRIC_RE);
    // "spendeten Bank und Beschäftigte 750.000 Euro": people words are no metric for a euro amount
    if (m.unit === "EUR") { ownTags.delete("staff"); metrics.delete("staff"); }
    if (!metrics.size && PRONOUN[lang].test(whole)) metrics = tags(before.split(/[.;!?](?=\s)/).pop(), lang, METRIC_RE);
    return { ...m, clause: whole, own: ownTags, metrics,
      units, years: yearsIn(whole), hedged: HEDGED[lang].test(whole) || HEDGED[lang].test(leadIn(text, m.start)), quarter, lastMetric, pkind, dir, downish };
  }
}

// Source text: pages separated by form feeds. Tables state "in € m" or "in € bn" once in a header,
// so a bare number on such a page also gets the value it has in millions or billions.
// a table row ("Net revenues 32,104 28,883 11 %") names its metric once, before the first number; the
// words of the rows around it say nothing about it
const MAX_ROW = 400;
function byLine(page, mentions) {
  const breaks = [];
  for (let i = page.indexOf("\n"); i >= 0; i = page.indexOf("\n", i + 1)) breaks.push(i);
  const lines = new Map();
  for (const m of mentions) {
    const k = lowerBound(breaks, m.start);
    const ls = k > 0 ? breaks[k - 1] + 1 : 0, le = k < breaks.length ? breaks[k] : page.length;
    if (!lines.has(ls)) lines.set(ls, { ls, le, onLine: [] });
    lines.get(ls).onLine.push(m);
  }
  return lines;
}
function asTableRow(page, { ls, le, onLine }, lang) {
  if (onLine.length < 3 || le - ls > MAX_ROW) return null;
  // in a table row only spaces, brackets and signs stand between the numbers; prose has words there
  const gaps = onLine.slice(1).map((x, i) => page.slice(onLine[i].end, x.start));
  if (gaps.filter((g) => /^[\s()%+\-–—€$.,]*(?:N\/M|ppt|bps)?[\s()%]*$/u.test(g)).length < 2) return null;
  const label = page.slice(ls, onLine[0].start);
  const own = tags(label, lang, METRIC_RE);
  if (!own.size) return null;
  return { clause: squash(page.slice(ls, le)), own, metrics: own, lastMetric: [...own].pop() || null };
}

export function indexSource(text, { lang = "en", name = "source", quarterly = false, big = false } = {}) {
  // page footers ("Media Release 5 | 13") and footnote marks glued to words ("costs1", "(RoTE)1") are not figures
  // replaced by spaces of the same length, so positions still point into the original text
  const blank = (x) => " ".repeat(x.length);
  const clean = text.replace(/Media Release\s+\d+\s*\|\s*\d+/g, blank).replace(/(?<=[a-z)])\d(?:,\d)*(?=[\s,.;:)])/g, blank);
  const pages = clean.split("\f");
  const out = [];
  let offset = 0;
  pages.forEach((page, p) => {
    const raw = extractMentions(page, lang);
    const lines = byLine(page, raw);
    const rowOf = new Map();
    for (const line of lines.values()) {
      const row = asTableRow(page, line, lang);
      if (row) for (const x of line.onLine) rowOf.set(x, row);
    }
    const ms = annotate(page, lang, raw).map((m, i) => {
      const row = rowOf.get(raw[i]);
      let out = row ? { ...m, ...row } : m;
      // negative values: "€ -1.2 billion", "minus 3", and in table rows "(2,262)"
      const pre = page.slice(Math.max(0, m.start - 8), m.start), post = page.slice(endOf(page, m), endOf(page, m) + 3);
      const neg = /(?<![\p{L}\d]\s*)[-−]$|(?<![\p{L}])minus\s+$/iu.test(pre) || (!!row && /\($/.test(pre) && /^\s*%?\s*\)/.test(post));
      if (neg) out = { ...out, neg: true, dir: -1 };
      return quarterly ? { ...out, quarter: true } : out;
    });
    const perM = /in\s+€\s*m\b|in\s+€\s*million|€\s*in\s+millions|in\s+EUR\s+m\b|in\s+Mio\.?\s*€|in\s+€\s*Mio/i.test(page);
    const perBn = /in\s+€\s*bn\b|in\s+€\s*billion|in\s+Mrd\.?\s*€/i.test(page);
    for (const m of ms) {
      if (m.kind !== "number") continue;
      const alts = [m.total];
      if (!m.unit && m.scale === 1) {
        if (perM) alts.push(m.value * 1e6);
        if (perBn) alts.push(m.value * 1e9);
      }
      // positions count from the start of the whole pasted text, not of the page
      out.push({ ...m, alts, page: p + 1, doc: name, big, start: m.start + offset, end: m.end + offset });
    }
    offset += page.length + 1;
  });
  return out;
}

// how far the source value may be from the spoken one and still support it
function supports(fig, x) {
  const v = fig.total;
  const step = fig.scale * Math.pow(10, -decimals(fig.raw));
  // "1 Milliarde" is not a rounded 1.3 billion: whole numbers with a scale word allow 5 percent at most
  let half = decimals(fig.raw) === 0 && fig.scale > 1 ? Math.min(0.5 * step, 0.05 * Math.abs(v)) : 0.5 * step;
  // "90.000 Kolleginnen" is a rounded headcount: trailing zeros of a large count allow up to 2 percent
  const zeros = fig.scale === 1 && v >= 1000 && decimals(fig.raw) === 0 ? (String(Math.round(v)).match(/0+$/) || [""])[0].length : 0;
  if (zeros) half = Math.max(half, Math.min(0.5 * Math.pow(10, zeros), 0.02 * Math.abs(v)));
  const tol = half + 1e-9 * Math.max(1, Math.abs(v));
  const q = fig.qualifier;
  if (Math.abs(x - v) <= 1e-9 * Math.max(1, Math.abs(v))) return "exact";
  if (q === "above" || q === "atleast") return x >= v && x <= v * 1.25 ? "rounded" : null;
  if (q === "below" || q === "upto") return x <= v && x >= v * 0.75 ? "rounded" : null;
  if (q === "almost") return x <= v && x >= v * 0.85 ? "rounded" : null;
  if (q === "approx") return Math.abs(x - v) <= Math.max(tol, 0.05 * Math.abs(v)) ? "rounded" : null;
  return Math.abs(x - v) <= tol ? "rounded" : null;
}

const unitOk = (a, b) => !a.unit || !b.unit || a.unit === b.unit;
const unitSame = (a, b) => (a.unit || "none") === (b.unit || "none") || (!b.unit && a.unit === "EUR");
const shared = (a, b) => [...a].filter((x) => b.has(x));
const unitsAgree = (fu, su) => fu.size === 0 || su.size === 0 || shared(fu, su).length > 0;
const unitsSame = (fu, su) => (fu.size === 0 && su.size === 0) || shared(fu, su).length > 0;
const yearsAgree = (a, b) => a.size === 0 || b.size === 0 || shared(a, b).length > 0;
// a contradiction needs the same metric named next to the spoken figure, the same business unit and year
// words like profit or employees name no particular metric: they may confirm a figure, never contradict one
const GENERIC = new Set(["prof", "staff"]);
function comparable(f, s) {
  // if the source figure has metric words of its own, the spoken metric must be among them
  const specific = new Set([...f.own].filter((k) => !GENERIC.has(k)));
  const named = s.own.size ? shared(specific, s.own).length > 0 : specific.has(s.lastMetric);
  return named && !f.hedged && f.quarter === s.quarter && f.pkind === s.pkind && unitsSame(f.units, s.units) && yearsAgree(f.years, s.years);
}

// how strongly two figures talk about the same metric: own words on both sides count most
function metricFit(f, s) {
  const both = shared(f.own, s.own).length, half = shared(f.own, s.metrics).length + shared(f.metrics, s.own).length;
  const loose = shared(f.metrics, s.metrics).length;
  return { score: both * 4 + half * 2 + loose, any: loose > 0 };
}

// source values sorted once, so a figure only meets source values of similar size
const VALUE_INDEX = new WeakMap();
function nearValues(f, sourceIndex) {
  let ix = VALUE_INDEX.get(sourceIndex);
  if (!ix) {
    ix = [];
    for (const s of sourceIndex) for (const x of s.alts) ix.push([x, s]);
    ix.sort((a, b) => a[0] - b[0]);
    VALUE_INDEX.set(sourceIndex, ix);
  }
  // wide enough for every rounding rule in supports() and every ratio a conflict may have
  const v = f.total, slack = 0.5 * Math.abs(v) + f.scale * Math.pow(10, -decimals(f.raw));
  let lo = 0, hi = ix.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (ix[mid][0] < v - slack) lo = mid + 1; else hi = mid; }
  const out = new Set();
  for (let i = lo; i < ix.length && ix[i][0] <= v + slack; i++) out.add(ix[i][1]);
  return out;
}

// the figures of a speech that the check looks at, with their words
export function speechFigures(text, lang) {
  return annotate(text, lang, extractMentions(text, lang)).filter(checkable);
}
// one figure of a speech, found by where it starts (used by the seeded-error test)
export function figureAt(text, lang, start) {
  const ms = extractMentions(text, lang);
  const i = ms.findIndex((m) => m.start === start);
  if (i < 0) return null;
  const f = annotateOne(text, lang, ms, i);
  return checkable(f) ? f : null;
}

// status: belegt (same value and metric), abweichung (same metric, only other values), nur_wert (the
// value appears, but next to another metric), nicht_gefunden (neither)
export function checkFigure(f, sourceIndex) {
  let best = null, valueOnly = null, near = null;
  for (const s of nearValues(f, sourceIndex)) {
    if (!unitOk(f, s)) continue;
    const fit = metricFit(f, s);
    // stricter unit rules caught a few more seeded errors but confirmed far fewer true figures (dev set)
    const unitsFit = unitsAgree(f.units, s.units) && f.dir * s.dir >= 0 && (!s.neg || f.downish);
    let how = null, hit = null;
    for (const x of s.alts) { how = supports(f, x); if (how) { hit = x; break; } }
    if (how) {
      const score = fit.score + (unitsFit ? 1 : 0) + (how === "exact" ? 3 : 0);
      // a 700-page annual report holds almost any value next to some metric word, so there the metric must
      // be named right next to the value on both sides; a results release may confirm through its sentence
      const need = s.big ? shared(f.own, s.own).length > 0 : fit.any;
      if (need && unitsFit) { if (!best || score > best.score) best = { s, how, score, hit }; }
      else if (!valueOnly || score > valueOnly.score) valueOnly = { s, how, score, hit };
    } else if (checkable(s) && comparable(f, s) && unitSame(f, s)) {
      // only values printed with their own unit or scale; bare table cells are too ambiguous to contradict
      const x = s.total;
      const ratio = x / f.total;
      if (ratio > 0.67 && ratio < 1.5) {
        // prefer a source value whose own words name the metric, then the closest value
        const d = (shared(f.own, s.own).length ? 0 : 10) + Math.abs(Math.log(ratio));
        if (!near || d < near.d) near = { s, d };
      }
    }
  }
  const status = best ? "belegt" : near ? "abweichung" : valueOnly ? "nur_wert" : "nicht_gefunden";
  const ev = best?.s || near?.s || valueOnly?.s || null;
  return { fig: f, status, how: best?.how || (near ? null : valueOnly?.how) || null,
    source: ev && { doc: ev.doc, page: ev.page, start: ev.start, end: ev.end, raw: ev.raw, neg: !!ev.neg,
      total: best ? best.hit : near ? ev.total : valueOnly.hit, unit: ev.unit, clause: ev.clause } };
}

export function checkSpeech(text, lang, sourceIndex) {
  return speechFigures(text, lang).map((f) => checkFigure(f, sourceIndex));
}

export function summary(results) {
  const by = { belegt: 0, nur_wert: 0, abweichung: 0, nicht_gefunden: 0 };
  for (const r of results) by[r.status]++;
  return by;
}
