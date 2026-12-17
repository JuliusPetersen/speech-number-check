import test from "node:test";
import assert from "node:assert/strict";
import { indexSource, checkSpeech } from "../src/sources.js";

// a made-up release in the style of the bank's results releases, two pages
const RELEASE = [
  "Group results\nProfit before tax of € 9.7 billion, up 84% year on year.\nThe cost/income ratio was 64%, down from 76%.\n" +
    "Private Bank: profit before tax up 95% year on year to € 2.3 billion.\n",
  "Asset Management\nAssets under management grew to € 1,085 billion, € 73 billion higher than at the end of 2024, " +
    "driven by net inflows of € 51 billion.\nIn € m\nNet revenues 32,104\n",
].join("\f");
const idx = indexSource(RELEASE, { name: "release" });
const status = (text, lang) => checkSpeech(text, lang, idx).map((r) => [r.fig.raw, r.status, r.source?.page]);

test("a figure the release states is confirmed, with its page", () => {
  assert.deepEqual(status("Der Gewinn vor Steuern lag bei 9,7 Milliarden Euro.", "de"), [["9,7", "belegt", 1]]);
});

test("rounding follows the decimals spoken", () => {
  // 32,104 million in a table headed "In € m" is 32.1 billion, and rounds to 32 billion
  assert.deepEqual(status("Die Erträge stiegen auf 32 Milliarden Euro.", "de"), [["32", "belegt", 2]]);
  // 33 billion is more than 5 percent away and is not a rounding of 32.1
  assert.notEqual(status("Die Erträge stiegen auf 33 Milliarden Euro.", "de")[0][1], "belegt");
});

test("same metric, other value: flagged as a conflict and pointed to the source", () => {
  const r = status("In Asset Management, the business grew assets under management by 74 billion euros during the year.", "en");
  assert.deepEqual(r, [["74", "abweichung", 2]]);
});

test("the business unit must match", () => {
  // 2.3 billion is the Private Bank's profit, not the group's
  const r = checkSpeech("Für die Privatkundenbank betrug der Gewinn vor Steuern 2,3 Milliarden Euro.", "de", idx);
  assert.equal(r[0].status, "belegt");
  assert.equal(r[0].source.page, 1);
});

test("outlook figures are never called a conflict", () => {
  const r = status("Wir erwarten, dass die Erträge auf rund 37 Milliarden Euro steigen werden.", "de");
  assert.notEqual(r[0][1], "abweichung");
});

test("percent and euro values never support each other", () => {
  const r = status("Der Vorsteuergewinn stieg um 9,7 Prozent.", "de");
  assert.notEqual(r[0][1], "belegt");
});
