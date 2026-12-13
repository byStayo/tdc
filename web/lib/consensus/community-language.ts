import { MINIMUM_PARTICIPANTS, type LanguageCue } from "./bluesky.ts";
import { directFundClaim } from "./direct-fund-claims.ts";
import type { Polarity } from "./financial-lexicon.ts";
import { financeLanguage, FINANCIAL_LANGUAGE_METHOD } from "./fund-finance-language.ts";
import { fundOutlook } from "./fund-outlook.ts";
import type { Instrument } from "./types.ts";

type Fund = Exclude<Instrument, "MARKET">;
export const COMMUNITY_LANGUAGE_METHOD = "bluesky-selected-language-v1";
const indexNames: Record<Fund, RegExp | null> = {
  SPY: /\$SPX\b|\bS\s*&\s*P\s*500\b/gi,
  QQQ: /\$NDX\b|\bNASDAQ\s*100\b/gi,
  DIA: /\$DJI\b|\bDOW\s+JONES(?:\s+INDUSTRIAL\s+AVERAGE)?\b/gi,
  IWM: /\$RUT\b|\bRUSSELL\s*2000\b/gi,
  TLT: null,
};
const link = /https?:\/\/\S+/gi;
const reject = /\b(?:index funds?|futures?|earnings|multiples?|dividends?|weights?|volatility|companies|constituents?|options?|calls?|puts?|yields?|rates?|federal reserve|stocks?|shares?|tracking|inverse|leveraged|revenue|profits?|news|reported|says|said|yesterday)\b|[/@#?"“”]/i;

// Apply the same sentence rules to a named index in isolation. Preserve the
// distinction between a view of that index and a direct statement about an ETF.
export function explicitSubject(text: string, fund: Fund) {
  const clean = text.replace(link, " ").normalize("NFKC").trim();
  if (!clean || clean.length > 750 || reject.test(clean)) return null;
  const name = indexNames[fund];
  const hasIndex = name && clean.search(name) >= 0;
  const ticker = "$" + fund;
  if (hasIndex && new RegExp("\\$" + fund + "\\b", "i").test(clean)) return null;
  const normalized = hasIndex ? clean.replace(name, () => ticker) : clean;
  if (!new RegExp("\\$" + fund + "\\b", "i").test(normalized)) return null;
  const signals = [fundOutlook(normalized, fund).cue, directFundClaim(normalized, fund)];
  if (signals.includes("mixed")) return null;
  const sides = new Set(signals.filter(x => x === "upward" || x === "downward"));
  if (sides.size !== 1) return null;
  return { subject: hasIndex ? "index" as const : "fund" as const,
    side: [...sides][0] };
}

// No text, keys or tags leave this step. The financial vocabulary measures
// tone in a discussion, including realized moves, never a forecast.
export function communityLanguage(text: string, instruments: Instrument[], lexicon: Polarity | null, diagnostic = true) {
  const direct = instruments.length === 2 && instruments[0] === "MARKET" ? instruments[1] : null;
  const claim = diagnostic && direct && direct !== "MARKET" ? explicitSubject(text, direct) : null;
  const tone = lexicon ? financeLanguage(text, lexicon) : null;
  return { claim, tone };
}
type Entry = {
  actor: string; instruments: Instrument[];
  cues: Partial<Record<Instrument, LanguageCue>>;
  languageCheck: ReturnType<typeof communityLanguage> | null;
};
function breakdown(up: number, down: number) {
  return up + down < MINIMUM_PARTICIPANTS ? null : { upward: up, downward: down };
}

// Called on the same confirmed, copy-filtered rows as the main sample,
// newest first. Never replace an inconclusive latest post by an older call.
export function compareCommunityLanguage(rows: Entry[], instrument: Instrument, hasVocabulary: boolean) {
  const actors = new Set<string>();
  let pos = 0, neg = 0, fundUp = 0, fundDown = 0, indexUp = 0, indexDown = 0;
  let newUp = 0, newDown = 0;
  for (const row of rows) {
    if (!row.instruments.includes(instrument) || actors.has(row.actor)) continue;
    actors.add(row.actor);
    const check = row.languageCheck;
    if (!check) continue;
    // The market reading assesses language in the full selected discussion.
    // Per-fund tone needs a single named subject among the five tracked funds.
    if (instrument === "MARKET" || row.instruments.length === 2) {
      if (check.tone === "positive") pos++;
      if (check.tone === "negative") neg++;
    }
    const claim = check.claim;
    if (!claim) continue;
    const up = claim.side === "upward";
    if (claim.subject === "index") { if (up) indexUp++; else indexDown++; }
    else { if (up) fundUp++; else fundDown++; }
    if ((row.cues[instrument] ?? "unclassified") === "unclassified") {
      if (up) newUp++; else newDown++;
    }
  }
  if (actors.size < MINIMUM_PARTICIPANTS) return null;
  const mood = breakdown(pos, neg);
  return { method: COMMUNITY_LANGUAGE_METHOD, participants: actors.size,
    vocabulary: hasVocabulary ? FINANCIAL_LANGUAGE_METHOD : null,
    discussionTone: hasVocabulary && mood ? { positive: mood.upward, negative: mood.downward } : null,
    fundStatements: breakdown(fundUp, fundDown), indexStatements: breakdown(indexUp, indexDown),
    additionalStatements: breakdown(newUp, newDown) };
}
