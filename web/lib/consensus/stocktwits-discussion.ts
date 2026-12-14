import { X_STANCE_METHOD, MINIMUM_PARTICIPANTS, type CueCounts, type LanguageCue } from "./bluesky.ts";
import { FUND_TONE_METHOD } from "./fund-tone.ts";
import { CLAIM_METHOD } from "./direct-fund-claims.ts";

export const discussionMethod = "stocktwits-current-discussion-v1";
export const sampleSize = 120;
export const comparisonSize = 480;
export const comparisonScope = "stocktwits-equal-depth-v1";
export const maxLookback = 7 * 86_400_000;
export const hour = 3_600_000;
type Contribution = {
  text: string; author: number; at: number; cue: LanguageCue; claim: LanguageCue;
  tone: LanguageCue; tag: "upward" | "downward" | null;
};
export type Recent = {
  raw: number;
  state: "depth" | "week" | "end" | "invalid" | null;
  posts: Contribution[];
};
export const startRecent = (): Recent => ({ raw: 0, state: null, posts: [] });

// Raw stream depth is fixed before message selection. Excluded messages and
// repeated authors consume a slot, just like the first message from an author.
// No ID, text or individual time goes into the receipt.
export function addRecent(sample: Recent, at: number, cutoff: number, post: () => Contribution | null) {
  if (sample.state || at > cutoff) return;
  if (at <= cutoff - maxLookback) {
    sample.state = "week";
    return;
  }
  try {
    const item = post();
    if (item) sample.posts.push(item);
    sample.raw++;
    if (sample.raw === sampleSize) sample.state = "depth";
  } catch {
    // A bad record older than 24 hours cannot erase the ordinary daily reading.
    sample.state = "invalid";
  }
}

const blank = (): CueCounts => ({ upward: 0, downward: 0, mixed: 0, unclassified: 0 });

export function summarizeDiscussion(rows: readonly Contribution[]) {
  const byText = new Map<string, number>();
  for (const row of rows) {
    const seen = byText.get(row.text);
    byText.set(row.text, seen === undefined || seen === row.author ? row.author : -1);
  }
  const people = new Set<number>(), tone = blank(), explicit = blank();
  const tags = { upward: 0, downward: 0 }, direct = { upward: 0, downward: 0 };
  for (const row of rows) {
    if (byText.get(row.text) !== row.author || people.has(row.author)) continue;
    people.add(row.author);
    tone[row.tone]++;
    explicit[row.cue]++;
    if (row.tag) tags[row.tag]++;
    if (row.claim === "upward" || row.claim === "downward") direct[row.claim]++;
  }
  if (people.size < MINIMUM_PARTICIPANTS) return null;
  return { people: people.size, tone, explicit,
    tags: tags.upward + tags.downward >= MINIMUM_PARTICIPANTS ? tags : null,
    direct: direct.upward + direct.downward >= MINIMUM_PARTICIPANTS ? direct : null };
}

type Frame = { symbol: string; state: string | null; observations: Contribution[]; lastAt: number; recent: Recent };
export function discussionWindows(frame: Frame, cutoff: number) {
  // The server must have returned an unbroken chain past the required
  // boundary. Exhaustion of the shared budget is not proof of a full day.
  const healthy = ["window", "end", "page_limit"].includes(frame.state ?? "");
  const short = healthy && (frame.state === "end" || frame.lastAt <= cutoff - hour);
  const daily = healthy && frame.state !== "page_limit";
  const recent = frame.recent;
  const reason = healthy && recent.state !== "invalid" ? recent.state : null;
  return {
    fund: frame.symbol,
    hour: short ? { summary: summarizeDiscussion(frame.observations.filter(r => r.at > cutoff - hour)) } : null,
    day: daily ? { summary: summarizeDiscussion(frame.observations) } : null,
    recent: reason ? { stop: reason, summary: summarizeDiscussion(recent.posts) } : null,
  };
}

export function discussionReport(frames: Frame[], cutoff: number) {
  return {
    method: discussionMethod, text: X_STANCE_METHOD, tone: FUND_TONE_METHOD, claims: CLAIM_METHOD,
    size: sampleSize, maxAgeDays: 7, rows: frames.map(frame => discussionWindows(frame, cutoff)),
  };
}
