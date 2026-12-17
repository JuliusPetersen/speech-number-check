import { compareTexts } from "./js/align.js";
import { indexSource, checkSpeech } from "./js/sources.js";

const $ = (id) => document.getElementById(id);
const form = $("check");
const out = $("result");
const status = $("status");
const minor = $("minor");
const unbacked = $("unbacked");
const srcOut = $("src-result");
const srcStatus = $("src-status");
let last = null;

const MAX_CHARS = 60000;
const MAX_NUMBERS = 2000;
const MAX_SOURCE = 400000;

const SAMPLE_DE = "Beispiel mit erfundenen Zahlen. Im vergangenen Jahr sind unsere Erträge um 6 Prozent auf 12,4 Milliarden Euro gestiegen. Die Kosten sanken um 9 Prozent. Die harte Kernkapitalquote lag bei 13,6 Prozent. Wir schlagen vor, die Dividende auf - Cent je Aktie anzuheben. Bis 2028 wollen wir mehr als 2 Milliarden Euro einsparen.";
const SAMPLE_EN = "Example with made-up figures. Last year our revenues rose by 6 percent to 12.4 million euros. Costs fell by 9 percent. Our CET1 ratio stood at 16.3 percent. We propose to raise the dividend to 80 cents per share. By 2028 we aim to deliver cost savings of 2 billion euros.";
const SAMPLE_SRC = "Example with made-up figures.\n\n•  Revenues up 6% year on year to € 12.4 billion\n•  Noninterest expenses down 8% year on year\n•  Common Equity Tier 1 capital ratio of 13.6%\n•  Proposed dividend of € 0.80 per share\n•  The bank aims to deliver more than € 2 billion in cost savings by 2028";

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

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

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
function snippet(text, start, end, lang, label) {
  const box = el("div", "side");
  box.append(el("span", "lang", label));
  const body = el("span");
  body.lang = lang;
  const from = edgeBefore(text, Math.max(0, start - 70));
  const to = edgeAfter(text, Math.min(text.length, end + 60));
  const tidy = (s) => s.replace(/\s+/g, " ");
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

function render() {
  if (!last) return;
  out.replaceChildren();
  const { r, de, en } = last;
  const showMinor = minor.checked;
  // flags come in the engine's aligned order; each placeholder goes in front of the first flag after it in its language
  const items = r.flags.map((f) => ({ kind: f.type, severity: f.severity, f }));
  for (const p of r.placeholders) {
    const at = items.findIndex((i) => i.f && (p.lang === "de" ? i.f.de : i.f.en) && (p.lang === "de" ? i.f.de : i.f.en).start > p.start);
    items.splice(at === -1 ? items.length : at, 0, { kind: "placeholder", severity: "high", p });
  }
  const shown = items.filter((i) => showMinor || i.severity !== "low");
  const hidden = items.length - shown.length;

  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  let sum;
  if (!r.de.length && !r.en.length && !r.placeholders.length) {
    sum = "In beiden Texten wurde keine Zahl gefunden.";
  } else {
    const head = shown.length ? `${count(shown.length, "Stelle", "Stellen")} zum Prüfen.` : hidden ? "Keine wichtige Abweichung gefunden." : "Keine Abweichung gefunden.";
    sum = `${head} Im deutschen Text ${r.de.length === 1 ? "steht" : "stehen"} ${count(r.de.length, "Zahl", "Zahlen")}, im englischen ${r.en.length}.`;
    if (hidden) sum += ` ${count(hidden, "kleine Abweichung ist", "kleine Abweichungen sind")} ausgeblendet.`;
  }
  status.textContent = sum;
  status.classList.remove("error");
  if (!shown.length) return;

  const list = el("ol", "flags");
  for (const i of shown) {
    const cls = i.severity === "low" ? "low" : i.kind === "qualifier" ? "qual" : i.severity === "high" ? "high" : "";
    const li = el("li", `flag ${cls}`.trim());
    const kind = el("div", "kind", KIND[i.kind] || i.kind);
    if (i.kind === "qualifier") {
      kind.append(el("small", "", `Deutsch ${Q_DE[i.f.de.qualifier] || "ohne"}, Englisch ${Q_EN[i.f.en.qualifier] || "ohne"}`));
    }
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

// second stage: every figure of both versions against the pasted source
const SRC_KIND = {
  abweichung: ["Widerspruch zur Quelle", "Gleiches Thema, anderer Wert in der Quelle"],
  nur_wert: ["Kein Beleg", "Der Wert steht in der Quelle, aber bei einem anderen Thema"],
  nicht_gefunden: ["Kein Beleg", "Der Wert steht nicht in der Quelle"],
};

function renderSource() {
  srcOut.replaceChildren();
  srcStatus.textContent = "";
  if (!last || !last.srcRes) return;
  const { de, en, src, srcRes } = last;
  const n = (list, st) => list.filter((r) => r.status === st).length;
  const conflicts = n(srcRes.de, "abweichung") + n(srcRes.en, "abweichung");
  srcStatus.textContent = `Abgleich mit der Quelle. Belegt sind im deutschen Text ${n(srcRes.de, "belegt")} von ${srcRes.de.length} geprüften Zahlen, im englischen ${n(srcRes.en, "belegt")} von ${srcRes.en.length}. ` +
    (conflicts ? `${conflicts} ${conflicts === 1 ? "Widerspruch" : "Widersprüche"}.` : "Kein Widerspruch.");
  const items = [];
  for (const [lang, text, list] of [["de", de, srcRes.de], ["en", en, srcRes.en]]) {
    for (const r of list) {
      if (r.status === "belegt") continue;
      if (r.status !== "abweichung" && !unbacked.checked) continue;
      items.push({ lang, text, r });
    }
  }
  items.sort((a, b) => (a.r.status === "abweichung" ? 0 : 1) - (b.r.status === "abweichung" ? 0 : 1));
  if (!items.length) return;
  const list = el("ol", "flags");
  for (const { lang, text, r } of items) {
    const li = el("li", `flag ${r.status === "abweichung" ? "high" : "low"}`);
    const [title, note] = SRC_KIND[r.status];
    const kind = el("div", "kind", title);
    kind.append(el("small", "", note));
    li.append(kind, snippet(text, r.fig.start, r.fig.end, lang, lang === "de" ? "Deutsch" : "Englisch"));
    li.append(r.source && r.status !== "nicht_gefunden" ? snippet(src, r.source.start, r.source.end, "en", "Quelle") : missing("Quelle"));
    list.append(li);
  }
  srcOut.append(list);
}

function fail(msg) {
  last = null;
  out.replaceChildren();
  srcOut.replaceChildren();
  srcStatus.textContent = "";
  status.textContent = msg;
  status.classList.add("error");
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  // the browser turns pasted Windows line breaks into \n, so positions match the engine's
  const de = $("de").value;
  const en = $("en").value;
  if (!de.trim() || !en.trim()) return fail("Bitte beide Fassungen einfügen, die deutsche links und die englische rechts.");
  if (de.length > MAX_CHARS || en.length > MAX_CHARS) return fail(`Ein Text ist länger als ${MAX_CHARS.toLocaleString("de-DE")} Zeichen. Bitte die Rede in Teilen prüfen.`);
  const r = compareTexts(de, en);
  if (r.de.length > MAX_NUMBERS || r.en.length > MAX_NUMBERS) return fail("Ein Text enthält mehr als 2.000 Zahlen. Das sieht nach einer Tabelle aus, nicht nach einer Rede. Bitte nur Fließtext einfügen.");
  const src = $("src").value;
  if (src.length > MAX_SOURCE) return fail(`Die Quelle ist länger als ${MAX_SOURCE.toLocaleString("de-DE")} Zeichen. Bitte nur die Ergebnismitteilung einfügen.`);
  let srcRes = null;
  if (src.trim()) {
    const idx = indexSource(src, { name: "Quelle" });
    srcRes = { de: checkSpeech(de, "de", idx), en: checkSpeech(en, "en", idx) };
  }
  last = { r, de, en, src, srcRes };
  render();
  renderSource();
  status.focus();
});

minor.addEventListener("change", render);
unbacked.addEventListener("change", renderSource);

$("sample").addEventListener("click", () => {
  $("de").value = SAMPLE_DE;
  $("en").value = SAMPLE_EN;
  $("src").value = SAMPLE_SRC;
  form.requestSubmit();
});

$("clear").addEventListener("click", () => {
  $("de").value = "";
  $("en").value = "";
  $("src").value = "";
  last = null;
  out.replaceChildren();
  status.textContent = "";
  srcOut.replaceChildren();
  srcStatus.textContent = "";
  $("de").focus();
});
