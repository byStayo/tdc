import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ANALYST_ID } from "./analyst-ratings.ts";
import { priorRatingSession, witnessedRatingPair } from "./analyst-study.ts";
import { AUCTION_SOURCE_DIRECTORY, replayAuctionDispersion, TREASURY_ANNOUNCED } from "./auction-dispersion-source.ts";
import { DEALER_DIRECTORY, replayDealerStudySources } from "./dealer-study-sources.ts";
import { latestFlow } from "./etf-flow-window.ts";
import { replayFlowPeers } from "./etf-flow-peers.ts";
import { flowEligibleForSession } from "./etf-flow-study.ts";
import { outcomeWindowSessions } from "./evaluation.ts";
import { availableExchangeSessions, exchangeSession, REVIEWED_EXCHANGE_THROUGH } from "./exchange-calendar.ts";
import { latestFirstRateSession } from "./firstrate.ts";
import { digest, validateSnapshot } from "./history.ts";
import { optionPressureInput } from "./option-pressure-study.ts";
import { inflationOddsInput } from "./inflation-odds-study.ts";
import { volatilityDisagreement } from "./market-history-volatility.ts";
import { readPreviousPremarketFeature } from "./previous-premarket-features.ts";
import { PRIMARY_DEALER_POSITION_ID } from "./primary-dealer-positions.ts";
import { previewFamilyInputs, type FeatureLane } from "./prospective-family-features.ts";
import type { studyReadiness } from "./study-readiness.ts";
import { newYorkDate } from "./time.ts";
import { taiwanOpenAt, TWSE_SECTOR_ID } from "./twse-sector.ts";
import { replayTwseSector } from "./twse-sector-source.ts";
import { sectorTargetDate } from "./twse-sector-study.ts";
import type { HistoryEntry, Snapshot } from "./types.ts";

type Progress = Awaited<ReturnType<typeof studyReadiness>>;
type Cohort = Progress["rows"][number];
type State = "matched" | "calendar" | "missing" | "review";
type Result = { state: State; detail: string };
const matched: Result = { state: "matched", detail: "The saved source matches this target. Enrollment still requires the opening-day checks." };
const calendar = (detail: string): Result => ({ state: "calendar", detail });
const missing = (detail: string): Result => ({ state: "missing", detail });
const review = (detail: string): Result => ({ state: "review", detail });
const failed = review("The private source record could not be verified. Inspect the original and its cutoff.");
const laneOf = (family: string): FeatureLane | undefined =>
  family === "earnings" || family === "retail" ? family :
    ["technicals", "options", "news"].includes(family) ? "core" : undefined;

function describe(reason: string | null): Result {
  switch (reason) {
    case null: return matched;
    case "outside-survey-release-target": return calendar("Wait for the next New York Fed household survey release.");
    case "outside-payroll-release-target": return calendar("Only the first session following the payroll release qualifies.");
    case "outside-earnings-release-target": return calendar("No qualifying issuer result for this open.");
    case "short-earnings-target": return calendar("This earnings study needs a full session.");
    case "release-predates-registration": return calendar("Wait for a release after the study registration.");
    case "earnings-confirmation-pending": return missing("Issuer results still need matching guidance and source confirmation.");
    case "guidance-not-pinned-before-results": return missing("The next issuer guidance must be saved before results arrive.");
    case "not-immediately-prior-session":
    case "premarket-is-not-the-immediately-prior-session":
    case "regular-range-is-not-the-immediately-prior-session":
    case "source-stale-at-entry": return missing("Refresh the prior session. This reading is too old for the target open.");
    case "fund-premarket-not-issued-as-available": return missing("The previous premarket session is absent from the edition.");
    case "fund-regular-range-not-issued": return missing("The regular-session range is absent from the edition.");
    case "regular-range-sources-disagree": return review("Two verified sources place the close in different parts of the range.");
    case "as-issued-input-unavailable": return missing("A required observation is absent from the published edition.");
    case "insufficient-prior-closes": return missing("Verify six consecutive closing prices to compute the two comparisons.");
    case "missing-feature-registration": return review("The feature registration is missing. Check it before the next eligible open.");
    case "native-proof-missing": return missing("The private source record for this edition is missing.");
    default: return failed;
  }
}

/** Inspect the latest as-issued inputs. Never synthesize a witness, write an
 * enrollment or read outcome values, phase members, weights or holdouts. */
export async function readStudyArchive(root:string,edition:string,asOf:string) {
  if (!/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(edition) ||
      new Date(asOf).toISOString() !== asOf || asOf > new Date().toISOString()) throw Error("Invalid source check clock or edition");
  const source = join(root, "public/consensus");
  const index: HistoryEntry[] = JSON.parse(await readFile(join(source, "index.json"), "utf8"));
  const snapshot: Snapshot = JSON.parse(await readFile(join(source, edition + ".json"), "utf8"));
  const last = index.at(-1);
  validateSnapshot(snapshot, "archive");
  if (last?.id !== edition || snapshot.id !== edition || snapshot.issuedAt !== last.issuedAt || snapshot.issuedAt > asOf ||
      snapshot.engineVersion !== last.engineVersion || digest(snapshot) !== last.sha256)
    throw Error("Study preview must use the verified current archive");
  return snapshot;
}

export async function previewStudyInputs(root: string, progress: Progress, edition: string, asOf: string) {
  const snapshot=await readStudyArchive(root,edition,asOf);
  const dates = availableExchangeSessions(newYorkDate(snapshot.issuedAt), REVIEWED_EXCHANGE_THROUGH);
  const session = outcomeWindowSessions(snapshot.issuedAt, "daily", dates)[0] ?? null;
  const clock = session && exchangeSession(session);
  const lanes = new Map<FeatureLane, ReturnType<typeof previewFamilyInputs>>();
  const optionChecks=new Map<string,ReturnType<typeof optionPressureInput>>();
  const check = async ({ family, instrument, registeredAt, stage }: Cohort): Promise<Result> => {
    if (!registeredAt || registeredAt > asOf || stage === "private_evidence_needs_review")
      return review("Check the private registration and phase records.");
    if (!session || !clock) return review("The calendar cannot establish the next target.");
    if (clock.openAt <= asOf) return missing("This open has passed. A newer public edition is required.");
    if (Date.parse(clock.closeAt) - Date.parse(clock.openAt) !== 390 * 60000)
      return calendar("The registered comparison requires a full session.");
    if (family==="options" && instrument!=="SPY") {
      if (!optionChecks.has(registeredAt)) optionChecks.set(registeredAt,optionPressureInput(root,snapshot,session,registeredAt));
      const result=await optionChecks.get(registeredAt)!;
      if (result.reason==="clock") return missing("Use a newly captured window for the prior session after registration.");
      if (result.reason==="missing") return missing("Publish the five verified option windows for the preceding session.");
      return result.reason===null && result.points.some(p=>p.instrument===instrument) ? matched : failed;
    }
    const lane = laneOf(family);
    if (lane) {
      if (!lanes.has(lane)) lanes.set(lane, previewFamilyInputs(root, snapshot, session, lane));
      const input = (await lanes.get(lane)!).find(row => row.instrument === instrument && row.family === family);
      if (family === "options" && input?.reason === "as-issued-input-unavailable") {
        const folder = join(root, ".consensus/private-volatility-indices");
        const day = latestFirstRateSession(clock.openAt);
        const issues = await Promise.all((["VIX", "VIX9D", "VIX3M"] as const).map(s =>
          volatilityDisagreement(folder, s, day, asOf)));
        const messages = issues.flatMap(item => {
          if (!item) return [];
          const prior = item.earlierAgreement.length;
          const dates = item.differences.length <= 5 ? item.differences.join(", ") :
            item.differences.length + " sessions from " + item.differences[0] + " to " + item.differences.at(-1);
          return [item.symbol + " closes differ from Cboe on " + dates + ". " +
            (prior ? "Earlier records agreed on " + prior + " of those dates. " : "") +
            (item.outsideWindow ? "These dates leave the 61-session window on " + item.outsideWindow + "." : "")];
        });
        if (messages.length) return review(messages.join(" ") + " Recheck both feeds for corrections.");
      }
      return input ? describe(input.reason) : failed;
    }
    const signal = (id: string) => snapshot.signals.find(s => s.id === id && s.status === "available");
    if (family === "premarket") {
      const p = await readPreviousPremarketFeature(root, snapshot, instrument, session);
      return p.status === "available" ? matched : describe(p.reason);
    }
    if (family === "capital") {
      const dated = signal("etfiq-flow-" + instrument);
      const s = dated && latestFlow(dated);
      if (!s?.etfFlowPeers) return missing("The saved flow and peer comparison is missing.");
      if (!flowEligibleForSession(s, session) || s.etfFlowPeers.observedThrough <= registeredAt)
        return missing("Need the previous session’s share count, peer group and preceding NAV.");
      await replayFlowPeers(root, s, instrument, snapshot.cutoff);
      return matched;
    }
    if (family === "international") {
      const date = sectorTargetDate(session);
      if (!date || taiwanOpenAt(date) <= registeredAt) return calendar("Wait for the next eligible Taiwan session.");
      const s = signal(TWSE_SECTOR_ID);
      if (!s || s.source.observedAt !== date || latestFirstRateSession(snapshot.cutoff) !== date)
        return missing("Need Taiwan semiconductor and broad index observations for the preceding session.");
      return await replayTwseSector(root, s, snapshot.cutoff) ? matched : failed;
    }
    if (family === "analysts") {
      if (!priorRatingSession(session)) return calendar("Requires consecutive full trading days in the same month with no intervening calendar day.");
      const s = signal(ANALYST_ID);
      if (!s?.source.observedAt || newYorkDate(s.source.observedAt) !== session)
        return missing("A new morning ratings count is needed before this open.");
      return (await witnessedRatingPair(root, session, edition)).length ? matched :
        missing("Both ratings counts must have separate public witnesses before their own opening bells.");
    }
    if (family === "institutions") {
      const s = signal(PRIMARY_DEALER_POSITION_ID);
      if (!s) return missing("The weekly New York Fed dealer report is missing.");
      const p = await replayDealerStudySources(join(root, DEALER_DIRECTORY), s, session, snapshot.cutoff);
      return p && p.nativeAt > registeredAt ? matched :
        calendar("Needs two comparable dealer reports and a verified roster before the first eligible open.");
    }
    if (family === "events" && instrument === "SPY") {
      const input = await inflationOddsInput(root, snapshot, session, registeredAt);
      switch (input.reason) {
        case null: return {state:"matched", detail:"Verified core CPI odds against the previous BLS rate. Await the morning witness."};
        case "calendar": return calendar("The inflation study needs a full session.");
        case "release": return calendar("Wait for a new first-release CPI reference and a later contract.");
        case "clock": return missing("Need core CPI odds after registration and the prior close, less than 24 hours old at the open.");
        case "missing": return missing("Need the exact core CPI contract at the previous BLS rate with positive trading volume.");
      }
    }
    if (family === "events" && instrument === "TLT") {
      const s = signal("treasury-calendar");
      if (!s || s.family !== "events" || s.source.url !== TREASURY_ANNOUNCED || !s.source.sha256)
        return missing("The announced Treasury auction calendar is missing.");
      const p = await replayAuctionDispersion(join(root, AUCTION_SOURCE_DIRECTORY), registeredAt, session,
        { sha256: s.source.sha256, retrievedAt: s.source.retrievedAt }, snapshot.cutoff);
      return p && p.observedThrough > registeredAt ? matched :
        calendar("Requires an eligible Treasury auction with the prior three comparable awards.");
    }
    return failed;
  };
  const rows = await Promise.all(progress.rows.map(async r => ({
    family: r.family, instrument: r.instrument, ...await check(r).catch(() => failed),
  })));
  return { session, edition, asOf, rows, matched: rows.filter(r => r.state === "matched").length };
}

export type InputPreview = Awaited<ReturnType<typeof previewStudyInputs>>;
