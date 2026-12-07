#!/usr/bin/env bash
# Capture the demo transcript from the REAL CLI (no hand-edited output).
# Runs from inside a scratch dir with relative paths, so the transcript
# never contains the builder's absolute paths. The audited log is the
# seeded demo log (synthetic, built by `memlogaudit seed` itself).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SCRATCH=/tmp/memlogaudit-demo
BIN="$SCRATCH/bin"
rm -rf "$SCRATCH"
mkdir -p "$BIN" "$ROOT/demo"
ln -sf "$ROOT/dist/cli.js" "$BIN/memlogaudit"
chmod +x "$ROOT/dist/cli.js"

export PATH="$BIN:$PATH"

OUT="$ROOT/demo/transcript.txt"
cd "$SCRATCH"
{
  echo "# memlogaudit demo - real CLI output"
  echo "# (init -> seed dirty log -> audit UNGOVERNED -> check gate -> explain superseded)"
  echo ""
  echo "$ memlogaudit init"
  memlogaudit init
  echo ""
  echo "$ memlogaudit seed demo.db"
  memlogaudit seed demo.db
  echo ""
  echo "$ cp demo-claims.json claims.json"
  cp demo-claims.json claims.json
  echo ""
  echo "$ memlogaudit audit demo.db --claims demo-claims.json --as-of 2026-07-01"
  memlogaudit audit demo.db --claims demo-claims.json --as-of 2026-07-01 || true
  echo ""
  echo "$ memlogaudit check"
  memlogaudit check || echo "exit: $?"
  echo ""
  echo "$ memlogaudit explain superseded"
  memlogaudit explain superseded
} > "$OUT" 2>&1

echo "transcript written: $OUT ($(wc -l < "$OUT") lines)"
