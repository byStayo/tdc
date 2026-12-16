// A cashtag alone cannot disambiguate every message. Do not mix an
// explicitly different listing, token or crypto pair into a US fund view.
// Reject the whole post instead of deleting words that could change which
// subject a forecast belongs to. No post or reason for exclusion is stored.
const candidate = /(?:^|[^\p{L}\p{N}_])(?:SPY|QQQ|IWM|DIA|TLT|SPX|NDX|RUT|DJI)\b/iu;
const otherListing = /\$(?:SPY|QQQ|IWM|DIA|TLT|SPX|NDX|RUT|DJI)(?:\.[a-z]{1,6}\b|\s*[-/:]\s*(?:USDT?|USDC|BTC|ETH|PERP)\b)/i;
const cryptoIdentity = /\b(?:tokeni[sz]ed|xstocks?|memecoins?|defi|blockchain|airdrop|staking|stablecoins?|erc[- ]?20|altcoins?|perpetuals?|perps?)\b/i;
const ambiguous = /(?:^|[^a-z0-9_])(?:dia|spx)\b/i;
const token = /\b(?:tokens?|crypto(?:currency|currencies)?|binance|coinbase|kucoin|SPX6900|DIAdata(?:_org)?|DIAUSDT?|SPXUSDT?|USDT|USDC|bitcoin|ethereum|BTC|ETH|SOL|oracles? (?:network|protocol|feeds?|tokens?|infrastructure)|price oracles?)\b/i;

export function otherAssetContext(text: string) {
  const check = text.normalize("NFKC").replace(/[‐‑‒–—−]/g, "-");
  if (!candidate.test(check)) return false;
  return otherListing.test(check) || cryptoIdentity.test(check) ||
    (ambiguous.test(check) && token.test(check));
}

// Close up/down can refer to closing a position or a price gap. Only accept
// a direction at the end of a clause with an optional magnitude and date.
const closing = /^\s*(will|should|to)\s+(?:close|finish|end the (?:day|session))\s+(higher|lower|up|down|(?:in the )?green|(?:in the )?red)(?:\s+(?:by\s+)?\d+(?:\.\d+)?%)?(?:\s+(?:today|tomorrow|this (?:afternoon|session)))?\s*$/i;
const attributed = /\b(?:they|she|he|analysts?|strategists?|traders?|brokers?|report|forecast|model|desk|bank|someone|everyone)\b/i;
export function closingDirection(before: string, tail: string): "bullish" | "bearish" | undefined {
  const match = closing.exec(tail);
  if (!match || attributed.test(before)) return;
  if (match[1].toLowerCase() === "to" &&
      !/^\s*(?:(?:i|we)\s+expect|(?:i(?:['’]m| am)|we(?:['’]re| are))\s+expecting|expect(?:ing)?)\s+(?:the\s+)?$/i.test(before)) return;
  return /^(higher|up|(?:in the )?green)$/i.test(match[2]) ? "bullish" : "bearish";
}

// A price moving higher / lower needs a subject and a forecast verb.
// A second instrument, another metric, or an open-ended comparison at
// the end of the clause is not a prediction of this fund's price.
const move = /^\s*(will|should|to)\s+(?:move|go)\s+(higher|lower)(?:\s+(?:by\s+)?\d+(?:\.\d+)?%)?(?:\s+(?:today|tomorrow|this (?:afternoon|session)))?\s*$/i;
export function priceMoveDirection(before:string, tail:string):"bullish"|"bearish"|undefined {
  const match=move.exec(tail);
  if (!match || attributed.test(before)) return;
  const expectation=/^\s*(?:(?:i|we)\s+expect|(?:i(?:['’]m| am)|we(?:['’]re| are))\s+expecting|expect(?:ing)?)\s+(?:the\s+)?$/i;
  if (!expectation.test(before) && (match[1].toLowerCase()==="to" ||
      !/^\s*(?:(?:i|we)\s+(?:think|believe|predict)\s+(?:that\s+)?)?(?:the\s+)?$/i.test(before))) return;
  return match[2].toLowerCase()==="higher"?"bullish":"bearish";
}
