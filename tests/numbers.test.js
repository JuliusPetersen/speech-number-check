import test from "node:test";
import assert from "node:assert/strict";
import { parseDigits, extractMentions, findPlaceholders } from "../src/numbers.js";
import { compareTexts } from "../src/align.js";

const one = (text, lang) => {
  const m = extractMentions(text, lang);
  assert.equal(m.length, 1, `expected one number in "${text}", got ${m.map((x) => x.raw).join(" | ")}`);
  return m[0];
};

test("German and English digit formats", () => {
  assert.equal(parseDigits("1.234,5", "de"), 1234.5);
  assert.equal(parseDigits("1,234.5", "en"), 1234.5);
  assert.equal(parseDigits("13,8", "de"), 13.8);
  assert.equal(parseDigits("60.000", "de"), 60000);
});

test("scale words, including the Billion false friend", () => {
  assert.equal(one("ein Gewinn von 5,3 Milliarden Euro", "de").total, 5.3e9);
  assert.equal(one("Vermögen von 1,6 Billionen Euro", "de").total, 1.6e12);
  assert.equal(one("assets of 1.6 trillion euros", "en").total, 1.6e12);
  assert.equal(one("a loss of 5.3 billion euros", "en").total, 5.3e9);
});

test("units and number words", () => {
  assert.equal(one("um 50 Basispunkte", "de").unit, "bp");
  assert.equal(one("eine Quote von 13,8 Prozent", "de").unit, "%");
  assert.equal(one("insgesamt sieben Milliarden Euro", "de").total, 7e9);
  assert.equal(one("one billion euros", "en").total, 1e9);
});

test("precision words", () => {
  assert.equal(one("fast 90 Prozent", "de").qualifier, "almost");
  assert.equal(one("knapp unter 13 Prozent", "de").qualifier, "almost");
  assert.equal(one("rund 270 Basispunkte", "de").qualifier, "approx");
  assert.equal(one("mehr als 21 Milliarden Euro", "de").qualifier, "above");
  assert.equal(one("mindestens 100 Milliarden Euro", "de").qualifier, "atleast");
  assert.equal(one("just under 13 percent", "en").qualifier, "almost");
  assert.equal(one("over 270 basis points", "en").qualifier, "above");
});

test("über meaning 'of' is not a precision word", () => {
  assert.equal(one("ein Aktienrückkauf über 1 Milliarde Euro", "de").qualifier, null);
  assert.equal(one("Kredite über 40 Milliarden Euro", "de").qualifier, null);
  assert.equal(one("Renditen über 10 Prozent", "de").qualifier, "above");
});

test("years and dates carry no precision word", () => {
  assert.equal(one("im Jahr 2025", "de").kind, "year");
  assert.equal(one("am 20. Mai", "de").kind, "day");
});

test("placeholders left in a manuscript", () => {
  const p = findPlaceholders("die Dividende um 50% auf - Cent je Aktie anheben");
  assert.equal(p.length, 1);
  assert.equal(findPlaceholders("die Dividende auf 45 Cent je Aktie anheben").length, 0);
});

test("a changed figure is flagged, a faithful translation is not", () => {
  const de = "Das verwaltete Vermögen wuchs um 73 Milliarden Euro. Die Kosten sanken um 10 Prozent.";
  const good = "Assets under management grew by 73 billion euros. Costs fell by 10 percent.";
  const bad = "Assets under management grew by 74 billion euros. Costs fell by 10 percent.";
  assert.equal(compareTexts(de, good).flags.length, 0);
  const flags = compareTexts(de, bad).flags;
  assert.equal(flags.length, 1);
  assert.equal(flags[0].type, "value");
  assert.equal(flags[0].severity, "high");
});

test("a dropped precision word is flagged", () => {
  const de = "Wir haben mehr als 21 Milliarden Euro an Krediten vergeben.";
  const en = "We extended 21 billion euros in loans.";
  const flags = compareTexts(de, en).flags;
  assert.equal(flags.length, 1);
  assert.equal(flags[0].type, "qualifier");
});

test("a billion read as a million is flagged as a scale error", () => {
  const de = "Der Gewinn stieg auf 5,3 Milliarden Euro.";
  const en = "Profit rose to 5.3 million euros.";
  assert.equal(compareTexts(de, en).flags[0].type, "scale");
});
