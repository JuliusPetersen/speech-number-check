"""Turns the bank's source PDFs (results releases, annual reports, compensation reports) in
data/sources/raw into plain text in data/sources/text, one form feed between pages so the check
can name the page. Usage: python3 scripts/extract_sources.py [file.pdf ...]
"""
import csv, pathlib, re, sys
import pypdf

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW, OUT = ROOT / "data" / "sources" / "raw", ROOT / "data" / "sources" / "text"


def to_text(pdf):
    pages = []
    for p in pypdf.PdfReader(str(pdf)).pages:
        try:
            raw = p.extract_text(extraction_mode="layout") or ""
        except Exception:  # a few annual report pages hold broken fonts; plain mode still reads them
            raw = p.extract_text() or ""
        lines = [re.sub(r"\s{2,}", "  ", l).strip() for l in raw.split("\n")]
        t = "\n".join(lines)
        t = re.sub(r"(\w)-\n(\w)", r"\1\2", t)
        pages.append(re.sub(r"\n{3,}", "\n\n", t).strip())
    return "\f".join(pages) + "\n"


def main(files):
    OUT.mkdir(parents=True, exist_ok=True)
    if not files:
        with open(ROOT / "data" / "sources" / "manifest.csv", newline="") as fh:
            files = [r["file"] for r in csv.DictReader(fh)]
    for f in files:
        pdf = RAW / pathlib.Path(f).name
        out = OUT / (pdf.stem + ".txt")
        if out.exists() and out.stat().st_mtime > pdf.stat().st_mtime:
            continue
        out.write_text(to_text(pdf), encoding="utf-8")
        print(out.name, out.stat().st_size)


if __name__ == "__main__":
    main(sys.argv[1:])
