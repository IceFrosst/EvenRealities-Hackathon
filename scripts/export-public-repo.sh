#!/usr/bin/env bash
# Exports a clean, judge-ready public submission directory (excludes internal brainstorms,
# competitor-tracking scripts, .pi/ council artifacts, local scratch output, and secrets).
# Usage: bash scripts/export-public-repo.sh [target_dir]
set -euo pipefail

SRC="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${1:-/tmp/two-cents-public}"

if [ -e "$DEST" ]; then
  echo "Target directory already exists: $DEST"
  echo "Remove it first or pass a fresh path: bash scripts/export-public-repo.sh /tmp/two-cents-public-new"
  exit 1
fi

mkdir -p "$DEST/docs"

# Top-level product docs & config
for f in README.md ARCHITECTURE.md LICENSE package.json SPEC.md .gitignore; do
  [ -f "$SRC/$f" ] && cp "$SRC/$f" "$DEST/$f"
done

# Brand assets only (excludes docs/catalogue, docs/field, docs/research, FIELD_WATCH)
[ -d "$SRC/docs/brand" ] && cp -R "$SRC/docs/brand" "$DEST/docs/brand"

# Product packages: pocketcap/, backend/, relay/
rsync -a \
  --exclude 'node_modules' \
  --exclude 'dist' \
  --exclude 'out' \
  --exclude '.dev.vars' \
  --exclude '.wrangler' \
  --exclude '.vercel' \
  --exclude '*.patch' \
  "$SRC/pocketcap" "$SRC/backend" "$SRC/relay" "$DEST/"

echo "Exported clean tree to: $DEST"
echo "Running automated PII / local-path / secret scan..."

if grep -rnE '(/home/[A-Za-z0-9._-]+|/Users/[A-Za-z0-9._-]+|[A-Za-z]:\\Users\\|sk-or-v1-[A-Za-z0-9]{20,}|sk-proj-[A-Za-z0-9_-]{20,}|sk-ant-api[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{30,})' \
  --exclude-dir=test --exclude-dir=tests --exclude='submissionAudit.ts' "$DEST"; then
  echo "ERROR: Potential secret or local path found in exported tree (above). Inspect before publishing!"
  exit 1
fi

echo "PASS: Clean export passed secret & local-path scan."
echo "Next steps:"
echo "  cd $DEST && git init -b main && git add -A && git commit -m 'Initial public release: Two Cents'"
