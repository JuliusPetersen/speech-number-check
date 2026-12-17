#!/bin/sh
# Copies the comparison engine into the static site, so the page runs the same code as the tests.
set -e
cd "$(dirname "$0")/.."
cp src/numbers.js src/align.js src/sources.js src/extract.js src/xlsx.js public/js/
echo "copied engine to public/js"
