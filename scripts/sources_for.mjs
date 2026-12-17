// Which of the bank's publications a speech is checked against: the results of the year the speech
// talks about, and only what was published on or before the day of the speech.
import fs from "node:fs";

export const csv = (f) => {
  const [head, ...rows] = fs.readFileSync(f, "utf8").trim().split("\n");
  const keys = head.split(",");
  return rows.map((l) => {
    const cells = [];
    let cur = "", quoted = false;
    for (const ch of l) {
      if (ch === '"') quoted = !quoted;
      else if (ch === "," && !quoted) { cells.push(cur); cur = ""; }
      else cur += ch;
    }
    cells.push(cur);
    return Object.fromEntries(keys.map((k, i) => [k, cells[i] ?? ""]));
  });
};

const speeches = csv("data/raw/manifest.csv").filter((r) => r.pair_id);
const sources = csv("data/sources/manifest.csv");

export function sourcesFor(pair) {
  const sp = speeches.find((r) => r.pair_id === pair);
  const year = Number(sp.year), date = sp.event_date;
  const fy = `FY${year - 1}`;
  const want = sp.event === "media_conference"
    ? (s) => s.period === fy && ["q4_release", "fds"].includes(s.type)
    : (s) => (s.period === fy && ["q4_release", "annual_report", "compensation_report"].includes(s.type)) ||
             (s.period === `Q1-${year}` && s.type === "q1_release");
  return sources.filter((s) => want(s) && s.published <= date);
}
