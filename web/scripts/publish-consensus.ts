import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { durableJSON } from "../lib/publication-storage.ts";
import { preparedTreasuryDocuments } from "../lib/treasury-curve-editorial.ts";
import { collectSnapshot, publicText, refreshInflationAndMoney } from "../lib/consensus/collector.ts";
import { refreshPrivateCredit } from "../lib/consensus/private-credit.ts";
import { refreshAnalystRatings } from "../lib/consensus/analyst-ratings.ts";
import { refreshEtfFlows } from "../lib/consensus/etf-flows.ts";
import { loadFirstRatePremarket, loadFirstRateTechnicals, replaceFirstRatePremarket, replaceTechnicalSignals } from "../lib/consensus/firstrate.ts";
import {referenceForPublisher} from "../lib/consensus/cboe-website-access.ts";
import {unavailableIndexReferences} from "../lib/consensus/market-history-volatility.ts";
import {unavailableSettlementReference} from "../lib/consensus/vx-curve.ts";
import { CHART_PREFIX } from "../lib/consensus/regular-chart.ts";
import {isMove} from "../lib/consensus/etf-move-check.ts";
import {moveRows} from "../lib/consensus/etf-move-source.ts";
import { readChartEvidence, type ChartEvidence } from "../lib/consensus/regular-chart-source.ts";
import { readMorningComparisons } from "../lib/consensus/matched-hour-source.ts";
import { readMorningDistributions } from "../lib/consensus/morning-distribution-source.ts";
import { readPriorHours } from "../lib/consensus/prior-hour-source.ts";
import { HOUR_PREFIX, replacePriorHours } from "../lib/consensus/prior-hours.ts";
import { readMorningTape } from "../lib/consensus/morning-tape-source.ts";
import { readRegularComparisons, readTltMomentum } from "../lib/consensus/momentum-source.ts";
import { replaceTltMomentum, TLT_MOMENTUM } from "../lib/consensus/tlt-momentum.ts";
import { replaceMorningTape, TAPE_PREFIX } from "../lib/consensus/morning-tape.ts";
import { replaceObservedFirstRate } from "../lib/consensus/observed-firstrate.ts";
import { replaceSessionSignals, sessionSignals } from "../lib/consensus/session-signals.ts";
import { loadDailySessionRanges } from "../lib/consensus/firstrate-ranges.ts";
import { visibleSessionRanges } from "../lib/consensus/regular-session-range.ts";
import { loadTltPremarket } from "../lib/consensus/market-history-premarket.ts";
import { loadTltClosingTrend } from "../lib/consensus/tlt-close-preparation.ts";
import { holdingPanel } from "../lib/consensus/holding-target-source.ts";
import { DEALER_POLICY } from "../lib/consensus/dealer-policy.ts";
import { isIssuerObservation, replaceAnalystPanel } from "../lib/consensus/issuer-analyst.ts";
import {twEquityId,twBondId,replaceTwInstitutions} from "../lib/consensus/tw-institution-point.ts";
import { isTwMargin, replaceTwMargins } from "../lib/consensus/tw-margin-point.ts";
import { loadTwMargins } from "../lib/consensus/tw-margin-source.ts";
import {loadTwInstitutions} from "../lib/consensus/tw-institution-source.ts";
import {FOREIGN_DURATION_ID,replaceForeignDuration} from "../lib/consensus/foreign-duration-point.ts";
import {loadForeignDuration} from "../lib/consensus/foreign-duration-source.ts";
import {withRepoUse} from "../lib/consensus/repo-use-source.ts";
import {savingsId} from "../lib/consensus/treasury-savings-point.ts";
import {REAL_YIELDS_ID} from "../lib/consensus/treasury-real-yields.ts";
import {loadRealYields} from "../lib/consensus/treasury-real-yields-source.ts";
import { FEDERAL_TRANSFERS } from "../lib/consensus/federal-transfers.ts";
import { DocumentReadTimeout, startReadOnlyReview } from "../lib/consensus/read-document.ts";
import { loadFederalTransfers } from "../lib/consensus/federal-transfer-source.ts";
import {EURO_PE_ID} from "../lib/consensus/ecb-private-equity.ts";
import {loadEuroEquity} from "../lib/consensus/ecb-private-source.ts";
import {IRISH_ID} from "../lib/consensus/irish-households.ts";
import {loadIrishHouseholds} from "../lib/consensus/irish-household-source.ts";
import {DANISH_ID} from "../lib/consensus/danish-households.ts";
import {loadDanishHouseholds} from "../lib/consensus/danish-household-source.ts";
import {loadSavings} from "../lib/consensus/treasury-savings-source.ts";
import {listedIncomeId} from "../lib/consensus/listed-income-point.ts";
import {loadListedIncome} from "../lib/consensus/listed-income-source.ts";
import {iwmStatementId} from "../lib/consensus/iwm-statement-point.ts";
import {loadIwmStatements} from "../lib/consensus/iwm-statement-source.ts";
import {iwmEarningsId} from "../lib/consensus/iwm-earnings-point.ts";
import {loadIwmEarnings} from "../lib/consensus/iwm-earnings-source.ts";
import {DEALER_OUTLOOK,replaceDealerOutlook} from "../lib/consensus/dealer-auction-outlook.ts";
import {loadDealerOutlook} from "../lib/consensus/dealer-auction-source.ts";
import {BUYBACK_ID,replaceBuyback} from "../lib/consensus/treasury-buybacks.ts";
import {loadBuybacks} from "../lib/consensus/treasury-buybacks-source.ts";
import {JGB_ID,replaceJapanLongBonds} from "../lib/consensus/japan-long-bonds.ts";
import {loadJapanLongBonds} from "../lib/consensus/japan-long-bonds-source.ts";
import { ETF_CONTRACTS, replaceFundOptions } from "../lib/consensus/fund-options.ts";
import { loadFundOptions } from "../lib/consensus/fund-options-source.ts";
import { MANAGER_FUNDS_ID, replaceManagerFunds } from "../lib/consensus/manager-funds.ts";
import { loadManagerFunds } from "../lib/consensus/manager-source.ts";
import {JOLTS_ID,replaceJolts} from "../lib/consensus/jolts-signal.ts";
import {loadJolts} from "../lib/consensus/jolts-source.ts";
import {FED_PROJECTIONS,replaceProjections} from "../lib/consensus/fed-projections.ts";
import {loadProjections} from "../lib/consensus/fed-projections-source.ts";
import {hasEarningsComparison,replaceIssuerMargin} from "../lib/consensus/issuer-margin.ts";
import {loadIssuerMargin,loadIssuerEps,loadAdjustedPanel} from "../lib/consensus/issuer-margin-source.ts";
import {isFundReport,replaceFundReports} from "../lib/consensus/fund-reports.ts";
import {loadFundReports} from "../lib/consensus/fund-report-source.ts";
import { isDistance } from "../lib/consensus/analyst-distance.ts";
import { readDistances } from "../lib/consensus/analyst-distance-source.ts";
import { isDisclosureCount, replaceDisclosureCounts } from "../lib/consensus/fund-current-reports.ts";
import { filingAggregates } from "../lib/consensus/filing-events.ts";
import { readFilingEvents } from "../lib/consensus/filing-event-source.ts";
import { disclosureBundle } from "../lib/consensus/fund-current-report-source.ts";
import { etfEvidence,replaceEtfEvidence } from "../lib/consensus/etf-evidence.ts";
import { hasTechnical, replaceTechnicals } from "../lib/consensus/etfiq-technicals.ts";
import { loadTechnicals } from "../lib/consensus/etfiq-technical-source.ts";
import { loadEtfEvidence } from "../lib/consensus/etf-evidence-source.ts";
import { RETAIL_AUCTION_ID, replaceRetailAuction } from "../lib/consensus/treasury-retail.ts";
import { loadRetailSource } from "../lib/consensus/treasury-retail-source.ts";
import { WHOLESALE_ID, replaceWholesale } from "../lib/consensus/wholesale-activity.ts";
import { loadWholesale, loadOrderMix } from "../lib/consensus/wholesale-source.ts";
import { hasProfiles, replaceOptionProfiles } from "../lib/consensus/option-profile.ts";
import { readOptionEvidence, type OptionEvidence } from "../lib/consensus/option-profile-source.ts";
import { issuerPanel } from "../lib/consensus/issuer-analyst-source.ts";
import { INTERNATIONAL_ID, replaceInternationalFunds } from "../lib/consensus/international-equity.ts";
import { INTERNATIONAL_TREND } from "../lib/consensus/international-identity.ts";
import { loadInternationalForIssue } from "../lib/consensus/international-trend-source.ts";
import {attachPreviousMorning} from "../lib/consensus/previous-morning-source.ts";
import {attachWeeklyTargets} from "../lib/consensus/weekly-target-source.ts";
import {attachTranslation} from "../lib/consensus/tlt-fx-translation-source.ts";
import {attachChartCurrency} from "../lib/consensus/tlt-chart-currency-source.ts";
import {attachCurrencyEffect,selectTltTrend} from "../lib/consensus/tlt-currency-source.ts";
import { loadTltAuctionTrend } from "../lib/consensus/tlt-auction-source.ts";
import { TLT_AUCTION_TREND } from "../lib/consensus/tlt-auction-trend.ts";
import { pendingSettledTltInputs, TLT_CLOSE_ID } from "../lib/consensus/tlt-close-signal.ts";
import { verifyTaiwanClose } from "../lib/consensus/taiwan-close-source.ts";
import { refreshTaiwan } from "../lib/consensus/taiwan.ts";
import { digest, publishCollectedSnapshot, validateSnapshot, verifyCollectedSources } from "../lib/consensus/history.ts";
import { forecastSnapshot, permitsModelInputs } from "../lib/consensus/model.ts";
import { freezeConsensus } from "../lib/consensus/as-issued.ts";
import { effectiveStatus } from "../lib/consensus/engine.ts";
import { withDailyBreadth } from "../lib/consensus/daily-rule-breadth.ts";
import { applyScoringPolicy } from "../lib/consensus/scoring-policy.ts";
import { readReservations, reservationAnchors, validateActiveModelTree } from "../lib/consensus/learning-audit.ts";
import type { ActiveModel } from "../lib/consensus/model.ts";
import { retainLastKnown } from "../lib/consensus/last-known.ts";
import { attachEventOdds, captureEventOdds } from "../lib/consensus/event-odds-source.ts";
import { attachReview, type ReviewPacket } from "../lib/consensus/reviewed.ts";
import type { Snapshot } from "../lib/consensus/types.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const draftPath = resolve(root, ".consensus/last-collection.json");
const checkCurrent = process.argv.includes("--check-current");
// Keep known calendar expiries distinct from incomplete source replays.
// Only the fixed diagnostics and public fund codes below may reach this log.
const replayProblems: string[] = [];
function sourceProblem(message: string) {
  console.error(message);
  if (checkCurrent) replayProblems.push(message);
}
if (checkCurrent && process.argv.length !== 3)
  throw Error("Run --check-current alone. It never stages or publishes a draft.");
if (checkCurrent) startReadOnlyReview();
if (process.argv[2] === "--publish-collected") {
  const [hash, base] = process.argv.slice(3);
  if (process.argv.length !== 5 || !/^[a-f0-9]{64}$/.test(hash) || !/^(?:none|[0-9TZ-]{20,30})$/.test(base))
    throw new Error("Usage: --publish-collected REVIEWED_DRAFT_SHA256 BASE_EDITION");
  const draft: Snapshot = JSON.parse(await readFile(draftPath, "utf8"));
  console.log(JSON.stringify(await publishCollectedSnapshot(root, draft, hash, base === "none" ? null : base)));
  process.exit(0);
}

let previous: Snapshot | null = null;
try {
  previous = JSON.parse(
    await readFile(resolve(root, "lib/consensus/current.json"), "utf8"),
  );
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}
const reviewOnly = checkCurrent || process.argv.includes("--review-only"),
  privateCreditOnly = process.argv.includes("--private-credit-only"),
  analystOnly = process.argv.includes("--analysts-only"),
  inflationAndMoneyOnly = process.argv.includes("--inflation-and-money-only"),
  taiwanOnly = process.argv.includes("--taiwan-only"),
  etfFlowsOnly = process.argv.includes("--etf-flows-only"),
  technicalsOnly = process.argv.includes("--technicals-only"),
  sessionInputs = process.argv.includes("--session-inputs"),
  withFlows = process.argv.includes("--with-etf-flows");
if (withFlows && !sessionInputs) throw Error("--with-etf-flows requires --session-inputs");
const scoped = [reviewOnly, privateCreditOnly, taiwanOnly, analystOnly, etfFlowsOnly, technicalsOnly, sessionInputs, inflationAndMoneyOnly].filter(Boolean).length;
if (scoped > 1) throw new Error("Select only one scoped publication mode");
if (scoped && !previous)
  throw new Error(
    "A scoped publication requires an existing source snapshot",
  );
const treasuryPacket = process.argv[2] === "--prepared-treasury";
if (treasuryPacket && (process.argv.length !== 5 || scoped))
  throw new Error("Expected a prepared Treasury evidence filename and packet hash");
const review: ReviewPacket = JSON.parse(await readFile(resolve(root, "lib/consensus/reviewed-developments.json"), "utf8"));
const updateSessions = !scoped || technicalsOnly || sessionInputs;
// Originals must be in hand before the collection cutoff. Issuance replays
// the reviewed deliveries under the publication lock without new requests.
const odds = !scoped || sessionInputs ? await captureEventOdds(root, review.sources, previous) : undefined;
const now = new Date().toISOString();
const treasuryDocuments = treasuryPacket
  ? await preparedTreasuryDocuments(root, process.argv[3], process.argv[4], now).catch(() => undefined) : undefined;
let snapshot: Snapshot = reviewOnly || technicalsOnly || (sessionInputs && !withFlows)
  ? { ...previous!, id: now.replace(/[:.]/g, "-"), issuedAt: now, cutoff: now }
  : privateCreditOnly ? await refreshPrivateCredit(previous!, publicText)
  : taiwanOnly ? await refreshTaiwan(previous!, publicText, undefined, root)
  : etfFlowsOnly || withFlows ? await refreshEtfFlows(previous!, publicText, undefined, root)
  : analystOnly ? await refreshAnalystRatings(previous!, publicText, undefined, root)
  : inflationAndMoneyOnly ? await refreshInflationAndMoney(previous!, fetch, root)
  : await collectSnapshot(fetch, previous ?? undefined, resolve(root, ".consensus/private-operf-equity"),
      resolve(root, ".consensus/private-opra-volume"), root, treasuryDocuments);
// A scoped release starts from a prior edition. Never carry forward
// comparison records that cannot enter a newly collected one.
if(scoped){
  const withheld=[
    ...(!referenceForPublisher("index-history",fetch)?unavailableIndexReferences(snapshot.cutoff):[]),
    ...(!referenceForPublisher("settlements",fetch)?[unavailableSettlementReference(snapshot.cutoff)]:[]),
  ];
  snapshot.signals=snapshot.signals.map(s=>withheld.find(row=>row.id===s.id)??s);
}
if (snapshot.regularSessionRanges) {
  const retained = visibleSessionRanges(snapshot.regularSessionRanges, "MARKET", "daily", snapshot.cutoff);
  if (retained.length) snapshot.regularSessionRanges = {...snapshot.regularSessionRanges, rows:retained};
  else delete snapshot.regularSessionRanges;
}
if (updateSessions) {
  const ranges = await loadDailySessionRanges(root, snapshot.cutoff, message => console.warn("ETF range:", message))
    .catch((error: Error) => { console.warn("ETF ranges unavailable.", error.message); return undefined; });
  if (ranges) snapshot.regularSessionRanges = ranges;
  else delete snapshot.regularSessionRanges;
  const readings = await loadFirstRateTechnicals(root, snapshot.cutoff, message=>console.warn(message)).catch((error: Error) => {
    console.error(`FirstRate technical observations unavailable: ${error.message}`);
    return [];
  });
  const consolidated = await loadTltClosingTrend(root, snapshot.cutoff).catch((error: Error) => {
    console.error(`TLT closing trend unavailable: ${error.message}`);
    return null;
  });
  const closingPrint = await loadTltAuctionTrend(root,snapshot.cutoff).catch((error:Error) => {
    console.error("TLT auction comparison unavailable.",error.message);
    return null;
  });
  const tlt = await selectTltTrend(root,snapshot,consolidated,closingPrint);
  const signals = replaceTechnicalSignals(snapshot.signals.filter(s =>
    s.id !== TLT_CLOSE_ID && s.id !== TLT_AUCTION_TREND), readings, snapshot.cutoff);
  const missing = signals.find(s => s.id === "daily-prices");
  if (tlt) {
    signals.push(tlt);
    if (missing?.instruments.includes("TLT")) {
      const others = missing.instruments.filter(symbol => symbol !== "TLT");
      const range = ranges?.rows.find(row => row.fund === "TLT" && row.session===tlt.series[0].date);
      const settled=consolidated?.source.approvedAt && consolidated.series[0].date===tlt.series[0].date ? consolidated : null;
      const reason = (settled ? pendingSettledTltInputs(settled, range?.session) : range
        ? "TLT’s closing trend and close within its regular-session range are available. Its opening price still needs independent verification."
        : "TLT’s closing trend is available. Its regular-session open and intraday range still need verified prices.") +
        (others.length ? ` Full price-based technical readings are also pending for ${others.join(", ")}.` : "");
      const title = others.length ? "Incomplete regular-session price inputs" : settled ? "Additional TLT technical inputs" :
        range ? "Regular-session open" : "Regular-session open and range";
      Object.assign(missing, { title, shortLabel: title, summary: reason, limitation: reason, reason });
    }
  }
  snapshot = { ...snapshot, signals, sourcesAttempted: technicalsOnly || (sessionInputs && !withFlows) ? 3 : snapshot.sourcesAttempted + 3,
    collectionErrors: [...snapshot.collectionErrors.filter(msg => !msg.startsWith("daily-prices:")),
      ...(missing ? [`daily-prices: ${missing.instruments.join(", ")}. ${missing.summary}`] : [])] };
}
// Reuse one verified regular delivery. An older session cannot follow a
// scoped refresh into a later day under the previous session's label.
const international = snapshot.signals.find(s => s.id === INTERNATIONAL_ID || s.id === INTERNATIONAL_TREND);
if (!scoped || checkCurrent || sessionInputs || international) {
  const funds = await loadInternationalForIssue(root, snapshot.cutoff).catch(() => null);
  if (!scoped || sessionInputs || funds?.source.sha256 !== international?.source.sha256)
    snapshot = replaceInternationalFunds(snapshot, funds);
}
const premarket = updateSessions ? (await Promise.all([
  loadFirstRatePremarket(root, snapshot.cutoff).catch(() => []),
  loadTltPremarket(root, snapshot.cutoff).then(row => row ? [row] : []).catch(() => []),
])).flat() : undefined;
const previousWindows = replaceFirstRatePremarket(snapshot.signals, premarket, snapshot.cutoff);
const sessionRows = updateSessions ? await sessionSignals(root, snapshot.cutoff) : undefined;
const primarySessions = replaceSessionSignals(previousWindows, sessionRows, snapshot.cutoff);
let withPremarket = await replaceObservedFirstRate(root, primarySessions, snapshot.cutoff, updateSessions,
  fund => sourceProblem("Verify the recorded premarket minutes for " + fund));
// Never carry an earlier morning across the opening bell, including scoped refreshes.
if (updateSessions || withPremarket.some(s => s.id.startsWith(TAPE_PREFIX))) {
  const panel = await readMorningTape(root, snapshot.cutoff).catch(() => null);
  if (!panel || panel.invalid.length) sourceProblem("An early trading receipt needs review.");
  withPremarket = replaceMorningTape(withPremarket, panel?.funds ?? [], snapshot.cutoff);
  if (panel?.funds.length) snapshot.sourcesAttempted++;
}
if (updateSessions || withPremarket.some(s => s.id.startsWith(HOUR_PREFIX))) {
  const hours = await readPriorHours(root, snapshot.cutoff);
  for (const fund of hours.invalid) sourceProblem("Prior session chart needs review for " + fund);
  withPremarket = replacePriorHours(withPremarket, hours.rows, snapshot.cutoff);
  // The two morning readings may share a five-day document. Count the feed once.
  if (hours.rows.length && !withPremarket.some(s => s.id.startsWith(TAPE_PREFIX))) snapshot.sourcesAttempted++;
}
if (sessionRows !== undefined) snapshot.sourcesAttempted += 2;
if (withPremarket !== snapshot.signals) {
  const ids = ["premarket-bars", "previous-premarket-bars"];
  snapshot = { ...snapshot, signals: withPremarket,
    collectionErrors: [...snapshot.collectionErrors.filter(msg => !ids.some(id => msg.startsWith(id + ":"))),
      ...withPremarket.filter(s => ids.includes(s.id) && s.status === "unavailable")
        .map(s => `${s.id}: ${s.instruments.join(", ")}. ${s.summary}`)] };
}
// Rebuild cash context only from this issue's own chart and issuer files.
// Neither a stale comparison nor a delayed issuer can modify the raw gap.
delete snapshot.matchedHours;
delete snapshot.preopenHours;
const hourComparisons = await readMorningComparisons(root, snapshot,
  fund => sourceProblem("Check the 4–7 a.m. chart for " + fund));
if (hourComparisons.matchedHours.length) snapshot.matchedHours = hourComparisons.matchedHours;
if (hourComparisons.preopenHours.length) snapshot.preopenHours = hourComparisons.preopenHours;
delete snapshot.morningDistributions;
if (snapshot.signals.some(s => s.id.startsWith(TAPE_PREFIX))) {
  const rows = await readMorningDistributions(root, snapshot,
    fund => sourceProblem("The opening distribution needs review for " + fund));
  if (rows.length) {
    snapshot.morningDistributions = rows;
    snapshot.sourcesAttempted += rows.length;
  }
}
let chartProofs:ChartEvidence[]=[];
let optionProofs:OptionEvidence[]=[];
if (updateSessions || snapshot.signals.some(s=>s.id.startsWith(CHART_PREFIX))) {
  chartProofs=await readChartEvidence(root,snapshot.cutoff).catch(()=>{
    sourceProblem("Opening hour and trend require a complete chart review.");
    return [];
  });
  snapshot.signals=[...snapshot.signals.filter(s=>!s.id.startsWith(CHART_PREFIX)),...chartProofs.map(x=>x.signal)];
  if(updateSessions)snapshot.sourcesAttempted+=1;
}
if (updateSessions || snapshot.regularComparisons || snapshot.signals.some(s => s.id === TLT_MOMENTUM)) {
  const compared = await readRegularComparisons(root, chartProofs, snapshot.cutoff,
    fund => sourceProblem("The consolidated return comparison needs review for " + fund));
  if (compared.length) snapshot.regularComparisons = compared;
  else delete snapshot.regularComparisons;
  const tlt = await readTltMomentum(root, chartProofs, snapshot.regularSessionRanges, snapshot.cutoff).catch(() => {
    sourceProblem("TLT comparison needs review. Retaining the incomplete technical input.");
    return null;
  });
  snapshot = replaceTltMomentum(snapshot, tlt);
  if (compared.length) snapshot.sourcesAttempted++;
}
if (!reviewOnly && previous) snapshot = retainLastKnown(snapshot, previous);
const {withFlowUpdates} = await import("../lib/consensus/etf-flow-peers.ts");
snapshot = await withFlowUpdates(root,snapshot,previous);
snapshot = attachEventOdds(snapshot, odds);
snapshot = attachReview(snapshot, review);
// Bind the forward comparison to this edition's actual issuer ranges, after
// the reviewed earnings have replaced any older filing. No network on issue.
const hadIssuerPanel=snapshot.signals.some(s=>isIssuerObservation(s.id));
if (!scoped || sessionInputs || analystOnly || hadIssuerPanel) {
  const daily = [...await issuerPanel(root,snapshot),...await holdingPanel(root,snapshot.cutoff)];
  if (daily.length || hadIssuerPanel || snapshot.signals.some(s=>s.id===DEALER_POLICY))
    snapshot = replaceAnalystPanel(snapshot,daily);
}
if (!scoped || sessionInputs || analystOnly || snapshot.signals.some(hasEarningsComparison)) {
  const row=await loadIssuerMargin(root,snapshot.cutoff).catch(()=>{
    sourceProblem("The quarterly expectations and filings could not be reconciled. Withholding Tesla margins.");
    return null;
  });
  const adjusted=await loadAdjustedPanel(root,snapshot.cutoff,
    fund=>sourceProblem("Withholding adjusted earnings for "+fund+" pending source review."));
  const eps=await loadIssuerEps(root,snapshot.cutoff).catch(()=>{
    sourceProblem("Withholding Tesla EPS until the analyst surveys and SEC filings reconcile.");
    return null;
  });
  if (row || eps || adjusted.length || snapshot.signals.some(hasEarningsComparison))
    snapshot=replaceIssuerMargin(snapshot,row,adjusted,eps);
}
if (!scoped || sessionInputs || snapshot.signals.some(s=>s.id===MANAGER_FUNDS_ID)) {
  const row = await loadManagerFunds(root, snapshot.cutoff).catch(error => {
    sourceProblem(error instanceof DocumentReadTimeout ? "The local 13F check timed out twice." :
      "The 13F disclosures could not be verified for all three managers.");
    return null;
  });
  snapshot = replaceManagerFunds(snapshot, row);
}
if (!scoped || checkCurrent || sessionInputs || snapshot.signals.some(s=>s.id===ETF_CONTRACTS)) {
  const row = await loadFundOptions(root, snapshot.cutoff).catch(error => {
    sourceProblem(error instanceof DocumentReadTimeout ? "The local fund option check timed out twice." :
      "The four quarterly fund option disclosures could not be reconciled.");
    return null;
  });
  if (row || snapshot.signals.some(s=>s.id===ETF_CONTRACTS)) snapshot = replaceFundOptions(snapshot, row);
}
if (!scoped || sessionInputs || snapshot.signals.some(s=>s.id===JOLTS_ID)) {
  const report=await loadJolts(root,snapshot.cutoff).catch(()=>{
    sourceProblem("The two BLS openings and hires tables could not be reconciled.");
    return null;
  });
  snapshot=replaceJolts(snapshot,report);
}
if (!scoped || sessionInputs || snapshot.signals.some(s=>s.id===FED_PROJECTIONS)) {
  const report=await loadProjections(root,snapshot.cutoff).catch(()=>{
    sourceProblem("The Federal Reserve projection comparison failed its source checks.");
    return null;
  });
  snapshot=replaceProjections(snapshot,report);
}
if (!scoped || sessionInputs || snapshot.signals.some(s=>s.id===WHOLESALE_ID)) {
  const report = await loadWholesale(root,snapshot.cutoff).catch(()=>{
    sourceProblem("No verified wholesale execution window. Withholding the comparison.");
    return null;
  });
  const mix=report ? await loadOrderMix(root,report,snapshot.cutoff).catch(()=>{
    sourceProblem("The order-size comparison needs two matching reporting periods.");
    return null;
  }) : null;
  if (report || snapshot.signals.some(s=>s.id===WHOLESALE_ID)) snapshot=replaceWholesale(snapshot,report,mix);
}
const retailAward = snapshot.signals.find(s=>s.id===RETAIL_AUCTION_ID);
if (!scoped || sessionInputs || retailAward) {
  // Never fall back to an earlier packet after a failed fresh verification.
  const retail = scoped ? await loadRetailSource(root,snapshot.cutoff).catch(()=>{
    sourceProblem("Treasury retail award could not be verified. Withholding the comparison.");
    return null;
  }) : retailAward ?? null;
  if (retail || retailAward) snapshot = replaceRetailAuction(snapshot,retail);
}
const previousMargins = snapshot.signals.some(isTwMargin);
if (!scoped || sessionInputs || taiwanOnly || previousMargins) {
  const rows = await loadTwMargins(root, snapshot.cutoff);
  if (rows.length || previousMargins) snapshot = replaceTwMargins(snapshot, rows);
}
const priorTwPositions=snapshot.signals.some(s=>s.id===twEquityId || s.id===twBondId);
if (!scoped || sessionInputs || taiwanOnly || priorTwPositions) {
  const rows=await loadTwInstitutions(root,snapshot.cutoff).catch(()=>{
    sourceProblem("Taiwan institutional reports did not verify for this opening.");
    return [];
  });
  if(rows.length || priorTwPositions)snapshot=replaceTwInstitutions(snapshot,rows);
}
if (!scoped || sessionInputs || snapshot.signals.some(s=>s.id===FOREIGN_DURATION_ID)) {
  const row=await loadForeignDuration(root,snapshot.cutoff).catch(()=>{
    sourceProblem("The German government yields could not be matched to both U.S. dates.");
    return null;
  });
  if(row || snapshot.signals.some(s=>s.id===FOREIGN_DURATION_ID))snapshot=replaceForeignDuration(snapshot,row);
}
if (!scoped || sessionInputs || snapshot.signals.some(s=>s.id===iwmEarningsId)) {
  const income=await loadIwmEarnings(root,snapshot.cutoff).catch(()=>{
    sourceProblem("IWM quarterly income did not match the dated SEC filings.");
    return [];
  });
  // No comparable report is a normal result. Never carry a prior filing to a later opening.
  snapshot={...snapshot,sourcesAttempted:snapshot.sourcesAttempted+1,
    signals:[...snapshot.signals.filter(s=>s.id!==iwmEarningsId),...income]};
}
if (!scoped || sessionInputs || snapshot.signals.some(s=>s.id===iwmStatementId)) {
  const filings=await loadIwmStatements(root,snapshot.cutoff).catch(()=>{
    sourceProblem("IWM net income could not be matched to the portfolio and statutory filings.");
    return [];
  });
  snapshot={...snapshot,sourcesAttempted:snapshot.sourcesAttempted+1,
    signals:[...snapshot.signals.filter(s=>s.id!==iwmStatementId),...filings]};
}
if (!scoped || sessionInputs || snapshot.signals.some(s=>s.id===REAL_YIELDS_ID)) {
  const yields=await loadRealYields(root,snapshot.cutoff).catch(()=>{
    sourceProblem("The long Treasury yields did not pass the paired curve checks.");
    return null;
  });
  snapshot={...snapshot,sourcesAttempted:snapshot.sourcesAttempted+1,
    signals:[...snapshot.signals.filter(s=>s.id!==REAL_YIELDS_ID),...(yields?[yields]:[])]};
}
if (!scoped || sessionInputs || snapshot.signals.some(s => s.id === FEDERAL_TRANSFERS)) {
  const row = await loadFederalTransfers(root, snapshot.cutoff).catch(error => {
    sourceProblem(error instanceof DocumentReadTimeout ? "The local retirement plan document check timed out twice." :
      "The federal retirement plan’s transfer totals or source dates could not be reconciled.");
    return null;
  });
  snapshot = { ...snapshot, sourcesAttempted: snapshot.sourcesAttempted + 1,
    signals: [...snapshot.signals.filter(s => s.id !== FEDERAL_TRANSFERS), ...(row ? [row] : [])] };
}
if (!scoped || sessionInputs || snapshot.signals.some(s=>s.id===EURO_PE_ID)) {
  const row=await loadEuroEquity(root,snapshot.cutoff).catch(()=>{
    sourceProblem("ECB private equity issuance could not be reconciled with the reported transactions.");
    return null;
  });
  snapshot={...snapshot,sourcesAttempted:snapshot.sourcesAttempted+1,
    signals:[...snapshot.signals.filter(s=>s.id!==EURO_PE_ID),...(row?[row]:[])]};
}
if (!scoped || sessionInputs || snapshot.signals.some(s=>s.id===IRISH_ID)) {
  const row=await loadIrishHouseholds(root,snapshot.cutoff).catch(error => {
    sourceProblem(error instanceof DocumentReadTimeout ? "The local Irish household workbook check timed out twice." :
      "Irish household holdings could not be reconciled with the source tables.");
    return null;
  });
  snapshot={...snapshot,sourcesAttempted:snapshot.sourcesAttempted+1,
    signals:[...snapshot.signals.filter(s=>s.id!==IRISH_ID),...(row?[row]:[])]};
}
if (!scoped || sessionInputs || snapshot.signals.some(s=>s.id===DANISH_ID)) {
  const households=await loadDanishHouseholds(root,snapshot.cutoff).catch(()=>{
    sourceProblem("Danish household holdings and purchases failed their original table check.");
    return null;
  });
  snapshot={...snapshot,sourcesAttempted:snapshot.sourcesAttempted+1,
    signals:[...snapshot.signals.filter(s=>s.id!==DANISH_ID),...(households?[households]:[])]};
}
if (!scoped || sessionInputs || snapshot.signals.some(s=>s.id===savingsId)) {
  const savings=await loadSavings(root,snapshot.cutoff).catch(()=>{
    sourceProblem("Savings purchases did not match the six dated Treasury statements.");
    return null;
  });
  snapshot={...snapshot,sourcesAttempted:snapshot.sourcesAttempted+1,
    signals:[...snapshot.signals.filter(s=>s.id!==savingsId),...(savings?[savings]:[])]};
}
if (!scoped || sessionInputs || snapshot.signals.some(s=>s.id===listedIncomeId)) {
  const income=await loadListedIncome(root,snapshot.cutoff).catch(()=>{
    sourceProblem("Listed company income did not match the dated SEC filings.");
    return [];
  });
  snapshot={...snapshot,sourcesAttempted:snapshot.sourcesAttempted+1,
    signals:[...snapshot.signals.filter(s=>s.id!==listedIncomeId),...income]};
}
if (!scoped || sessionInputs || snapshot.signals.some(s=>s.id===DEALER_OUTLOOK)) {
  const row=await loadDealerOutlook(root,snapshot.cutoff).catch(()=>{
    sourceProblem("Primary dealer surveys could not be matched by tenor and year.");
    return null;
  });
  if(row || snapshot.signals.some(s=>s.id===DEALER_OUTLOOK))snapshot=replaceDealerOutlook(snapshot,row);
}
if (!scoped || sessionInputs || snapshot.signals.some(s=>s.id===BUYBACK_ID)) {
  const row=await loadBuybacks(root,snapshot.cutoff).catch(()=>{
    sourceProblem("Long Treasury buybacks could not be matched to the final results.");
    return null;
  });
  if(row || snapshot.signals.some(s=>s.id===BUYBACK_ID))snapshot=replaceBuyback(snapshot,row);
}
if (!scoped || sessionInputs || snapshot.signals.some(s=>s.id===JGB_ID)) {
  const row=await loadJapanLongBonds(root,snapshot.cutoff).catch(()=>{
    sourceProblem("Japanese long-term yields failed the original table check.");
    return null;
  });
  if (row || snapshot.signals.some(s=>s.id===JGB_ID)) snapshot=replaceJapanLongBonds(snapshot,row);
}
if (!scoped || sessionInputs || snapshot.signals.some(isFundReport)) {
  const reports=await loadFundReports(root,snapshot.cutoff).catch(()=>{
    sourceProblem("Fund financial statements could not be verified. Withholding these comparisons.");
    return [];
  });
  if (reports.length || snapshot.signals.some(isFundReport)) snapshot=replaceFundReports(snapshot,reports);
}
if (updateSessions || checkCurrent || snapshot.signals.some(hasTechnical)) {
  const rows=await loadTechnicals(root,snapshot.cutoff).catch(()=>{
    sourceProblem("Recheck ETFIQ's daily technical file, licence and fund page.");
    return [];
  });
  if(rows.length || snapshot.signals.some(hasTechnical))snapshot=replaceTechnicals(snapshot,rows);
}
if (!scoped || sessionInputs || snapshot.signals.some(etfEvidence)) {
  const rows=await loadEtfEvidence(root,snapshot.cutoff).catch(()=>{
    sourceProblem("Fund evidence unavailable. Check original news and peer deliveries.");
    return [];
  });
  if (rows.length || snapshot.signals.some(etfEvidence)) snapshot=replaceEtfEvidence(snapshot,rows);
}
if (!scoped || checkCurrent || sessionInputs || snapshot.signals.some(isDistance)) {
  const rows = await readDistances(root,snapshot.cutoff).catch(()=>{
    sourceProblem("Analyst comparisons withheld. Review the target, SEC and daily price originals.");
    return [];
  });
  snapshot = {...snapshot,signals:snapshot.signals.filter(s=>!isDistance(s)).concat(rows),
    sourcesAttempted:snapshot.sourcesAttempted+rows.length};
}
if (!scoped || checkCurrent || sessionInputs || snapshot.signals.some(isDisclosureCount)) {
  const filingData = await disclosureBundle(root,snapshot.cutoff,false).catch(() => {
    sourceProblem("Company filings unavailable. Verify the SEC originals for both five-session periods.");
    return null;
  });
  const rows=filingData?.signals ?? [];
  if (rows.length || snapshot.signals.some(isDisclosureCount)) snapshot = replaceDisclosureCounts(snapshot,rows);
  delete snapshot.filingEvents;
  if (filingData && rows.length) {
    const events=await readFilingEvents(root,filingData,snapshot.cutoff).catch(()=>{
      sourceProblem("8-K subjects unavailable. Keep the verified company counts and inspect the filing detail pages.");
    });
    if(events)snapshot.filingEvents=filingAggregates(events,rows);
  }
}
if (!scoped || sessionInputs || snapshot.signals.some(hasProfiles)) {
  optionProofs = await readOptionEvidence(root,snapshot.cutoff).catch(()=>{
    sourceProblem("ETF option profile originals could not be verified. Withholding all five.");
    return [];
  });
  const profiles=optionProofs.map(p=>p.signal);
  if (profiles.length || snapshot.signals.some(hasProfiles)) snapshot=replaceOptionProfiles(snapshot,profiles);
}
snapshot.signals=snapshot.signals.filter(s=>!isMove(s));
if(chartProofs.length && optionProofs.length){
  try {
    const moves=moveRows(chartProofs,optionProofs,snapshot.cutoff);
    snapshot.signals.push(...moves);
  } catch {
    sourceProblem("ETF expected moves unavailable. Verify the preceding-session fields and the dated regular closes.");
  }
}
snapshot = await attachCurrencyEffect(root,snapshot);
snapshot = await attachChartCurrency(root,snapshot);
snapshot = await attachTranslation(root,snapshot);
snapshot = await attachWeeklyTargets(root,snapshot);
snapshot = await attachPreviousMorning(root,snapshot);
snapshot = withDailyBreadth(await withRepoUse(root,applyScoringPolicy(snapshot)));
snapshot = freezeConsensus(snapshot);
const registry = JSON.parse(
  await readFile(resolve(root, "lib/consensus/models.json"), "utf8"),
) as { models: ActiveModel[] };
const reservations = await readReservations(root);
snapshot.evaluationAnchors = reservationAnchors(reservations);
for (const model of registry.models) await validateActiveModelTree(root, model, reservations);
snapshot.forecasts = forecastSnapshot(snapshot, registry.models.filter(model =>
  permitsModelInputs(snapshot, model.instrument, model.horizon)));
const taiwanCloseCheck = await verifyTaiwanClose(root, snapshot.signals, snapshot.cutoff);
const available = snapshot.signals.filter(signal => effectiveStatus(signal, snapshot.cutoff) === "available").length;
if (checkCurrent) {
  validateSnapshot(snapshot);
  await verifyCollectedSources(root,snapshot);
  console.log(JSON.stringify({mode:"current_replay",baseEdition:previous!.id,cutoff:snapshot.cutoff,
    signals:snapshot.signals.length,available,earnings:snapshot.signals.filter(hasEarningsComparison).map(s=>s.id),
    added:snapshot.signals.filter(s=>!previous!.signals.some(other=>s.id===other.id)).map(s=>s.id),
    removed:previous!.signals.filter(s=>!snapshot.signals.some(other=>s.id===other.id)).map(s=>s.id),
    problems:replayProblems}));
  if (replayProblems.length) process.exitCode = 2;
} else await durableJSON(draftPath, snapshot);
if (process.argv.includes("--publish")) {
  const result = await publishCollectedSnapshot(root, snapshot, digest(snapshot), previous?.id ?? null);
  console.log(
    JSON.stringify({
      ...result,
      available,
      unavailable: snapshot.signals.length - available,
    }),
  );
} else if (!checkCurrent)
  console.log(
    JSON.stringify({
      draft: ".consensus/last-collection.json",
      taiwanCloseCheck,
      ...(treasuryPacket ? { preparedTreasury: treasuryDocuments ? "replayed-original" : "independently-collected" } : {}),
      earlyHours: snapshot.matchedHours?.map(r => r.fund) ?? [],
      morningIntervals: snapshot.preopenHours?.map(r => [r.fund,r.movesBp.filter(n => n !== null).length]) ?? [],
      filingGroups: snapshot.filingEvents?.groups.map(g=>({fund:g.fund,reports:g.recent.total})) ?? [],
      cashComparisons: snapshot.morningDistributions?.map(r => r.fund) ?? [],
      regularComparisons: snapshot.regularComparisons?.map(r => r.fund) ?? [],
      regularSessionRanges: snapshot.regularSessionRanges?.rows.map(row => ({
        fund: row.fund, session: row.session, source: row.source ?? "market-history",
      })) ?? [],
      sha256: digest(snapshot),
      baseEdition: previous?.id ?? "none",
      signals: snapshot.signals.length,
      available,
    }),
  );
