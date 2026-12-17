"""Collects the Stage 2 numbers (source check) into results/sources_summary.json.
Reads results/sources_{dev,holdout}.json, results/seeded_sources_{dev,holdout}.json and the hand labels
in results/labels_sources.csv. Usage: python3 scripts/summarize_sources.py
"""
import csv, json, pathlib

R = pathlib.Path(__file__).resolve().parent.parent / "results"


def event(pair):
    return "media_conference" if pair.startswith("mc-") else "agm"


def coverage(split):
    out = {}
    for row in json.loads((R / f"sources_{split}.json").read_text()):
        e = out.setdefault(event(row["pair"]), {"figures": 0, "belegt": 0, "abweichung": 0, "nur_wert": 0, "nicht_gefunden": 0})
        for v in row["languages"].values():
            for k, n in v["counts"].items():
                e[k] += n
                e["figures"] += n
    for e in out.values():
        e["share_belegt"] = round(e["belegt"] / e["figures"], 3)
    return out


def seeded(split):
    d = json.loads((R / f"seeded_sources_{split}.json").read_text())
    return {ev: {**t, "caught": t["n"] - t["missed"], "catch_rate": round(1 - t["missed"] / t["n"], 3)}
            for ev, t in d["by_event"].items()}


labels = list(csv.DictReader((R / "labels_sources.csv").open()))
sample = {}
for r in labels:
    if r["kind"] != "belegt_sample":
        continue
    s = sample.setdefault(event(r["pair"]), {"checked": 0, "right_source": 0})
    s["checked"] += 1
    s["right_source"] += r["label"] == "right_source"
conflicts = {}
for r in labels:
    if r["kind"] == "conflict":
        c = conflicts.setdefault(r["split"], {"real_error": 0, "false_alarm": 0, "unclear": 0})
        c[r["label"]] += 1

summary = {
    "note": "rules frozen on the dev pairs (commit 2e3f005) before the holdout pairs were run once; the numbers here come from the version with the fixes from the code review (sign of a value, RWA inside German words, footnote lists, page offsets), the frozen first run is in the *_run1_frozen.json files",
    "coverage": {"dev": coverage("dev"), "holdout": coverage("holdout")},
    "seeded_errors": {"dev": seeded("dev"), "holdout": seeded("holdout")},
    "confirmations_checked_by_hand": sample,
    "conflicts_checked_by_hand": conflicts,
}
(R / "sources_summary.json").write_text(json.dumps(summary, indent=1))
print(json.dumps(summary, indent=1))
