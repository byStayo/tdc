/** Pure validation of one private current receipt. Never retain source content. */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { FROZEN_X_METHOD, X_STANCE_METHOD, MINIMUM_PARTICIPANTS as minimum, type CueCounts } from "./bluesky.ts";
import { CLAIM_METHOD } from "./direct-fund-claims.ts";
import { FUND_TONE_METHOD } from "./fund-tone.ts";
import { comparisonScope, comparisonSize, discussionMethod, maxLookback, sampleSize, type discussionReport } from "./stocktwits-discussion.ts";
import {validContext,type ContextCheck} from "./fund-context.ts";
import { validTaggedCheck, type TaggedCheck } from "./stocktwits-tagged.ts";
import { validFundCheck, type FundCheck } from "./stocktwits-views.ts";
import { INSTRUMENTS } from "./types.ts";

const funds = INSTRUMENTS.slice(1);
const day = 86_400_000;
type Clock = { cutoff: string; expiresAt: string };
// Prior packets already on disk retain their own clock and sample hash.
// No fresh visit can be submitted under the previous classifier.
function textVersion(method:string, cutoff:string) {
  return method===X_STANCE_METHOD || (method===FROZEN_X_METHOD && cutoff<"2026-12-16T01:27:00.000Z");
}
type Discussion = ReturnType<typeof discussionReport>;
type Summary = NonNullable<Discussion["rows"][number]["day"]>["summary"];
export type SavedDiscussion = Clock & {
  method: string; privateOnly: boolean; minimum: number; textMethod: string; toneMethod: string; claimMethod: string;
  readings: { instrument: string; state: string; complete: boolean; participants: number | null;
    text: CueCounts | null; tone?: { text: CueCounts } | null; taggedParticipants: number | null;
    claims: { direct: { upward: number; downward: number } } | null;
    tagVsText: { upward: CueCounts; downward: CueCounts } | null }[];
  discussion: Discussion;
};

export const instant = (s: unknown): s is string => typeof s === "string" && Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString() === s;
export const validNatural = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
export const fresh = (f: Clock, now: string, wholeDay = true) => {
  if (!instant(f?.cutoff) || !instant(f?.expiresAt) || f.cutoff > now || f.expiresAt <= now) return false;
  const span = Date.parse(f.expiresAt) - Date.parse(f.cutoff);
  return wholeDay ? span === day : span > 0 && span <= day;
};
const exact = (value: unknown, keys: string) => value && typeof value === "object" &&
  Object.keys(value).sort().join(",") === keys;
export function cues(value: CueCounts | null, total: number) {
  return !!value && exact(value, "downward,mixed,unclassified,upward") &&
    Object.values(value).every(validNatural) && value.upward + value.downward + value.mixed + value.unclassified === total;
}
function validSummary(summary: Summary, cap: number) {
  if (summary === null) return true;
  if (!summary || !exact(summary, "direct,explicit,people,tags,tone") ||
      !validNatural(summary.people) || summary.people < minimum || summary.people > cap ||
      !cues(summary.tone, summary.people) || !cues(summary.explicit, summary.people)) return false;
  return [summary.direct, summary.tags].every(c => c === null || c && exact(c, "downward,upward") &&
    validNatural(c.upward) && validNatural(c.downward) && c.upward + c.downward >= minimum && c.upward + c.downward <= summary.people);
}

function sameReading(sample: Summary, known: SavedDiscussion["readings"][number]) {
  if (!validNatural(known.participants) || !validNatural(known.taggedParticipants) ||
      known.taggedParticipants > known.participants || !!sample !== (known.participants >= minimum)) return false;
  // Two independent summaries must agree on direction, even when a change preserves every total.
  if (sample?.tags) {
    const cross = known.tagVsText;
    if (!cross || !cues(cross.upward, sample.tags.upward) || !cues(cross.downward, sample.tags.downward) ||
        (Object.keys(sample.explicit) as (keyof CueCounts)[]).some(label =>
          cross.upward[label] + cross.downward[label] > sample.explicit[label])) return false;
  }
  if (!!sample?.tags !== !!known.tagVsText ||
      !isDeepStrictEqual(sample?.direct ?? null, known.claims?.direct ?? null)) return false;
  return !sample || (sample.people === known.participants && isDeepStrictEqual(sample.explicit, known.text) &&
    isDeepStrictEqual(sample.tone, known.tone?.text) &&
    (sample.tags ? sample.tags.upward + sample.tags.downward === known.taggedParticipants :
      known.taggedParticipants < minimum));
}

export function currentStockDiscussion(record: SavedDiscussion | null, now: string) {
  if (!record || !instant(now) || !fresh(record, now) || record.privateOnly !== true ||
      record.method !== "stocktwits-native-single-fund-v2" || record.minimum !== minimum ||
      record.toneMethod !== FUND_TONE_METHOD || record.claimMethod !== CLAIM_METHOD ||
      !textVersion(record.textMethod,record.cutoff)) return null;
  const d = record.discussion;
  if (d?.method !== discussionMethod || d.text !== record.textMethod || d.claims !== CLAIM_METHOD ||
      d.tone !== FUND_TONE_METHOD || d.size !== sampleSize || d.maxAgeDays !== 7 ||
      !Array.isArray(d.rows) || d.rows.length !== funds.length ||
      !Array.isArray(record.readings) || record.readings.length !== funds.length) return null;
  for (const [i, fund] of funds.entries()) {
    const row = d.rows[i], known = record.readings[i];
    if (!row || !exact(row, "day,fund,hour,recent") || row.fund !== fund || known?.instrument !== fund ||
        (row.recent !== null && (!row.recent || !exact(row.recent, "stop,summary") ||
         !["depth", "end", "week"].includes(row.recent.stop) || !validSummary(row.recent.summary, sampleSize))) ||
        [row.day, row.hour].some(window => window !== null &&
          (!window || !exact(window, "summary") || !validSummary(window.summary, 3000)))) return null;
    const complete = known.state === "end" || known.state === "window";
    if (complete !== known.complete || complete !== !!row.day || complete && !row.hour ||
        !complete && known.state !== "page_limit" && (row.hour || row.recent)) return null;
    if (complete && !sameReading(row.day!.summary, known)) return null;
  }
  return { cutoff: record.cutoff, expiresAt: record.expiresAt, size: d.size, maxAgeDays: d.maxAgeDays, rows: d.rows };
}

/** Only delivery flags may reach the static owner board. */
export function discussionStatus(record: SavedDiscussion | null, now: string) {
  const report = currentStockDiscussion(record, now);
  if (!report) return null;
  const state = (w: { summary: Summary } | null) => !w ? "Incomplete" : !w.summary ? "Below minimum" :
    w.summary.tags ? "Text and tags" : "Text sample";
  return {
    cutoff: report.cutoff, expiresAt: report.expiresAt,
    rows: report.rows.map(r => ({ fund: r.fund, hour: state(r.hour), day: state(r.day), recent: state(r.recent) })),
  };
}

export type SavedFixedSample = Omit<SavedDiscussion, "discussion" | "readings"> & {
  delivery?: { checkedAt:string; sha256:string };
  status: string;
  size: number;
  maxAgeDays: number;
  attempts: number;
  rows: {fund: string; stop: string; summary: Summary}[];
  readings: (SavedDiscussion["readings"][number] & {
    pages: number; received: number; withinWindow: number | null; originals: number | null;
    fundCheck?: FundCheck;
    taggedSample?: TaggedCheck;
    fundContext?: ContextCheck;
  })[];
};

// The observation cutoff precedes the network visit. Keep its completion
// time separate, with the same 24-hour expiry as the underlying sample.
function deliveryHash(sample:SavedFixedSample, checkedAt:string) {
  return createHash("sha256").update(JSON.stringify(["stocktwits-delivery-v1",checkedAt,sample])).digest("hex");
}

export function fixedDelivery(sample:SavedFixedSample) {
  const checkedAt=new Date().toISOString();
  if (sample.delivery!==undefined || !currentFixedSample(sample,checkedAt))
    throw Error("Only an original, complete and current delivery can be checked");
  return {...sample,delivery:{checkedAt,sha256:deliveryHash(sample,checkedAt)}};
}

export function currentFixedSample(saved: SavedFixedSample | null, asOf: string) {
  if (!saved || !instant(asOf) || !fresh(saved, asOf) || saved.privateOnly !== true ||
      saved.method !== comparisonScope || saved.minimum !== minimum || saved.status !== "ok" ||
      saved.claimMethod !== CLAIM_METHOD || !textVersion(saved.textMethod,saved.cutoff) ||
      saved.toneMethod !== FUND_TONE_METHOD || saved.size !== comparisonSize || saved.maxAgeDays !== maxLookback / day ||
      !validNatural(saved.attempts) || saved.attempts > 100 || !Array.isArray(saved.rows) ||
      saved.rows.length !== funds.length || !Array.isArray(saved.readings) || saved.readings.length !== funds.length) return null;
  if (saved.delivery!==undefined) {
    const {delivery,...sample}=saved;
    if (!exact(delivery,"checkedAt,sha256") || !instant(delivery.checkedAt) ||
        delivery.checkedAt<sample.cutoff || delivery.checkedAt>asOf ||
        delivery.sha256!==deliveryHash(sample,delivery.checkedAt)) return null;
  }
  const context=saved.readings.some(r=>r?.fundContext!==undefined);
  const tagged = saved.readings.some(r=>r?.taggedSample !== undefined);
  let requests = 0;
  for (const [i, fund] of funds.entries()) {
    const row = saved.rows[i], r = saved.readings[i];
    if (!row || !exact(row, "fund,stop,summary") || row.fund !== fund || !["depth", "week", "end"].includes(row.stop) ||
        r?.instrument !== fund || r.complete !== true || r.state !== (row.stop === "end" ? "end" : "window") ||
        !validNatural(r.pages) || !r.pages || !validNatural(r.received) || r.received > 30 * r.pages ||
        !validNatural(r.withinWindow) || r.withinWindow > r.received || r.withinWindow > comparisonSize ||
        (row.stop === "depth") !== (r.withinWindow === comparisonSize) || row.stop === "week" && r.withinWindow >= r.received ||
        !validNatural(r.originals) || r.originals > r.withinWindow || !validNatural(r.participants) ||
        r.participants > r.originals || !validSummary(row.summary, comparisonSize) || !sameReading(row.summary, r)) return null;
    if (tagged && (!r.taggedSample || !validTaggedCheck(r.taggedSample,fund,saved.cutoff,
      r.participants,r.taggedParticipants))) return null;
    if(context&&(!r.fundContext||!r.taggedSample||!validContext(r.fundContext,fund,saved.cutoff,r.taggedSample)))
      return null;
    requests += r.pages;
  }
  if (requests !== saved.attempts) return null;
  const checks = saved.readings.map((r,i) => {
    if (!r.fundCheck || !validFundCheck(r.fundCheck, funds[i], saved.cutoff, saved.rows[i].summary)) return null;
    const score = r.fundCheck.result;
    return { fund: funds[i], financial: score?.finance ?? null, views: score?.positions ?? null };
  });
  // Keep older receipts readable. An incomplete comparison cannot qualify a subset of funds.
  return { cutoff: saved.cutoff, expiresAt: saved.expiresAt, size: saved.size, maxAgeDays: saved.maxAgeDays,
    rows: saved.rows, ...(checks.every(c => c !== null) ? { byFund: checks } : {}),
    ...(context&&saved.delivery?{contextFunds:saved.readings.map(r=>({
      fund:r.instrument,result:r.fundContext!.result,
    }))}:{}),
    ...(tagged && saved.delivery ? { taggedFunds: saved.readings.map(r => ({
      fund:r.instrument, result:r.taggedSample!.result,
    })) } : {}) };
}

export function fixedSampleStatus(saved: SavedFixedSample | null, asOf: string) {
  const result = currentFixedSample(saved, asOf);
  if (!result) return null;
  return {
    cutoff: result.cutoff, expiresAt: result.expiresAt,
    ...(saved?.delivery ? {verifiedAt:saved.delivery.checkedAt} : {}),
    rows: result.rows.map(({fund, stop, summary}, index) => {
      const scored = result.byFund?.[index].financial;
      const matches = scored?.comparison;
      return { fund, limit: stop === "depth" ? "480 posts" : stop === "week" ? "Seven days" : "End of feed",
        sample: summary ? String(summary.people) : "Below minimum",
        tags: summary?.tags ? String(summary.tags.upward + summary.tags.downward) : "Below minimum",
        financial: !result.byFund ? "Unchecked" : !scored ? "Below minimum" : String(scored.upward + scored.downward),
        // Keep match and majority rates in the expiring terminal reader only.
        paired: !result.byFund ? "Unchecked" : !matches ? "Below minimum" : String(matches.paired) };
    }),
  };
}
