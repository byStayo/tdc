#!/bin/bash
# Foreground enrollment for an existing owner-activated subscription only.
set -eu
umask 077
cd "$(dirname "$0")/.."
export PATH="/opt/homebrew/opt/node@24/bin:$PATH"
export NODE_USE_SYSTEM_CA=1
if [[ ! -t 0 || ! -t 1 || ! -t 2 ]]; then
  echo 'Open this file in Terminal on the publisher Mac.' >&2
  exit 2
fi
node --experimental-strip-types scripts/connect-kibot-eod.ts --connect
npm run --silent consensus:evaluate-directions -- --board
