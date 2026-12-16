#!/bin/bash
# Foreground owner setup on the publisher Mac. No unattended enrollment.
set -eu
umask 077
cd "$(dirname "$0")/.."
export PATH="/opt/homebrew/opt/node@24/bin:$PATH"
export NODE_USE_SYSTEM_CA=1
if [[ ! -t 0 || ! -t 1 ]]; then
  echo 'Open this file in Terminal on the publisher Mac.' >&2
  exit 2
fi
echo 'Choose your own approved Meta app in Graph API Explorer.'
echo 'Your Facebook password stays on the Meta site. No password is requested here.'
/usr/bin/open 'https://developers.facebook.com/tools/explorer/'
python3 -B scripts/setup-following-feeds.py instagram --discover --weekday
npm run --silent consensus:evaluate-directions -- --board
echo 'Check Social connections in the private study board for the latest delivery.'
