# speech-number-check

Compares every figure in a German speech manuscript with its English version and lists the places where the two say different things: another number, another scale (Milliarde vs million), another unit, a changed precision word (rund vs more than), a figure that exists in one language only, or a placeholder left in the text.

A second stage checks the amounts, percentages and figures of 100 or more in both versions against what the bank published before the speech, such as the results media release. That can also catch a wrong figure that appears in both versions, and it shows which version matches the release.

In the browser you drop the German speech, the English speech and the results release as PDF, Word or text files. You get back the whole manuscript with every checked figure marked by its result, a click on a figure shows the sentence in the release and the figure in the other language, and an evidence list for Excel lists each figure with its sentence, result, source page and source sentence. Nothing leaves the browser.

Page with the tool and the results (German): https://speech-number-check.bot-pulse.workers.dev

I built it in December 2026 as a work sample for an internship application to the CEO Office of Deutsche Bank. It is an independent project. Deutsche Bank did not ask for it, review it or support it.

## What it found in published speeches

I ran it on 20 speech pairs Deutsche Bank published from 2019 to 2026: CEO and Supervisory Board chair speeches at the AGM and the speeches at the annual media conference. The spoken word always prevails, so this only covers the published manuscripts.

- **Two figures differ.** In the English text of the annual media conference of 29 January 2026, assets under management in Asset Management grow by 74 billion euros and net new money is 52 billion. The German text and the Q4 2025 media release say 73 and 51.
- **A placeholder stayed in.** The German PDF of the 2024 annual media conference says the dividend rises "auf - Cent je Aktie". The English text says 45 cents.
- **Über is not always more than.** At the 2026 AGM, "Aktienrückkauf über 1 Milliarde Euro" (a buyback of 1 billion) became "share buyback of over one billion euros".
- **13 changed precision words**, the buyback above included. The English version adds one in 8 cases ("sieben Milliarden" became "around seven billion"), drops one in 4 ("mehr als 300 Milliarden" became "300 billion") and changes one ("rund 270" became "over 270").

## How well it works

| Test | Result |
|---|---|
| Seeded errors, one at a time, in the English texts (digit, swapped digits, lost decimal point, billion vs million, precision word, placeholder, year) | 363 of 364 flagged, 349 as important |
| Same test on 6 pairs held out during development, run once at the end | 122 of 122 flagged |
| Real texts: figures in the German texts | 1,908 |
| Places shown for review | 41, of which 16 are real differences, 14 free but correct translations and 11 gaps in the rules |
| Smaller deviations hidden by default (years, days, small unitless numbers) | 157 |

The labels real, free translation and rule gap are mine alone. One of them was wrong at first: I counted "mindestens 100 Milliarden" vs "100 billion" (AGM 2022) as real, but the English says "at least an additional 100 billion" and my rules missed the "at least". A second pass over the labels caught it, and it is now a rule gap. Nobody else has checked the other labels yet.

The seeded errors sit only at figures the parser already reads, so 363 of 364 measures the alignment, not the reading. The rule gaps show part of what the parser misses.

After the first held-out run I switched the PDF text extraction to pypdf's layout mode, because the older PDFs split words ("Milliard en", "2 019"), and I added plural forms such as Kredite to the rule that reads German "über" as "of". That rule matters only in a held-out pair. The frozen first run is kept in `results/holdout_flags_run1_frozen.json` and `results/seeded_holdout_run1_frozen.json`. The numbers above come from the final version.

### A language model as second step

I gave each of the 41 places, with both paragraphs, to a model and asked whether the two versions say the same.

| Variant | Places left | Real ones among them | Real ones dropped |
|---|---|---|---|
| Rules only | 41 | 16 | 0 |
| Llama 3.3 70B, prompt names only the figures | 19 | 3 | 13 |
| Llama 3.3 70B, prompt quotes the wording | 28 | 15 | 1 |
| gpt-oss-120b, prompt quotes the wording | 20 | 15 | 1 |

With the exact wording both models keep 15 of the 16 real differences, and gpt-oss-120b halves the list. Both drop the same case, "Aktienrückkauf über 1 Milliarde" vs "over one billion": they read "über" as "more than", just like the English version does. The first run of the wording prompts had a bug in my script that told the model "no precision word" for every figure. The numbers above come from the fixed run. Without the rules, given two matching paragraphs and asked for every difference, Llama 3.3 70B found 39 of 40 seeded errors but reported differences in 5 of 20 clean paragraphs. My conclusion: a model may sort and explain the list, but it should not delete anything from it.

## Stage 2: checking against the bank's own publications

Comparing the two versions only finds errors that sit in one of them. A wrong figure in the German draft is usually translated along with the rest. So the second stage checks each figure against the documents the bank had published by the day of the speech:

- annual media conference: the Q4 results media release of the same day
- AGM: the annual report, the Q4 and Q1 media releases and, from 2022, the compensation report

That is 29 English documents from investor-relations.db.com, listed with URL, publication date and page count in `data/sources/manifest.csv`.

A figure counts as **confirmed** when the source states the same value, or a value that rounds to the spoken one, for the same topic. Precision words widen the range: more than 20 billion is confirmed by up to 25 billion, almost 20 billion by 17 billion or more. The topic comes from about 30 metric word groups in German and English (revenues, cost/income ratio, profit before tax and so on) and from the business unit. When the source gives another value for the same topic, business unit, period and kind of percentage (share, change or level), the check reports a **conflict**. Targets, outlooks, hypotheticals and adjusted figures are never reported as conflicts, because a results release can only confirm them. Everything else is **not confirmed**, which means unchecked, not wrong.

In the four annual media conference speeches the check reports exactly two conflicts, both in 2026: the 74 and the 52 in the English text. The German 73 and 51 are on page 6 of the Q4 2025 media release.

| Speeches | Figures, both versions | Confirmed | Seeded errors caught | Confirmation points to the right sentence | Conflicts |
|---|---|---|---|---|---|
| Annual media conference 2023 to 2026, 4 development pairs | 930 | 75% | 1,143 of 1,359 (84%) | 17 of 20 | 2, both real |
| AGM, 10 development pairs | 311 | 48% | 155 of 260 (60%) | 2 of 5 | none |
| AGM, 6 held-out pairs | 468 | 54% | 285 of 497 (57%) | 13 of 24 | 12, of which 10 false alarms and 2 unclear |

- **Seeded errors.** Every confirmed figure was changed one at a time (last digit off by one, last two digits swapped, billion vs million) and checked again. Caught means it was no longer confirmed. Of the caught errors, 240 (media conference), 42 (AGM development) and 87 (held-out) were reported as conflicts. The others only lost their confirmation and appear in the list of unconfirmed figures, which the page shows by default. Each language is checked on its own, so this also holds when the same error is in both versions, which stage 1 can never see.
- **Right sentence.** I checked a random sample of 50 confirmations by hand (`results/labels_sources.csv`). After the fixes below 49 of them are still confirmed, and the table counts only those.
- **Freeze.** I tuned the rules on the 14 development pairs, committed them (2e3f005) and only then ran the 6 held-out pairs, once. The last row is that run. All four media conference pairs are development pairs, so the results-release numbers are not yet tested on unseen speeches. After the held-out run a second code review found bugs. The check ignored minus signs and brackets, so a 7% fall in a table could confirm a 7% rise. It also read RWA inside German words such as Vermögensverwaltung, and it kept the second digit of footnote lists such as "1,3" as a figure. The table shows the fixed version. The fixes changed 5 of 1,709 results and added two false alarms in the held-out pairs. The frozen first run is kept in `results/*_run1_frozen.json`. The labels are mine alone.

**Usable with the results release, not yet with the annual report.** An annual report has 450 to 760 pages and many tables in which almost any number appears somewhere. In AGM speeches only half of the sampled confirmations pointed to the right sentence, and for confirmations from the annual or compensation report it was 5 of 14. Most of the wrong ones (9 of 14) pointed to a table cell with the same value by chance. Nine of the 12 held-out conflicts rested on the annual report, and 10 were certainly not errors in the speech. Four came from the PDF text of the source ("20 5" for 205, "83billion"), five mixed up different facts, one missed a "more than" in the source. The last two are the same figure in both languages: the speech at the 2022 AGM says the 2019 estimate for revenues was 24.5 billion euros, the 2021 annual report mentions planned group revenues of around 24.4 billion in its compensation section. I cannot tell from outside whether that is an error.

Run it with `scripts/run_sources.mjs`, `scripts/seed_sources.mjs` and `scripts/summarize_sources.py`. All numbers above are in `results/sources_summary.json`.

## How it works

1. `scripts/extract_text.py` turns the PDFs into text with pypdf (layout mode), removes page numbers, tables of contents and footnote markers.
2. `src/numbers.js` finds every figure in German and English: digit formats (1.234,5 vs 1,234.5), scale words including the false friend Billion = trillion, units (%, percentage points, basis points, EUR, USD), number words up to twelve, and precision words. German "über" counts as "of" after words like Aktienrückkauf or Kredite.
3. `src/align.js` aligns the two sequences of figures with Needleman-Wunsch, then repairs figures that moved within a sentence, and classifies each pair.
4. `src/sources.js` indexes a source document page by page, tags each figure with its metric, business unit, period and direction, reads table rows by their label, and checks speech figures against it with rounding rules that follow the decimals spoken.
5. `src/extract.js` reads dropped files in the browser. PDFs go through pdf.js (vendored in `public/vendor/pdfjs`, Apache 2.0) with the same clean-up as the Python step: running heads and footers, page numbers, footnote lines and markers. Word files are unzipped with the browser's own `DecompressionStream`; tracked deletions are dropped and insertions kept, so the text reads as if all changes were accepted. Comments and footnotes are not read. Word reading is tested on two files I made myself, not on real drafts. It also guesses each file's language and whether it is a speech or a release.
6. `src/xlsx.js` writes the evidence list as a small .xlsx file without a library. Every cell is text, so Excel does not turn 9.7 into a date or 1,085 into a decimal, and no cell runs as a formula.
7. `public/` runs the same engine in the browser. Files and pasted text are not sent anywhere.

## Run it

Needs Node 20 or newer and Python 3 with pypdf.

```sh
./scripts/download.sh            # fetches the 58 PDFs listed in data/raw/manifest.csv from db.com
python3 scripts/extract_text.py  # writes data/text/
node --test tests/               # unit tests
node scripts/run_pairs.mjs dev   # flags for the development pairs -> results/dev_flags.json
node scripts/run_pairs.mjs holdout
node scripts/seed_errors.mjs dev 3
./scripts/build_public.sh        # copies the engine into public/js
```

Stage 2 needs the source PDFs from `data/sources/manifest.csv` in `data/sources/raw/` (not committed):

```sh
python3 scripts/extract_sources.py     # writes data/sources/text/
node scripts/run_sources.mjs dev       # -> results/sources_dev.json
node scripts/seed_sources.mjs dev      # -> results/seeded_sources_dev.json
python3 scripts/summarize_sources.py   # -> results/sources_summary.json
```

The model experiments (`scripts/llm_experiment.mjs`) call a local Cloudflare Workers AI endpoint in `proxy/` that runs only under `wrangler dev` and needs a Cloudflare login. Answers are cached in `.cache/llm`, which is not committed.

## What is not validated yet

- I only tested published PDFs, not drafts in Word. Whether the check saves time in a real release process needs a test with people who write and translate speeches.
- It reads digits and common number words (up to twelve, and the tens up to fifty). Fractions written as words, such as eineinhalb Jahrzehnte, are not read.
- It compares German and English only.
- File reading in the browser (`node scripts/compare_pdfjs.mjs` -> `results/pdfjs_parity.json`). On the 20 speech pairs, pdf.js text gave the same flags as the pypdf text in 18 pairs. In one, a year from a title was added as a minor flag. In the other, two flags disappeared that only came from pypdf reading errors ("acht eten", "Drei -Jahres"). On the four media conference pairs, stage 2 gave the same two conflicts. Scanned PDFs without a text layer are not read.
- A green mark means the check found the value in a sentence on the same topic. That is not always the same metric. In the 2026 media conference, "returns above 10 percent in every division" is confirmed by "noninterest expenses down 10%". Return on equity and RoTE count as one topic, so the German speech's "Eigenkapitalrendite" of 29.1 percent for Asset Management is confirmed by the release's RoTE of 29.1%, while its RoE is 12.9%. Every green mark therefore shows its source sentence. When a figure next to a target, forecast or adjusted value matches the source only roughly, the page marks it green with a dashed line. One example is the outlook of around 33 billion euros in revenues for 2026, which the check matched to the 2025 revenues of 32.1 billion.
- Stage 2 reads only English sources and about 30 topics. Figures on other topics, such as donations or client numbers, stay unconfirmed. It does not read the annual report reliably yet: tables need a proper table parser.
- Stage 2 against the results release is tested only on the four media conference pairs I tuned it on.
- The labels for stage 2 (right sentence, real conflict) are mine alone as well.

## What exists already

Translation tools such as Trados and memoQ compare digits between source and target segments but do not understand precision words. Botminds checks translated financial statements figure by figure, and one of its examples shows it also catches a changed precision word. A second Botminds product checks earnings call answers against published figures. Fraunhofer IAIS published a method for German and English financial reports in 2025 that targets meaning errors rather than figures. I did not find a tool that compares figures and precision words between German and English speech manuscripts and is tested on real speeches (77 searches, 17 December 2026).

Checking figures against their sources is everyday work in audit and financial reporting, called tick and tie. DataSnipper, Workiva and Suralink offer it for financial statements and filings. The closest is the Botminds product for earnings calls. I did not find a tool that checks speech manuscripts in both languages against the results release.

## Data and sources

`data/raw/manifest.csv` lists every PDF with its URL on db.com and the date it was retrieved (17 December 2026). `data/sources/manifest.csv` does the same for the 29 source documents of stage 2. The PDFs and their full text belong to Deutsche Bank and are not in this repository. `results/` holds short contexts around each flagged figure, the hand labels and the model answers without the paragraphs sent to the model.

Code under the MIT license. Julius Petersen, December 2026.
