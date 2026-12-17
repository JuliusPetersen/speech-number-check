"""Turns the speech PDFs in data/raw into clean plain text in data/text.

Removes page-number lines, the cover block is kept (it holds the date),
joins words split by a line-break hyphen, and drops footnote lines whose
marker appears glued to a word on the same page (e.g. "percent5" ... "5 An earlier").
Footnotes are kept separately in data/text/<name>.footnotes.txt.
Usage: python3 -I scripts/extract_text.py [file.pdf ...]
"""
import pathlib, re, sys
import pypdf

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW, OUT = ROOT / "data" / "raw", ROOT / "data" / "text"
L = "A-Za-zÄÖÜäöüß"
# a footnote marker sits right after a word ("percent5") or after a word and a punctuation mark ("Entrepreneure.4")
MARKERS = [re.compile(rf"(?<=[{L}%”“\"’)])([1-9]\d?)(?=[\s,.;:)]|$)", re.M),
           re.compile(rf"(?<=[{L}%”“\"’)][.,;:])([1-9]\d?)(?=\s|$)", re.M)]


def clean_page(text):
    lines = [l.rstrip() for l in text.split("\n")]
    lines = [l for l in lines if not re.fullmatch(r"\s*\d{1,3}\s*", l)]  # page numbers
    lines = [l for l in lines if not re.search(r"\.{5,}|…{3,}", l)]  # table of contents with dot leaders
    body = "\n".join(lines)
    markers = {mk for rx in MARKERS for mk in rx.findall(body)}
    kept, notes, in_note, found = [], [], False, set()
    for l in lines:
        m = re.match(r"^\s*([1-9]\d?)\s+[A-ZÄÖÜ„“\"]", l)
        if m and m.group(1) in markers:
            in_note = True
            found.add(m.group(1))
        (notes if in_note else kept).append(l)
    body = "\n".join(kept)
    for mk in found:  # strip only markers whose footnote was found on this page
        body = re.sub(rf"(?<=[{L}%”“\"’)]){mk}(?=[\s,.;:)]|$)", "", body, flags=re.M)
        body = re.sub(rf"(?<=[{L}%”“\"’)][.,;:]){mk}(?=\s|$)", "", body, flags=re.M)
    return body, "\n".join(notes)


def to_text(pdf):
    r = pypdf.PdfReader(str(pdf))
    pages, notes = [], []
    for p in r.pages:
        # layout mode keeps words whole where the plain mode splits them ("Milliard en", "2 019");
        # it pads with runs of spaces, which are collapsed here
        raw = p.extract_text(extraction_mode="layout") or ""
        raw = "\n".join(re.sub(r"\s{2,}", " ", l).strip() for l in raw.split("\n"))
        b, n = clean_page(raw)
        pages.append(b)
        if n.strip():
            notes.append(n)
    t = "\n".join(pages)
    t = re.sub(r"(\w)-\n(\w)", r"\1\2", t)   # hyphenated line breaks
    # layout mode now and then splits a number after its first digit ("6 3%", "2 025 last year")
    t = re.sub(r"(?<![\d.,])\b(\d) (\d{1,3})(?=%| [A-Za-zÄÖÜäöü])", r"\1\2", t)
    t = re.sub(r"[ \t]+\n", "\n", t)
    t = re.sub(r"\n{2,}", "\n\n", t)
    return t.strip() + "\n", "\n".join(notes)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    files = [pathlib.Path(a) for a in sys.argv[1:]] or sorted(RAW.glob("*.pdf"))
    for f in files:
        text, notes = to_text(f)
        (OUT / (f.stem + ".txt")).write_text(text)
        if notes:
            (OUT / (f.stem + ".footnotes.txt")).write_text(notes)
        print(f"{f.name}: {len(text)} chars, footnotes: {len(notes)} chars")
