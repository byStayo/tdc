#!/bin/bash
# Interactive enrollment on the owner Mac. No unattended sign-in or upgrade.
set -eu
umask 077
cd "$(dirname "$0")/.."
export PATH="/opt/homebrew/opt/node@24/bin:$PATH"
export NODE_USE_SYSTEM_CA=1
if [[ ! -t 0 || ! -t 1 ]]; then
  echo 'Open this file in Terminal on the publisher Mac.' >&2
  exit 2
fi
echo 'Use a separate Zernio profile and stay within the free account allowance.'
echo 'Connect Instagram only. Choose Facebook Login and Read only. Keep login passwords on those sites.'
echo 'In API keys choose read access for just this profile and keep only Accounts and Analytics.'
echo 'Do not proceed if asked for payment or if this requires a wider grant.'
/usr/bin/open 'https://zernio.com/dashboard'
python3 -B scripts/setup-following-feeds.py instagram --zernio --discover --weekday
npm run --silent consensus:evaluate-directions -- --board
echo 'Check Social connections in the private study board for delivery.'
