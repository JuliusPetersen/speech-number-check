import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { docxToText, guessLanguage, guessRole } from "../src/extract.js";
import { xlsxBytes, STYLE } from "../src/xlsx.js";

test("docx: tracked deletions are dropped, insertions and tabs kept", async () => {
  const t = await docxToText(fs.readFileSync(new URL("./fixtures/tracked.docx", import.meta.url)));
  assert.match(t, /stiegen um 7 Prozent auf 12,4 Milliarden Euro & mehr\./);
  assert.doesNotMatch(t, /um 6/);
  assert.match(t, /Zweiter\tAbsatz/);
});

test("language and role of a file", () => {
  const de = "Wir haben die Erträge gesteigert, und die Kosten sind gesunken. Das ist ein gutes Ergebnis für die Bank und für unsere Aktionäre.";
  const en = "We have grown our revenues, and costs are down. This is a good result for the bank and for our shareholders.";
  assert.equal(guessLanguage(de), "de");
  assert.equal(guessLanguage(en), "en");
  assert.equal(guessRole(en, "en"), "en");
  assert.equal(guessRole("Media Release\nFrankfurt am Main\n" + en, "en"), "src");
  assert.equal(guessRole("Check against delivery\nMedia Release of the speech\n" + en, "en"), "en");
});

test("xlsx: a valid zip whose cells stay text", () => {
  const b = xlsxBytes([["Zahl", "Wert"], ["9.7", { v: "=1+1 <x> & \f", s: STYLE.bad }]], { sheet: "Belegliste", widths: [10, 20] });
  const dv = new DataView(b.buffer);
  assert.equal(dv.getUint32(0, true), 0x04034b50);
  assert.equal(dv.getUint32(b.length - 22, true), 0x06054b50);
  assert.equal(dv.getUint16(b.length - 22 + 10, true), 6);
  const text = new TextDecoder().decode(b);
  assert.match(text, /<c r="A2" t="inlineStr" s="0"><is><t xml:space="preserve">9\.7<\/t>/);
  assert.match(text, /=1\+1 &lt;x&gt; &amp; <\/t>/);
  assert.doesNotMatch(text, /<f>/);
  assert.match(text, /<autoFilter ref="A1:B2"\/>/);
});

test("docx: self-closing change marks, empty runs, page breaks and moved text", async () => {
  const t = await docxToText(fs.readFileSync(new URL("./fixtures/tracked.docx", import.meta.url)));
  assert.match(t, /^Erfundener Entwurf\.\n\n/);
  assert.match(t, /Die Kosten sanken um 9 Prozent\.\nNeue Seite mit 13,6 Prozent\./);
  assert.doesNotMatch(t, /Verschobener|w:t|<\//);
  assert.doesNotMatch(t, /^\t/m);
});

test("docx written by macOS textutil reads back as the same paragraphs", async () => {
  const t = await docxToText(fs.readFileSync(new URL("./fixtures/textutil.docx", import.meta.url)));
  assert.equal(t.split("\n\n").length, 3);
  assert.match(t, /um 6 Prozent auf 12,4 Milliarden Euro\. Die Kosten sanken um 9 Prozent\./);
  assert.equal(guessLanguage(t), "de");
});
