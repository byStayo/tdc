import type { Instrument } from "./types.ts";
import type { LanguageCue } from "./bluesky.ts";
import { xDisplayText } from "./x-post-text.ts";
import { otherAssetContext } from "./social-asset.ts";

type Fund = Exclude<Instrument, "MARKET">;
const none = "unclassified" as const;
const timing = "(?: (?:here|today|now|tomorrow|this week|next week|at the open|by (?:the )?(?:open|close|friday)))?";
const timed = new RegExp("^" + timing + "$");
const stance = new RegExp("^(?:i'm |i am |i remain |i'm staying |remaining |i'm keeping my |keeping my |i'm holding |holding |i'm adding to my |adding to my )?(?:still |very |net |currently |now )?(long|short)(?: on)?(?: position)?"
  + timing + "$");
const entry = new RegExp("^(?:(?:i'm |i am )?(buying|accumulating|shorting|adding to my long|adding to my short)(?: (?:shares|more|more shares))?(?: of)?|(?:i )?(?:just )?(went long|went short|opened a long|opened a short|initiated a long|initiated a short)(?: position)?(?: in)?)"
  + timing + "$");
const price = "\\$?([1-9]\\d{0,4}(?:\\.\\d{1,4})?)";
const path = new RegExp("^(?:i expect (?:it )?to|i think (?:it )?will|(?:it )?(?:will|should)) move from "
  + price + " to " + price + timing + "$");
const level = new RegExp("^(?:is |it's )?(?:currently |now )?(?:trading )?at " + price
  + "(?:, |,| )(?:my (?:price )?target(?: is)?|i expect (?:it )?(?:to )?(?:reach|hit)) " + price + timing + "$");

/** Private tag diagnostic. No inferred spot price, market outcome, tag or author input.
 * A stated holding describes exposure. Even a clear exposure is not a forward call. */
export function expressedPosition(input: string, fund: Fund): LanguageCue {
  if (!input || input.length > 1200 || otherAssetContext(input)) return none;
  const line = xDisplayText(input).normalize("NFKC").toLowerCase().replace(/’/g, "'")
    .replace(/\s+/g, " ").trim();
  // Only accept complete, first-person or ticker-heading statements. Do not strip
  // qualifiers, derivatives, other subjects, attributions, clauses or negations.
  const tags = line.match(/\$[\p{L}][\p{L}\p{N}_]*(?:\.[\p{L}\p{N}_]+)?/gu);
  const ticker = "$" + fund.toLowerCase();
  if (tags?.length !== 1 || tags[0] !== ticker || /[\p{L}\p{N}_$]\$/u.test(line) ||
      !/^[a-z0-9 '$.,!:]+$/.test(line)) return none;
  const index = line.indexOf(ticker);
  const before = line.slice(0, index).trim();
  const after = line.slice(index + ticker.length).replace(/[.!]+$/, "").replace(/^[,:]\s*/, "").trim();
  const phrase = [before, after].filter(Boolean).join(" ").replace(/ +/g, " ");
  // The cashtag must be the object or a heading. Reject a cashtag splitting a word
  // or a number, or inserted between unrelated parts of a sentence.
  if (index && line[index - 1] !== " " ||
    !/^(?:[ ,:.!]|$)/.test(line.slice(index + ticker.length))) return none;
  const prices = path.exec(phrase) ?? level.exec(phrase);
  if (prices) {
    if (before && !["i expect", "i think"].includes(before)) return none;
    const [a, b] = prices.slice(1, 3).map(Number);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a > 99999 || b > 99999 || a === b) return none;
    return b > a ? "upward" : "downward";
  }
  const action = stance.exec(phrase) ?? entry.exec(phrase);
  if (!action || before && after && !timed.test(" " + after)) return none;
  const position = action[1] || action[2];
  return /short/.test(position) ? "downward" : "upward";
}
