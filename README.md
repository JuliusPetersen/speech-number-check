# speech-number-check

Compares every figure in a German speech manuscript with its English version and lists the places where the two say different things: another number, another scale (Milliarde vs million), another unit, a changed precision word (rund vs more than), a figure that exists in one language only, or a placeholder left in the text.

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

## How it works

1. `scripts/extract_text.py` turns the PDFs into text with pypdf (layout mode), removes page numbers, tables of contents and footnote markers.
2. `src/numbers.js` finds every figure in German and English: digit formats (1.234,5 vs 1,234.5), scale words including the false friend Billion = trillion, units (%, percentage points, basis points, EUR, USD), number words up to twelve, and precision words. German "über" counts as "of" after words like Aktienrückkauf or Kredite.
3. `src/align.js` aligns the two sequences of figures with Needleman-Wunsch, then repairs figures that moved within a sentence, and classifies each pair.
4. `public/` runs the same engine in the browser. Pasted text is not sent anywhere.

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

The model experiments (`scripts/llm_experiment.mjs`) call a local Cloudflare Workers AI endpoint in `proxy/` that runs only under `wrangler dev` and needs a Cloudflare login. Answers are cached in `.cache/llm`, which is not committed.

## What is not validated yet

- I only tested published PDFs, not drafts in Word. Whether the check saves time in a real release process needs a test with people who write and translate speeches.
- It reads digits and common number words (up to twelve, and the tens up to fifty). Fractions written as words, such as eineinhalb Jahrzehnte, are not read.
- It compares German and English only.
- It does not yet check figures against earlier publications such as the results release. That would also catch a wrong figure that appears in both versions.

## What exists already

Translation tools such as Trados and memoQ compare digits between source and target segments but do not understand precision words. Botminds checks translated financial statements figure by figure, and one of its examples shows it also catches a changed precision word. A second Botminds product checks earnings call answers against published figures. Fraunhofer IAIS published a method for German and English financial reports in 2025 that targets meaning errors rather than figures. I did not find a tool that compares figures and precision words between German and English speech manuscripts and is tested on real speeches (77 searches, 17 December 2026).

## Data and sources

`data/raw/manifest.csv` lists every PDF with its URL on db.com and the date it was retrieved (17 December 2026). The PDFs and their full text belong to Deutsche Bank and are not in this repository. `results/` holds short contexts around each flagged figure, the hand labels and the model answers without the paragraphs sent to the model.

Code under the MIT license. Julius Petersen, December 2026.
