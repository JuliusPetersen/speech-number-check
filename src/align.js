// Aligns the numbers of the German original with those of the English translation
// and reports every number that does not have a matching partner.
import { extractMentions, findPlaceholders, sameValue, unitClash } from "./numbers.js";

const GAP = -1.6;
const MAX_DRIFT = 0.06; // a changed number must sit at about the same place in both texts

function score(a, b, pa, pb) {
  const drift = Math.abs(pa - pb);
  if (sameValue(a, b)) {
    if (a.kind === "year" && b.kind !== "year" && b.unit) return 0.5;
    return (unitClash(a, b) ? 1.5 : 3) - drift * 4;
  }
  if (drift > MAX_DRIFT) return -Infinity;
  if (a.kind === "year" || b.kind === "year") {
    // a year can only be replaced by another year
    return a.kind === b.kind ? -1.2 : -Infinity;
  }
  if (a.kind === "day" || b.kind === "day") return -Infinity;
  // a changed value is likelier than two gaps when the unit or scale words agree
  const sameUnit = (a.unit || null) === (b.unit || null);
  return sameUnit ? -1.0 : -2.5;
}

// Needleman-Wunsch over the two ordered lists of numbers
export function alignSequences(de, en, lenDe, lenEn) {
  const n = de.length, m = en.length;
  const pos = (x, len) => x.start / Math.max(1, len);
  const S = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const P = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1)); // 1 diag, 2 up, 3 left
  for (let i = 1; i <= n; i++) { S[i][0] = S[i - 1][0] + GAP; P[i][0] = 2; }
  for (let j = 1; j <= m; j++) { S[0][j] = S[0][j - 1] + GAP; P[0][j] = 3; }
  for (let i = 1; i <= n; i++) {
    const pa = pos(de[i - 1], lenDe);
    for (let j = 1; j <= m; j++) {
      const d = S[i - 1][j - 1] + score(de[i - 1], en[j - 1], pa, pos(en[j - 1], lenEn));
      const u = S[i - 1][j] + GAP, l = S[i][j - 1] + GAP;
      if (d >= u && d >= l) { S[i][j] = d; P[i][j] = 1; } else if (u >= l) { S[i][j] = u; P[i][j] = 2; } else { S[i][j] = l; P[i][j] = 3; }
    }
  }
  const pairs = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    const p = P[i][j];
    if (i > 0 && j > 0 && p === 1) { pairs.push([de[i - 1], en[j - 1]]); i--; j--; }
    else if (i > 0 && (j === 0 || p === 2)) { pairs.push([de[i - 1], null]); i--; }
    else { pairs.push([null, en[j - 1]]); j--; }
  }
  return pairs.reverse();
}

// numbers that moved inside a sentence during translation show up as one gap on each side; re-pair them
function pairLoners(out, near) {
  let changed = false;
  for (const pd of out) {
    if (!pd[0] || pd[1]) continue;
    const pe = out.find((q) => !q[0] && q[1] && sameValue(pd[0], q[1]) && !unitClash(pd[0], q[1]) && near(pd[0], q[1]));
    if (pe) { pd[1] = pe[1]; pe[1] = null; changed = true; }
  }
  return { out: out.filter(([a, b]) => a || b), changed };
}

// a crossing ("66 Sitzungen ... acht Ausschüsse" vs "eight committees ... 66 meetings") makes the
// alignment pair a number with the wrong partner; if an exact partner is left over nearby, swap
function fixCrossings(out, near) {
  let changed = false;
  for (const p of out) {
    const [a, b] = p;
    if (!a || !b || sameValue(a, b)) continue;
    const loneEn = out.find((q) => !q[0] && q[1] && sameValue(a, q[1]) && !unitClash(a, q[1]) && near(a, q[1]));
    if (loneEn) { p[1] = loneEn[1]; loneEn[1] = b; changed = true; continue; }
    const loneDe = out.find((q) => q[0] && !q[1] && sameValue(q[0], b) && !unitClash(q[0], b) && near(q[0], b));
    if (loneDe) { p[0] = loneDe[0]; loneDe[0] = a; changed = true; }
  }
  return changed;
}

// where should a German position land in the English text? Interpolate between numbers that already match.
function anchorMap(pairs, lenDe, lenEn) {
  const anchors = pairs.filter(([a, b]) => a && b && sameValue(a, b)).map(([a, b]) => [a.start, b.start]);
  anchors.unshift([0, 0]);
  anchors.push([lenDe, lenEn]);
  return (x) => {
    let i = 1;
    while (i < anchors.length - 1 && anchors[i][0] < x) i++;
    const [x0, y0] = anchors[i - 1], [x1, y1] = anchors[i];
    return x1 === x0 ? y0 : y0 + ((x - x0) * (y1 - y0)) / (x1 - x0);
  };
}

function repairMoves(pairs, lenDe, lenEn) {
  const expected = anchorMap(pairs, lenDe, lenEn);
  const near = (x, y) => Math.abs(expected(x.start) - y.start) < Math.max(400, 0.02 * lenEn);
  let out = pairs.filter(([a, b]) => a || b);
  for (let round = 0; round < 4; round++) {
    const r = pairLoners(out, near);
    out = r.out;
    const c = fixCrossings(out, near);
    if (!r.changed && !c) break;
  }
  // keep document order
  const at = (p) => (p[0] ? p[0].start / lenDe : p[1].start / lenEn);
  return out.sort((x, y) => at(x) - at(y));
}

const QUAL_OK = new Set(["approx|almost", "almost|approx"]); // "knapp" is often rendered as "around"

// small counts without a unit ("die beiden Bausparkassen" / "the two building societies") and years are
// often written differently on purpose; they stay visible but rank low
function minor(m) {
  return m.kind === "year" || m.kind === "day" || (!m.unit && m.scale === 1 && Number.isInteger(m.value) && m.value <= 12);
}

export function classify([a, b]) {
  if (a && !b) return { type: "missing_in_en", severity: minor(a) ? "low" : "medium" };
  if (!a && b) return { type: "extra_in_en", severity: minor(b) ? "low" : "medium" };
  if (!sameValue(a, b)) {
    if (a.value === b.value && a.scale !== b.scale) return { type: "scale", severity: "high" };
    return { type: "value", severity: "high" };
  }
  if (unitClash(a, b)) return { type: "unit", severity: "high" };
  if ((a.qualifier || "") !== (b.qualifier || "")) {
    const key = `${a.qualifier}|${b.qualifier}`;
    if (QUAL_OK.has(key)) return { type: "ok", severity: "none" };
    if (minor(a)) return { type: "qualifier", severity: "low" };
    return { type: "qualifier", severity: "medium" };
  }
  return { type: "ok", severity: "none" };
}

export function compareTexts(deText, enText) {
  const de = extractMentions(deText, "de");
  const en = extractMentions(enText, "en");
  let pairs = alignSequences(de, en, deText.length, enText.length);
  pairs = repairMoves(pairs, deText.length, enText.length);
  const rows = pairs.map((p) => ({ de: p[0], en: p[1], ...classify(p) }));
  const placeholders = [
    ...findPlaceholders(deText).map((p) => ({ type: "placeholder", severity: "high", lang: "de", ...p })),
    ...findPlaceholders(enText).map((p) => ({ type: "placeholder", severity: "high", lang: "en", ...p })),
  ];
  const flags = rows.filter((r) => r.type !== "ok");
  return { de, en, rows, flags, placeholders };
}
