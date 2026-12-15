#!/bin/bash
# Local foreground setup only. Never creates an account or accepts provider terms.
set -eu
umask 077
cd "$(dirname "$0")/.."
export PATH="/opt/homebrew/opt/node@24/bin:$PATH"
export NODE_USE_SYSTEM_CA=1
if [[ ! -t 0 || ! -t 1 || ! -t 2 || $# != 0 ]]; then
  echo 'Open this file directly in Terminal on the publisher Mac.' >&2
  exit 2
fi
if [[ -z "${FINRA_CLIENT_ID+x}" && -z "${FINRA_CLIENT_SECRET+x}" && ! -e "$HOME/.config/the-daily-consensus/finra.json" ]]; then
  echo 'Use your existing, activated Public credential from https://gateway.finra.org/app/dfo-console'
  echo 'After local setup, this checks the published weeks and runs one private five-fund query.'
  python3 -B scripts/setup-finra.py
fi
node --experimental-strip-types scripts/collect-finra-private.ts
