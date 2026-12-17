#!/bin/sh
# Downloads the speech PDFs listed in data/raw/manifest.csv from db.com into data/raw.
# The PDFs and their text are Deutsche Bank's and are not part of this repository.
set -e
cd "$(dirname "$0")/.."
tail -n +2 data/raw/manifest.csv | while IFS=, read -r file event year date speaker role lang pair url rest; do
  [ -f "data/raw/$file" ] && continue
  echo "fetching $file"
  curl -sSL --fail -m 60 -o "data/raw/$file" "$url"
done
