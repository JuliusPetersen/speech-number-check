import { compareTexts } from "./js/align.js";
import { indexSource, checkSpeech, checkable } from "./js/sources.js";
import { pdfPages, assemble, docxToText, guessLanguage, guessRole } from "./js/extract.js";
import { xlsxBytes, STYLE } from "./js/xlsx.js";

const $ = (id) => document.getElementById(id);
const form = $("check");
const out = $("result");
const status = $("status");
const minor = $("minor");
let last = null;
let view = { lang: "de", selected: null, figs: { de: [], en: [] } };

const MAX_CHARS = 80000;
const MAX_NUMBERS = 2000;
const MAX_SOURCE = 400000;
const MAX_FILE = 30 * 1024 * 1024;

// short excerpts from the published speeches and the results release of 29 January 2026 (Asset Management part;
// footnote marks removed), quoted to show the check on a real case
const SAMPLE_DE = "Vermögensverwaltung\n\nIn der Vermögensverwaltung betrugen die Erträge 3,1 Milliarden Euro. Das ist ein Anstieg von 16 Prozent gegenüber 2024 und der höchste Wert seit dem Börsengang der DWS im Jahr 2018.\n\nDie Verwaltungsgebühren stiegen um 5 Prozent auf 2,6 Milliarden Euro, während sich die erfolgsabhängigen und Transaktionsgebühren auf 318 Millionen Euro mehr als verdoppelten. Der Anstieg lag hauptsächlich an einer hohen Erfolgsgebühr im Bereich Alternative Infrastructure.\n\nDie zinsunabhängigen Aufwendungen blieben im Wesentlichen stabil, sodass die gestiegenen Erträge zu deutlich höheren Gewinnen führten: Der Vorsteuergewinn in der Vermögensverwaltung stieg um mehr als die Hälfte auf 983 Millionen Euro.\n\nDie Aufwand-Ertrag-Relation verbesserte sich deutlich auf 59 Prozent, die Eigenkapitalrendite auf 29,1 Prozent.\n\nDas verwaltete Vermögen wuchs im Jahresverlauf um 73 Milliarden Euro auf fast 1,1 Billionen Euro. Auch hier entfiel der Großteil des Wachstums auf Nettomittelzuflüsse, konkret: 51 Milliarden Euro.";
const SAMPLE_EN = "Asset Management\n\nRevenues in Asset Management were 3.1 billion euros, up 16 percent over 2024 and the highest for any year since the IPO of DWS in 2018.\n\nManagement fees were up 5 percent to 2.6 billion euros, while performance and transaction fees more than doubled to 318 million euros, largely due to the recognition of a significant performance fee in Alternative Infrastructure.\n\nNon-interest expenses were essentially flat, and as a result, revenue growth flowed to the bottom line: Asset Management grew profit before tax by more than half, to 983 million euros.\n\nThe cost/income ratio improved significantly to 59 percent, and the return on equity to 29.1 percent.\n\nFurthermore, the business grew assets under management by 74 billion euros during the year, to just under 1.1 trillion euros. Most of this growth, or 52 billion euros, was net new client money.";
const SAMPLE_SRC = "Asset Management: profit before tax up 55% year on year to € 983 million\n• RoTE of 29.1% (2024: 18.0%) and RoE of 12.9% (2024: 8.0%)\n• Cost/income ratio of 59% (2024: 69%)\n\nAsset Management:\n• 2025 net revenues were € 3.1 billion, up 16% year on year and the highest\nfor any year since the initial public offering of DWS in 2018. Management\nfees grew 5% to € 2.6 billion. Performance and Transaction fees more than\ndoubled, to € 318 million, reflecting the recognition of performance fees\nfrom Alternative Infrastructure. Other revenues were € 162 million, up from\n€ 23 million in the prior year, driven by favorable valuations of guaranteed\nproducts. Assets under management grew to € 1,085 billion, € 73 billion\nhigher than at the end of 2024, driven primarily by net inflows of € 51 billion.";

const KIND = {
  value: "Andere Zahl",
  scale: "Andere Größenordnung",
  unit: "Andere Einheit",
  qualifier: "Anderes Genauigkeitswort",
  missing_in_en: "Nur im Deutschen",
  extra_in_en: "Nur im Englischen",
  placeholder: "Platzhalter statt Zahl",
};
const Q_DE = { approx: "rund", above: "mehr als", almost: "fast", atleast: "mindestens", upto: "bis zu", below: "weniger als" };
const Q_EN = { approx: "around", above: "more than", almost: "almost", atleast: "at least", upto: "up to", below: "less than" };
const LANG_NAME = { de: "Deutsch", en: "Englisch" };
const OTHER = { de: "en", en: "de" };

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}
const tidy = (s) => s.replace(/\s+/g, " ");
const trimmedEnd = (text, start, end) => start + text.slice(start, end).trimEnd().length;

// cut at a space so the snippet starts and ends with whole words
function edgeBefore(text, i) {
  if (i <= 0) return 0;
  const sp = text.indexOf(" ", i);
  return sp === -1 || sp > i + 20 ? i : sp + 1;
}
function edgeAfter(text, i) {
  if (i >= text.length) return text.length;
  const sp = text.lastIndexOf(" ", i);
  return sp === -1 || sp < i - 20 ? i : sp;
}

// the figure with some words around it; user text only ever goes into textContent
function snippet(text, start, end, lang, label, width = 70) {
  const box = el("div", "side");
  box.append(el("span", "lang", label));
  const body = el("span");
  body.lang = lang;
  const from = edgeBefore(text, Math.max(0, start - width));
  const to = edgeAfter(text, Math.min(text.length, end + width - 10));
  const figure = tidy(text.slice(start, end));
  body.append(document.createTextNode((from > 0 ? "… " : "") + tidy(text.slice(from, start))));
  body.append(el("mark", "", figure.trimEnd()));
  body.append(document.createTextNode((figure.endsWith(" ") ? " " : "") + tidy(text.slice(end, to)) + (to < text.length ? " …" : "")));
  box.append(body);
  return box;
}

function missing(label) {
  const box = el("div", "side");
  box.append(el("span", "lang", label), el("span", "none", "keine passende Zahl"));
  return box;
}

// ---------- list of differences between the two versions (stage 1) ----------

function render() {
  if (!last) return;
  out.replaceChildren();
  const { r, de, en } = last;
  const items = r.flags.map((f) => ({ kind: f.type, severity: f.severity, f }));
  for (const p of r.placeholders) {
    const at = items.findIndex((i) => i.f && (p.lang === "de" ? i.f.de : i.f.en) && (p.lang === "de" ? i.f.de : i.f.en).start > p.start);
    items.splice(at === -1 ? items.length : at, 0, { kind: "placeholder", severity: "high", p });
  }
  const shown = items.filter((i) => minor.checked || i.severity !== "low");
  if (!shown.length) {
    out.append(el("p", "none", items.length ? "Keine wichtige Abweichung zwischen den Fassungen." : "Keine Abweichung zwischen den Fassungen."));
    return;
  }
  const list = el("ol", "flags");
  for (const i of shown) {
    const cls = i.severity === "low" ? "low" : i.kind === "qualifier" ? "qual" : i.severity === "high" ? "high" : "";
    const li = el("li", `flag ${cls}`.trim());
    const kind = el("div", "kind", KIND[i.kind] || i.kind);
    if (i.kind === "qualifier") kind.append(el("small", "", `Deutsch ${Q_DE[i.f.de.qualifier] || "ohne"}, Englisch ${Q_EN[i.f.en.qualifier] || "ohne"}`));
    if (i.severity === "low") kind.append(el("small", "", "kleine Abweichung"));
    li.append(kind);
    if (i.p) {
      const inDe = i.p.lang === "de";
      const s = snippet(inDe ? de : en, i.p.start, i.p.start + i.p.raw.length, i.p.lang, inDe ? "Deutsch" : "Englisch");
      li.append(...(inDe ? [s, el("div", "side")] : [el("div", "side"), s]));
    } else {
      const f = i.f;
      li.append(f.de ? snippet(de, f.de.start, f.de.end, "de", "Deutsch") : missing("Deutsch"));
      li.append(f.en ? snippet(en, f.en.start, f.en.end, "en", "Englisch") : missing("Englisch"));
    }
    list.append(li);
  }
  out.append(list);
}

// ---------- every figure of one version, with what both checks say about it ----------

// states: ok (evidence found), target (a target, forecast or adjusted value that the source matches only roughly,
// often a figure for another period), bad (red),
// qual (other precision word), open (no evidence), grey (only in one version, or a small difference),
// same (no source loaded, both versions agree), plain (not marked)
const roughTarget = (x) => x.status === "belegt" && x.fig.hedged && x.how !== "exact";

function resultMaps() {
  const m = { de: new Map(), en: new Map() };
  if (last.srcRes) for (const lang of ["de", "en"]) for (const x of last.srcRes[lang]) m[lang].set(x.fig.start, x);
  return m;
}

function figuresOf(lang, res) {
  const { r, srcRes } = last;
  const text = last[lang];
  const other = OTHER[lang];
  const rowAt = new Map();
  for (const row of r.rows) if (row[lang]) rowAt.set(row[lang].start, row);
  const figs = r[lang].map((m) => {
    const row = rowAt.get(m.start) || null;
    const x = res[lang].get(m.start) || null;
    const o = row && row[other];
    const ox = o ? res[other].get(o.start) || null : null;
    let state = "plain";
    if (x) state = x.status === "belegt" ? (roughTarget(x) ? "target" : "ok") : x.status === "abweichung" ? "bad" : "open";
    else if (!srcRes && row && row.type === "ok" && checkable(m)) state = "same";
    let backed = false;
    const differs = row && row.type !== "ok" && (row.severity !== "low" || minor.checked);
    if (differs) {
      const oneSide = row.type === "missing_in_en" || row.type === "extra_in_en";
      // the source decides which side is wrong: a side it backs stays green when the other side is not backed
      if (state === "ok" && ox && ox.status !== "belegt") backed = true;
      else if (oneSide || row.severity === "low") { if (state === "plain" || state === "same") state = "grey"; }
      else if (row.type === "qualifier") { if (state !== "bad") state = "qual"; }
      else state = "bad";
    }
    return { start: m.start, end: trimmedEnd(text, m.start, m.end), m, row, res: x, otherRes: ox, backed, state };
  });
  for (const p of r.placeholders) {
    if (p.lang === lang) figs.push({ start: p.start, end: p.start + p.raw.length, placeholder: p, state: "bad" });
  }
  figs.sort((a, b) => a.start - b.start);
  figs.forEach((f, i) => { f.id = `${lang}-${i}`; });
  return figs;
}

const STATE_WORD = { ok: "Beleg gefunden", target: "Ziel oder Prognose, Beleg unsicher", bad: "rot, bitte prüfen", qual: "anderes Genauigkeitswort",
  open: "kein Beleg in der Quelle", grey: "nur in einer Fassung oder kleine Abweichung", same: "in beiden Fassungen gleich" };
const KEY = [
  ["bad", "rot", "Widerspruch zur Quelle, andere Zahl, Größenordnung oder Einheit in der anderen Fassung, Platzhalter"],
  ["qual", "gelb, gewellt", "anderes Genauigkeitswort in der anderen Fassung"],
  ["ok", "grün", "Beleg in der Quelle gefunden, Stelle ansehen"],
  ["target", "grün gestrichelt", "Ziel, Prognose oder bereinigter Wert, den die Quelle nur ungefähr trifft, oft mit einer Zahl für einen anderen Zeitraum"],
  ["open", "gepunktet", "kein Beleg in der Quelle gefunden"],
  ["grey", "grau gestrichelt", "nur in einer Fassung oder kleine Abweichung"],
  ["same", "dünn unterstrichen", "ohne Quelle, in beiden Fassungen gleich"],
];

function renderManuscript() {
  const box = $("manuscript");
  box.replaceChildren();
  const lang = view.lang;
  const text = last[lang];
  box.lang = lang;
  const figs = view.figs[lang].filter((f) => f.state !== "plain");
  const tabStop = figs.some((f) => f.id === view.selected) ? view.selected : figs[0]?.id;
  let fi = 0;
  // paragraphs as in the manuscript; single line breaks from a PDF become spaces
  let a = 0;
  const bounds = [];
  for (const m of text.matchAll(/\n\s*\n/g)) { bounds.push([a, m.index]); a = m.index + m[0].length; }
  bounds.push([a, text.length]);
  for (const [s, e] of bounds) {
    if (!text.slice(s, e).trim()) continue;
    const p = el("p");
    let at = s;
    while (fi < figs.length && figs[fi].start < e) {
      const f = figs[fi++];
      if (f.start < at) continue;
      p.append(document.createTextNode(text.slice(at, f.start).replace(/\s*\n\s*/g, " ")));
      const end = Math.min(f.end, e);
      const b = el("button", `fig ${f.state}${f.backed ? " backed" : ""}`, text.slice(f.start, end).replace(/\s+/g, " "));
      b.type = "button";
      b.dataset.id = f.id;
      b.tabIndex = f.id === tabStop ? 0 : -1;
      b.setAttribute("aria-pressed", String(view.selected === f.id));
      b.setAttribute("aria-label", `${tidy(text.slice(f.start, end))}, ${f.backed ? "Beleg gefunden, die andere Fassung weicht ab" : STATE_WORD[f.state]}`);
      p.append(b);
      at = end;
    }
    p.append(document.createTextNode(text.slice(at, e).replace(/\s*\n\s*/g, " ")));
    box.append(p);
  }
  $("show-de").setAttribute("aria-pressed", String(lang === "de"));
  $("show-en").setAttribute("aria-pressed", String(lang === "en"));
}

// one row per version: how many figures, and what the checks found
function tally() {
  const table = el("table", "tally");
  const all = [...view.figs.de, ...view.figs.en];
  const cols = [["Zahlen", null]];
  if (last.srcRes) cols.push(["Beleg gefunden", "ok"]);
  if (all.some((f) => f.state === "target")) cols.push(["Ziel oder Prognose", "target"]);
  cols.push(["rot", "bad"], ["gelb", "qual"]);
  if (last.srcRes) cols.push(["ohne Beleg", "open"]);
  const head = el("tr");
  head.append(el("td"));
  for (const [c] of cols) { const th = el("th", "", c); th.scope = "col"; head.append(th); }
  table.append(el("thead"));
  table.tHead.append(head);
  const body = el("tbody");
  for (const lang of ["de", "en"]) {
    const figs = view.figs[lang];
    const tr = el("tr");
    const th = el("th", "", LANG_NAME[lang]);
    th.scope = "row";
    tr.append(th);
    for (const [, st] of cols) {
      const v = st ? figs.filter((f) => f.state === st).length : figs.filter((f) => f.m).length;
      tr.append(el("td", v && st ? `t-${st}` : "", String(v)));
    }
    body.append(tr);
  }
  table.append(body);
  return table;
}

function renderKey() {
  const ul = $("key");
  ul.replaceChildren();
  const present = new Set([...view.figs.de, ...view.figs.en].map((f) => f.state));
  for (const [st, word, text] of KEY) {
    if (!present.has(st)) continue;
    const li = el("li");
    li.append(el("span", `fig ${st}`, word), document.createTextNode(" " + text));
    ul.append(li);
  }
}

function renderReview() {
  $("review").hidden = false;
  const res = resultMaps();
  view.figs = { de: figuresOf("de", res), en: figuresOf("en", res) };
  $("review-sum").replaceChildren(tally());
  if (!last.srcRes) $("review-sum").append(el("p", "", "Ohne Quelle prüft der Check nur, ob beide Fassungen dasselbe sagen."));
  renderKey();
  renderManuscript();
  showDetail(view.selected ? findFig(view.selected) : null);
}

function findFig(id) {
  const lang = id.slice(0, 2);
  return view.figs[lang]?.find((f) => f.id === id) || null;
}

const multiPage = () => /\f/.test(last.src);
function sourceLabel(src) {
  return multiPage() && src.page ? `Quelle, Seite ${src.page}` : "Quelle";
}

// a source value written the German way, from the value the check matched ("€ 1,085 billion" -> "1,085 Bio. €")
const UNIT_DE = { "%": " %", pp: " Prozentpunkte", EUR: " €", USD: " $", bp: " Basispunkte" };
function deValue(src) {
  const t = Math.abs(src.total);
  const fmt = (v) => v.toLocaleString("de-DE", { maximumFractionDigits: 3 });
  const unit = UNIT_DE[src.unit] || "";
  const big = t >= 1e12 ? [1e12, " Bio."] : t >= 1e9 ? [1e9, " Mrd."] : t >= 1e6 ? [1e6, " Mio."] : null;
  const text = big ? fmt(t / big[0]) + big[1] + unit : fmt(t) + unit;
  return (src.neg ? "minus " : "") + text;
}

function verdicts(f, lang) {
  if (f.placeholder) return [["bad", "Platzhalter statt Zahl. Hier fehlt eine Zahl im Text."]];
  const out = [];
  const r = f.res;
  const otherName = lang === "de" ? "englische" : "deutsche";
  if (!last.srcRes) out.push(["plain", "Keine Quelle geladen, daher kein Abgleich mit einer Veröffentlichung."]);
  else if (!r) out.push(["plain", "Nicht mit der Quelle abgeglichen. Der Check prüft dort nur Beträge, Prozente und Zahlen ab 100, keine Jahreszahlen."]);
  else if (roughTarget(r)) out.push(["open", `Beleg unsicher. Die Zahl steht bei einem Ziel, einer Prognose oder einem bereinigten Wert. Die Quelle nennt ${deValue(r.source)}. Das passt nur ungefähr und kann eine Zahl für einen anderen Zeitraum sein. Bitte die Stelle unten ansehen.`]);
  else if (r.status === "belegt") out.push(["ok", (r.how === "exact" ? "Beleg gefunden. Die Quelle nennt denselben Wert in einem Satz zum selben Thema."
    : `Beleg gefunden. Die Quelle nennt ${deValue(r.source)}. Das passt zur Zahl der Rede, wenn man rundet oder das Genauigkeitswort beachtet.`) + " Ob es dieselbe Kennzahl ist, zeigt die Stelle unten."]);
  else if (r.status === "abweichung") out.push(["bad", `Widerspruch. Die Quelle nennt zum selben Thema ${deValue(r.source)}.`]);
  else if (r.status === "nur_wert") out.push(["open", "Kein Beleg. Der Wert steht in der Quelle, aber bei einem anderen Thema."]);
  else out.push(["open", "Kein Beleg. Der Wert steht nicht in der Quelle."]);
  const row = f.row;
  if (!row) out.push(["plain", `In der ${otherName}n Fassung ist keine passende Zahl zugeordnet.`]);
  else if (row.type === "ok") out.push(["ok", `Die ${otherName} Fassung sagt dasselbe.`]);
  else if (row.type === "qualifier") out.push(["qual", `Anderes Genauigkeitswort. Deutsch ${Q_DE[row.de.qualifier] || "ohne"}, Englisch ${Q_EN[row.en.qualifier] || "ohne"}.`]);
  else if (row.type === "missing_in_en" || row.type === "extra_in_en") out.push([row.severity === "low" ? "plain" : "open", `Die Zahl steht nur in der ${lang === "de" ? "deutschen" : "englischen"} Fassung.`]);
  else out.push([row.severity === "low" ? "plain" : "bad", `${KIND[row.type] || "Abweichung"} in der ${otherName}n Fassung.`]);
  if (f.backed) out.push(["ok", `Die Quelle stützt diese Fassung, die ${otherName} nicht. Zu prüfen ist also die ${otherName} Fassung.`]);
  return out;
}

function showDetail(f) {
  const box = $("detail");
  box.replaceChildren();
  if (!f) {
    box.append(el("p", "detail-empty", "Eine markierte Zahl anklicken. Hier erscheinen dann der Satz, die Stelle in der Quelle und die Zahl in der anderen Fassung."));
    $("detail-live").textContent = "";
    return;
  }
  const lang = f.id.slice(0, 2);
  const text = last[lang];
  const name = tidy(text.slice(f.start, f.end));
  box.append(el("h4", "", name));
  const ul = el("ul", "verdicts");
  const vs = verdicts(f, lang);
  for (const [cls, msg] of vs) ul.append(el("li", cls, msg));
  box.append(ul);
  box.append(snippet(text, f.start, f.end, lang, `${LANG_NAME[lang]}e Fassung`, 110));
  const r = f.res;
  if (r && r.source && r.status !== "nicht_gefunden") box.append(snippet(last.src, r.source.start, r.source.end, "en", sourceLabel(r.source), 110));
  const o = f.row && f.row[OTHER[lang]];
  if (o) box.append(snippet(last[OTHER[lang]], o.start, o.end, OTHER[lang], `${LANG_NAME[OTHER[lang]]}e Fassung`, 110));
  // screen readers hear the figure and the first verdict, not all snippets
  $("detail-live").textContent = `${name}. ${vs[0][1]}`;
}

function select(id, focus = false) {
  view.selected = id;
  const f = findFig(id);
  if (f && id.slice(0, 2) !== view.lang) { view.lang = id.slice(0, 2); renderManuscript(); }
  // update the marks in place, so a figure chosen with the keyboard keeps its focus
  for (const b of $("manuscript").querySelectorAll("button.fig")) {
    const on = b.dataset.id === id;
    b.setAttribute("aria-pressed", String(on));
    b.tabIndex = on ? 0 : -1;
  }
  showDetail(f);
  const b = $("manuscript").querySelector(`button[data-id="${id}"]`);
  if (b) {
    b.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (focus) b.focus();
  }
}

// contradictions with the source first, then other red places, then precision words
function stops() {
  const rank = (f) => (f.res && f.res.status === "abweichung" ? 0 : f.state === "bad" ? 1 : 2);
  return [...view.figs.de, ...view.figs.en].filter((f) => f.state === "bad" || f.state === "qual")
    .sort((a, b) => rank(a) - rank(b) || (a.id[0] === b.id[0] ? a.start - b.start : a.id < b.id ? -1 : 1));
}

function nextProblem() {
  const order = stops();
  if (!order.length) { showDetail(null); $("detail").replaceChildren(el("p", "detail-empty", "Keine rote oder gelbe Stelle in beiden Fassungen.")); return; }
  const i = order.findIndex((f) => f.id === view.selected);
  select(order[(i + 1) % order.length].id);
}

// ---------- evidence list as an Excel file ----------

// the sentence around a figure: back to the last sentence end, blank line or bullet, forward to the next one;
// a full stop after common abbreviations ("ca.", "rd.", "Mio.") does not end a sentence
const ABBR = String.raw`(?<!\b(?:ca|rd|bzw|Nr|Mio|Mrd|Bio|vs|etc|approx|z\.\s?B|u\.\s?a|d\.\s?h))`;
const BACK = new RegExp(String.raw`${ABBR}[.!?]["“”»]?\s+(?=[A-ZÄÖÜ„"“•\d])|\n\s*\n|•\s*`, "g");
const AHEAD = new RegExp(String.raw`${ABBR}[.!?](?=["“”»]?(\s|$))|\n\s*\n|•`);
function sentenceOf(text, start, end) {
  const from = Math.max(0, start - 400);
  let a = from;
  for (const m of text.slice(from, start).matchAll(BACK)) a = from + m.index + m[0].length;
  if (a === from && from > 0) a = from + text.slice(from, start).search(/\s/) + 1;
  const ahead = text.slice(end, end + 400);
  const m = ahead.search(AHEAD);
  let b;
  if (m >= 0) b = end + m + (/[.!?]/.test(ahead[m]) ? 1 : 0);
  else b = end + ahead.length >= text.length ? text.length : end + Math.max(ahead.lastIndexOf(" "), 0);
  return tidy(text.slice(a, b)).trim();
}

function exportXlsx() {
  const head = ["Fassung", "Nr.", "Zahl", "Satz im Manuskript", "Abgleich mit der Quelle", "Seite der Quelle", "Wert in der Quelle", "Stelle in der Quelle", "Andere Fassung", "Vergleich der Fassungen"];
  const STATUS = { belegt: "Beleg gefunden", abweichung: "Widerspruch", nur_wert: "kein Beleg, Wert bei anderem Thema", nicht_gefunden: "kein Beleg" };
  const rows = [head];
  for (const lang of ["de", "en"]) {
    const text = last[lang];
    view.figs[lang].forEach((f, i) => {
      const r = f.res;
      const o = f.row && f.row[OTHER[lang]];
      const cmp = f.placeholder ? "Platzhalter" : !f.row ? "keine Zuordnung" : f.row.type === "ok" ? "gleich" : KIND[f.row.type] || f.row.type;
      let res = !last.srcRes ? "keine Quelle" : r ? STATUS[r.status] : "nicht abgeglichen";
      if (r && roughTarget(r)) res = "Beleg unsicher, Ziel oder Prognose";
      const resStyle = f.state === "target" ? STYLE.open : r && r.status === "belegt" ? STYLE.ok : r && r.status === "abweichung" ? STYLE.bad : r ? STYLE.open : STYLE.wrap;
      const cmpStyle = f.placeholder ? STYLE.bad : !f.row || f.row.type === "ok" || f.row.severity === "low" ? STYLE.wrap
        : f.row.type === "qualifier" ? STYLE.qual : f.row.type === "missing_in_en" || f.row.type === "extra_in_en" ? STYLE.open : STYLE.bad;
      const found = r && r.source && r.status !== "nicht_gefunden";
      rows.push([LANG_NAME[lang], String(i + 1), tidy(text.slice(f.start, f.end)), { v: sentenceOf(text, f.start, f.end), s: STYLE.wrap },
        { v: res, s: resStyle }, found && multiPage() && r.source.page ? String(r.source.page) : "", found ? deValue(r.source) : "",
        { v: found ? sentenceOf(last.src, r.source.start, r.source.end) : "", s: STYLE.wrap },
        o ? tidy(last[OTHER[lang]].slice(o.start, o.end)).trim() : "", { v: f.backed ? `${cmp}, die Quelle stützt diese Fassung` : cmp, s: cmpStyle }]);
    });
  }
  const bytes = xlsxBytes(rows, { sheet: "Belegliste", widths: [10, 6, 16, 60, 18, 9, 14, 60, 16, 22] });
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = el("a");
  a.href = url;
  a.download = "Belegliste.xlsx";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- running the check ----------

function fail(msg) {
  last = null;
  out.replaceChildren();
  $("review").hidden = true;
  $("diff").hidden = true;
  status.textContent = msg;
  status.classList.add("error");
}

function run() {
  // the browser turns pasted Windows line breaks into \n, so positions match the engine's
  const de = $("de").value;
  const en = $("en").value;
  if (!de.trim() || !en.trim()) return fail("Es fehlt eine Fassung. Bitte die deutsche und die englische Rede hineinziehen oder unter Texte einfügen.");
  if (de.length > MAX_CHARS || en.length > MAX_CHARS) return fail(`Ein Text ist länger als ${MAX_CHARS.toLocaleString("de-DE")} Zeichen. Bitte die Rede in Teilen prüfen.`);
  const r = compareTexts(de, en);
  if (r.de.length > MAX_NUMBERS || r.en.length > MAX_NUMBERS) return fail("Ein Text enthält mehr als 2.000 Zahlen. Das sieht nach einer Tabelle aus, nicht nach einer Rede.");
  const src = $("src").value;
  if (src.length > MAX_SOURCE) return fail(`Die Quelle ist länger als ${MAX_SOURCE.toLocaleString("de-DE")} Zeichen. Bitte nur die Ergebnismitteilung verwenden.`);
  let srcRes = null;
  if (src.trim()) {
    const idx = indexSource(src, { name: "Quelle" });
    srcRes = { de: checkSpeech(de, "de", idx), en: checkSpeech(en, "en", idx) };
  }
  last = { r, de, en, src, srcRes };
  view.selected = null;
  status.classList.remove("error");
  const flags = r.flags.filter((f) => f.severity !== "low").length + r.placeholders.length;
  const conflicts = srcRes ? srcRes.de.concat(srcRes.en).filter((x) => x.status === "abweichung").length : 0;
  const between = `${flags === 1 ? "1 wichtige Abweichung" : `${flags} wichtige Abweichungen`} zwischen den Fassungen`;
  status.textContent = srcRes
    ? `${conflicts === 1 ? "1 Widerspruch" : `${conflicts} Widersprüche`} zur Quelle und ${between}.`
    : `${between[0].toUpperCase()}${between.slice(1)}. Keine Quelle geladen.`;
  $("diff").hidden = false;
  render();
  renderReview();
  status.focus();
}

form.addEventListener("submit", (e) => { e.preventDefault(); run(); });
minor.addEventListener("change", () => { if (last) { render(); renderReview(); } });
$("show-de").addEventListener("click", () => { view.lang = "de"; renderManuscript(); });
$("show-en").addEventListener("click", () => { view.lang = "en"; renderManuscript(); });
$("next").addEventListener("click", nextProblem);
$("export").addEventListener("click", exportXlsx);
$("manuscript").addEventListener("click", (e) => {
  const b = e.target.closest("button.fig");
  if (b) select(b.dataset.id);
});
// one figure is in the tab order; the arrow keys move between figures
$("manuscript").addEventListener("keydown", (e) => {
  const b = e.target.closest("button.fig");
  if (!b || !["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
  const all = [...$("manuscript").querySelectorAll("button.fig")];
  const i = all.indexOf(b);
  const j = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : e.key === "ArrowRight" ? Math.min(i + 1, all.length - 1) : Math.max(i - 1, 0);
  e.preventDefault();
  select(all[j].dataset.id, true);
});

// ---------- files ----------

const files = [];
const filled = { de: false, en: false, src: false };
const ROLE_NAME = { de: "Deutsche Fassung", en: "Englische Fassung", src: "Quelle" };
const MAX_TXT = 2 * 1024 * 1024;
let pdfjs = null;

async function loadPdfjs() {
  if (!pdfjs) {
    pdfjs = await import("./vendor/pdfjs/pdf.min.js");
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdfjs/pdf.worker.min.js", import.meta.url).href;
  }
  return pdfjs;
}

// messages for the file list; anything unexpected gets a plain German line
const userError = (msg) => Object.assign(new Error(msg), { user: true });

async function readOne(file) {
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  if (!["pdf", "docx", "txt"].includes(ext)) throw userError("nur PDF, Word (.docx) oder Text");
  if (file.size > MAX_FILE) throw userError("größer als 30 MB");
  if (ext === "txt" && file.size > MAX_TXT) throw userError("als Textdatei größer als 2 MB");
  const buf = await file.arrayBuffer();
  const f = { name: file.name, pages: null };
  if (ext === "pdf") {
    try {
      f.pages = await pdfPages(await loadPdfjs(), new Uint8Array(buf));
    } catch (err) {
      throw userError(err && err.name === "PasswordException" ? "mit Passwort geschützt" : "keine lesbare PDF-Datei");
    }
    const asSource = assemble(f.pages, "source");
    if (!asSource.replace(/\s/g, "")) throw userError("enthält keinen Text, vielleicht ein Scan");
    f.lang = guessLanguage(asSource);
    f.role = guessRole(asSource, f.lang);
  } else {
    if (ext === "docx") {
      try { f.text = await docxToText(buf); } catch (err) { throw userError(err && err.user ? err.message : "keine lesbare Word-Datei"); }
    } else {
      f.text = new TextDecoder().decode(buf).replace(/\r\n?/g, "\n");
    }
    if (!f.text.trim()) throw userError("enthält keinen Text");
    f.lang = guessLanguage(f.text);
    f.role = guessRole(f.text, f.lang);
  }
  return f;
}

const textOf = (f) => f.pages ? assemble(f.pages, f.role === "src" ? "source" : "speech") : f.text;

// the last file of each role fills its text box; a box filled from a file that changed its role is emptied
function applyFiles() {
  for (const role of ["de", "en", "src"]) {
    const holders = files.filter((x) => !x.error && x.role === role);
    holders.forEach((x, i) => { x.unused = i < holders.length - 1; x.tooLong = 0; });
    const f = holders[holders.length - 1];
    if (!f) {
      if (filled[role]) { $(role).value = ""; filled[role] = false; }
      continue;
    }
    const t = textOf(f);
    const max = role === "src" ? MAX_SOURCE : MAX_CHARS;
    if (t.length > max) {
      f.tooLong = max;
      $(role).value = "";
      filled[role] = false;
    } else {
      $(role).value = t;
      filled[role] = true;
    }
  }
}

function renderFiles() {
  const ul = $("filelist");
  ul.replaceChildren();
  for (const f of files) {
    const li = el("li");
    li.append(el("span", "fname", f.name));
    if (f.error) {
      li.append(el("span", "ferr", `konnte nicht gelesen werden, ${f.error}`));
    } else {
      const lab = el("label", "frole");
      lab.append(document.createTextNode("gelesen als "));
      const sel = el("select");
      sel.setAttribute("aria-label", `${f.name} gelesen als`);
      for (const [v, name] of Object.entries(ROLE_NAME)) {
        const o = el("option", "", name);
        o.value = v;
        o.selected = f.role === v;
        sel.append(o);
      }
      sel.addEventListener("change", () => { f.role = sel.value; refresh(); });
      lab.append(sel);
      li.append(lab);
      if (f.unused) li.append(el("span", "fnote", "nicht verwendet, eine spätere Datei hat dieselbe Rolle"));
      if (f.tooLong) li.append(el("span", "ferr", f.role === "src"
        ? `zu lang, der Check liest als Quelle höchstens ${f.tooLong.toLocaleString("de-DE")} Zeichen. Ein Geschäftsbericht ist zu lang, eine Ergebnismitteilung passt.`
        : `zu lang, der Check liest höchstens ${f.tooLong.toLocaleString("de-DE")} Zeichen je Fassung`));
      if (f.role === "src" && f.lang === "de" && !f.tooLong) li.append(el("span", "ferr", "Die Quelle ist auf Deutsch. Der Abgleich kennt nur englische Quellen, die Zahlen bleiben dann ohne Beleg."));
    }
    ul.append(li);
  }
}

function refresh() {
  applyFiles();
  renderFiles();
  if ($("de").value.trim() && $("en").value.trim()) run();
  else if (files.length) {
    last = null;
    $("review").hidden = true;
    $("diff").hidden = true;
    status.classList.remove("error");
    status.textContent = "Gelesen. Für die Prüfung fehlt noch eine Fassung.";
  }
}

let reading = Promise.resolve();
function takeFiles(list) {
  const picked = [...list].slice(0, 6);
  if (!picked.length) return;
  // files are read one batch after the other, so the list keeps the order they came in
  reading = reading.then(async () => {
    status.classList.remove("error");
    status.textContent = `Lese ${picked.length === 1 ? "1 Datei" : `${picked.length} Dateien`} …`;
    for (const file of picked) {
      try {
        files.push(await readOne(file));
      } catch (err) {
        files.push({ name: file.name, error: err && err.user ? err.message : "unbekannter Fehler" });
      }
    }
    refresh();
  });
}

$("files").addEventListener("change", (e) => { takeFiles(e.target.files); e.target.value = ""; });
const drop = $("drop");
for (const ev of ["dragenter", "dragover"]) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); });
for (const ev of ["dragleave", "drop"]) drop.addEventListener(ev, () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => { e.preventDefault(); takeFiles(e.dataTransfer.files); });
// a file dropped next to the zone must not replace the page
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => e.preventDefault());

function forgetFiles() {
  files.length = 0;
  for (const k of Object.keys(filled)) filled[k] = false;
  renderFiles();
}

$("sample").addEventListener("click", () => {
  forgetFiles();
  $("de").value = SAMPLE_DE;
  $("en").value = SAMPLE_EN;
  $("src").value = SAMPLE_SRC;
  run();
  view.lang = "en";
  renderManuscript();
});

$("clear").addEventListener("click", () => {
  for (const id of ["de", "en", "src"]) $(id).value = "";
  forgetFiles();
  last = null;
  out.replaceChildren();
  status.textContent = "";
  status.classList.remove("error");
  $("review").hidden = true;
  $("diff").hidden = true;
  $("files").focus();
});
