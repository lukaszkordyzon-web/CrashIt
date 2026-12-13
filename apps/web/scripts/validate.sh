#!/usr/bin/env bash
# Runs the validation behind docs/walidacja/raport-walidacyjny.md (≈ 15–25 min on 4 cores).
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${OUT:-$(mktemp -d)}"
mkdir -p "$OUT"
npx tsx scripts/validate.ts physics > "$OUT/physics.json"
JOBS="${JOBS:-3}"
N="${N:-10}"
for v in full minimal; do for k in $(seq 1 "$N"); do echo "$k $v"; done; done |
  xargs -P "$JOBS" -n 2 sh -c 'npx tsx scripts/validate.ts twin "$0" "$1" > "'"$OUT"'/twin-$1-$0.json"'
npx tsx scripts/validate.ts report "$OUT" ../../docs/walidacja/raport-walidacyjny.md
echo "raport: docs/walidacja/raport-walidacyjny.md (dane: $OUT)"
