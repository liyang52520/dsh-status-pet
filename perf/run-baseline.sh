#!/usr/bin/env bash
# Run both benches against a PINNED, clean revision of src/ — the "改造前" column.
#
#   bash perf/run-baseline.sh              # the pre-optimisation commit
#   bash perf/run-baseline.sh <git-ref>    # any ref
#
# Why a snapshot instead of just running in the working tree: the whole point of
# a baseline is that it does not move while three other people edit src/.  This
# extracts the ref with `git archive` (read-only for the repo), drops perf/ into
# it and runs there, so the numbers stay reproducible forever.
#
# Output: perf/results/baseline-schedule.txt + perf/results/baseline-memory.txt

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REF="${1:-${PERF_BASELINE_REF:-3deb1ff}}"
OUT="$ROOT/perf/results"

if ! git -C "$ROOT" rev-parse --verify --quiet "$REF^{commit}" >/dev/null; then
  echo "unknown ref: $REF" >&2
  exit 1
fi

mkdir -p "$OUT"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "== baseline ref: $REF ($(git -C "$ROOT" rev-parse --short "$REF"))"
git -C "$ROOT" archive "$REF" | tar -x -C "$TMP"
mkdir -p "$TMP/perf"
cp "$ROOT"/perf/*.ts "$TMP/perf/"
if [ -d "$ROOT/perf/results" ]; then cp -R "$ROOT/perf/results" "$TMP/perf/results"; fi

echo "== schedule-bench"
(cd "$TMP" && node --expose-gc --experimental-strip-types perf/schedule-bench.ts) | tee "$OUT/baseline-schedule.txt"

echo "== memory-bench"
(cd "$TMP" && node --expose-gc --experimental-strip-types perf/memory-bench.ts) | tee "$OUT/baseline-memory.txt"

echo
echo "written:"
echo "  $OUT/baseline-schedule.txt"
echo "  $OUT/baseline-memory.txt"
