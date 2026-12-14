#!/bin/bash
set -eu
umask 077

node_bin=/opt/homebrew/opt/node@24/bin/node
# Use the same Node for the Python reconciliation helpers. PDF replays
# also need Homebrew's pdftotext in minimal launch service environments.
export PATH="${node_bin%/*}:/opt/homebrew/bin:${PATH:-/usr/bin:/bin}"
cd "$(dirname "$0")/.."
/usr/bin/python3 -B scripts/check-publisher-checkout.py

opening_status=0
"$node_bin" --experimental-strip-types scripts/verify-live-consensus.ts --scheduled-preopen || opening_status=$?
if [ "$opening_status" -ne 0 ]; then
  printf '%s\n' 'Check the public verification and private opening records above. Continuing with independently locked collection.' >&2
fi
if /usr/bin/python3 -B scripts/collect-sec-etf-flows.py --collect-latest --summary; then
  if ! /usr/bin/python3 -B scripts/reconcile-sec-etfiq-flows.py --scheduled; then
    printf '%s\n' 'Private SEC and ETFIQ flow reconciliation needs review. Continuing with the daily collection.' >&2
  fi
else
  printf '%s\n' 'Private SEC fund-flow check incomplete. Continuing with the daily collection.' >&2
fi
if ! "$node_bin" --experimental-strip-types scripts/research-occ-volume.ts; then
  printf '%s\n' 'Private OCC capture did not complete. Continuing with official collection.' >&2
fi
if ! "$node_bin" --experimental-strip-types scripts/collect-sentisense-options-private.ts; then
  printf '%s\n' 'Private options capture did not complete. Continuing with official collection.' >&2
fi
if ! "$node_bin" --experimental-strip-types scripts/collect-sentisense-social-private.ts --scheduled >&2; then
  printf '%s\n' 'Private platform check incomplete. Continuing with official collection.' >&2
fi
if ! "$node_bin" --experimental-strip-types scripts/check-marketgrep-coverage.ts >&2; then
  printf '%s\n' 'MarketGrep (marketgrep.com) session check incomplete. Continuing with official collection.' >&2
fi
# The original revenue estimates are sealed. This stage only reads matching SEC filings.
if ! "$node_bin" --experimental-strip-types scripts/review-revenue-releases.ts --scheduled >&2; then
  printf '%s\n' 'Revenue checks need review. Continuing with the other releases.' >&2
fi
preparation_status=0
"$node_bin" --experimental-strip-types scripts/prepare-daily-data.ts --weekday || preparation_status=$?
if ! /usr/bin/python3 -B scripts/research-tlt-share-counts.py --scheduled >&2; then
  printf '%s\n' 'Private TLT share-count comparison remains pending.' >&2
fi
if ! /usr/bin/python3 -B scripts/qualify_spf_profits.py scheduled >&2; then
  printf '%s\n' 'Private corporate-profits comparison remains pending.' >&2
fi
if [ "${TDC_BLUESKY_RANKED_DAY:-0}" = "1" ]; then
  if ! "$node_bin" --experimental-strip-types scripts/collect-bluesky-private.ts --ranked-day --summary >&2; then
    printf '%s\n' 'Private Bluesky ranked sample did not complete.' >&2
  fi
elif [ "${TDC_BLUESKY_MARKET_DAY:-0}" = "1" ]; then
  if ! "$node_bin" --experimental-strip-types scripts/collect-bluesky-private.ts --market-day --summary >&2; then
    printf '%s\n' 'Private Bluesky market-day check did not complete.' >&2
  fi
elif [ "${TDC_BLUESKY_MARKET_FEEDS:-0}" = "1" ]; then
  if ! "$node_bin" --experimental-strip-types scripts/collect-bluesky-private.ts --market-feeds --summary >&2; then
    printf '%s\n' 'Private Bluesky market-feed diagnostic did not complete.' >&2
  fi
fi
if [ "$preparation_status" -ne 0 ] || [ "$opening_status" -ne 0 ]; then
  printf 'Morning verification exited %s. Daily preparation exited %s.\n' "$opening_status" "$preparation_status" >&2
fi
# Preparation errors take precedence when both failed. Never lose a missed witness.
if [ "$preparation_status" -ne 0 ]; then exit "$preparation_status"; fi
exit "$opening_status"
