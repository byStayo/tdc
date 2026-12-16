import { MINIMUM_PARTICIPANTS } from "./bluesky.ts";
import { INSTRUMENTS, type Instrument } from "./types.ts";
import { otherAssetContext } from "./social-asset.ts";

type Fund = Exclude<Instrument, "MARKET">;
const instruments = INSTRUMENTS.filter((i): i is Fund => i !== "MARKET");
const fundNames: Record<Fund, RegExp> = {
  SPY: /\bSPDR S\s*&\s*P 500 ETF Trust\b/i,
  QQQ: /\bInvesco QQQ(?: Trust| ETF)?\b(?![ -](?:M|Mini|Next|Equal)\b)/i,
  IWM: /\biShares Russell 2000 ETF\b/i,
  DIA: /\bSPDR Dow Jones Industrial Average ETF Trust\b/i,
  TLT: /\biShares 20\s*\+ Year Treasury Bond ETF\b/i,
};
const benchmarks: Partial<Record<Fund, RegExp>> = {
  SPY: /\bS\s*&\s*P\s*-\s*500\b/i,
  QQQ: /\bNasdaq\s*-\s*100\b/i,
  IWM: /\bRussell\s*-\s*2000\b/i,
  DIA: /(?<![\p{L}\p{N}_./])[$#]?DJIA(?![\p{L}\p{N}_]|[.-][\p{L}\p{N}])/u,
};
const symbol = /(?<![\p{L}\p{N}_.$/])#?(SPY|QQQ|IWM|DIA|TLT)(?![\p{L}\p{N}_/]|[.:-][\p{L}\p{N}_])/gu;
const before = /\b(?:bullish on|bearish on|long|short|shares of|ETF(?: ticker)?:?|trading|bought|sold|buying|selling)\s+$/i;
const after = /^\s+(?:ETF\b|shares\b|puts?\b|calls?\b|options?\b|(?:opened|closed|trading|trades) at \$\d|\$?\d+(?:\.\d+)?[CP]\b)/i;

// A broader count of discussion, never input to a direction classifier.
// Bare, capitalized tickers need a directly attached financial expression.
// Do not infer TLT from bond yields, duration or Treasury index names.
export function additionalTopics(text: string): Fund[] {
  if (otherAssetContext(text)) return [];
  const clean = text.normalize("NFKC").replace(/(?:https?:\/\/|www\.|@)\S+/gi, " ")
    .replace(/[‐‑‒–—−]/g, "-").replace(/\s+/gu, " ");
  const names = new Set(instruments.filter(i => fundNames[i].test(clean) || benchmarks[i]?.test(clean)));
  for (const m of clean.matchAll(symbol)) {
    if (before.test(clean.slice(0, m.index)) || after.test(clean.slice(m.index + m[0].length)))
      names.add(m[1] as Fund);
  }
  return instruments.filter(i => names.has(i));
}

type Row = { actor: string; instruments: Instrument[]; addedTopics: Fund[] };

// Work only with still-visible, deduplicated posts. Exclude anyone already
// represented in that subject, even if their first matching post was older.
// Only release a count for the new group if it alone clears the privacy floor.
export function extraDiscussion(rows: readonly Row[]) {
  const eligible = INSTRUMENTS.map(instrument => {
    const existing = new Set(rows.filter(r => r.instruments.includes(instrument)).map(r => r.actor));
    const added = new Set(rows.filter(r => !existing.has(r.actor) &&
      (instrument === "MARKET" ? r.addedTopics.length : r.addedTopics.includes(instrument))).map(r => r.actor));
    return { instrument, additionalParticipants: added.size >= MINIMUM_PARTICIPANTS ? added.size : null };
  });
  return { method: "bluesky-additional-topics-v1", eligible };
}
