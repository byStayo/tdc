#!/bin/bash
# Interactive, single-window source qualification. Never run from a publisher or a scheduler.
set -eu
umask 077
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"
if [[ ! -t 0 || ! -t 1 || ! -t 2 ]]; then
  echo 'Open this command in Terminal on the publisher Mac.' >&2
  exit 2
fi
if [[ ! -d .consensus/private-research/2026-12-etf-source-review || ! -d .consensus/private-trading-commodity/daily-2026-12-14 ]]; then
  echo 'The original 28-session reference data are missing on this Mac.' >&2
  exit 2
fi
if [[ -e .consensus/private-finlab/v1/us-etf-prices.json ]]; then
  exec python3 -B scripts/review_finlab.py
fi
echo 'This checks 28 past sessions for SPY, QQQ, IWM, DIA and TLT on the free US ETF dataset.'
echo 'Use only FinLab’s official sign-in window. The first sign-in may include a no-card trial.'
echo 'Cancel if asked to subscribe or enter payment details. Do not paste credentials into this window.'
echo 'Only the five selected funds are saved privately by the checker. This cannot publish or approve prices.'
echo 'Terms and attribution at https://finlab.finance/terms'
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 VECLIB_MAXIMUM_THREADS=1 NUMEXPR_NUM_THREADS=1
exec uv run --no-config --no-project --no-build --no-python-downloads --python 3.11 --with 'finlab==2.3.21' \
  python -B scripts/review_finlab.py --collect
