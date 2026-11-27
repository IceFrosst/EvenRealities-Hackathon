#!/usr/bin/env bash
# Owner-run: ChatGPT-plan sign-in test of the Phase-2 holdout. Usage: ./run-eval.sh [N]   (N = number of phrases; default 1)
set -euo pipefail
cd "$(dirname "$0")/pocketcap"
mkdir -p out
exec npm run eval:chatgpt -- --holdout ../tools/matcher-ab-phase2/model-input.json --out out/siwc-predictions.json --limit "${1:-1}" ${2:+--model "$2"}
