import { measuredSentiSense, readSentiSenseUsage } from "../lib/consensus/sentisense-usage.ts";
import { execFile } from "node:child_process";
import { basename, resolve } from "node:path";
import { promisify } from "node:util";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { durableJSON } from "../lib/publication-storage.ts";
import { digest } from "../lib/consensus/history.ts";
import { collectEmpireSurvey, includeEmpireSurvey } from "../lib/empire-survey-editorial.ts";
import { includeLongRates } from "../lib/treasury-long-editorial.ts";
import { TREASURY_CURVE_ID } from "../lib/treasury-curve-editorial.ts";
import { completedListingWindow, reviewListingWindow } from "../lib/consensus/listing-comparison.ts";
import { prepareTaiwanClose, TaiwanCloseConflict } from "../lib/consensus/taiwan-close-source.ts";
import { collectTwMargins } from "../lib/consensus/tw-margin-source.ts";
import {collectTwInstitutions} from "../lib/consensus/tw-institution-source.ts";
import {collectRealYields} from "../lib/consensus/treasury-real-yields-source.ts";
import { collectMorningDistributions } from "../lib/consensus/morning-distribution-source.ts";
import { prepareReviewedMorningTape } from "../lib/consensus/morning-tape-review.ts";
import { collectVolatilityPairs } from "../lib/consensus/volatility-pair-source.ts";
import { checkIssuerSchedules } from "../lib/consensus/issuer-calendar-review.ts";
import { reviewIssuerDates } from "../lib/consensus/private-distributions.ts";
import { DocumentReadTimeout } from "../lib/consensus/read-document.ts";
import { collectFederalTransfers } from "../lib/consensus/federal-transfer-source.ts";
import {collectEuroEquity} from "../lib/consensus/ecb-private-source.ts";
import {collectIrishHouseholds} from "../lib/consensus/irish-household-source.ts";
import {collectDanishHouseholds} from "../lib/consensus/danish-household-source.ts";
import {collectSavings} from "../lib/consensus/treasury-savings-source.ts";
import {collectForeignDuration} from "../lib/consensus/foreign-duration-source.ts";
import {prepareListedIncome} from "../lib/consensus/listed-income-source.ts";
import { readFilingEvents } from "../lib/consensus/filing-event-source.ts";
import { prepareDistances } from "../lib/consensus/analyst-distance-source.ts";
import { disclosureBundle } from "../lib/consensus/fund-current-report-source.ts";
import {prepareIwmStatements} from "../lib/consensus/iwm-statement-source.ts";
import {prepareIwmEarnings} from "../lib/consensus/iwm-earnings-source.ts";
import { dailyRevisions } from "../lib/consensus/daily-revisions.ts";
import { resumeOptionVisit } from "../lib/consensus/option-visit.ts";
import { collectFundOptions } from "../lib/consensus/fund-options-source.ts";
import { collectManagerFunds } from "../lib/consensus/manager-source.ts";
import {collectJolts} from "../lib/consensus/jolts-source.ts";
import {collectProjections} from "../lib/consensus/fed-projections-source.ts";
import {collectDealerOutlook} from "../lib/consensus/dealer-auction-source.ts";
import {collectBuybacks} from "../lib/consensus/treasury-buybacks-source.ts";
import {collectJapanLongBonds} from "../lib/consensus/japan-long-bonds-source.ts";
import { collectWholesale } from "../lib/consensus/wholesale-source.ts";
import { prepareEtfEvidence } from "../lib/consensus/etf-evidence-report.ts";
import { prepareIssuerAnalysis } from "../lib/consensus/holding-target-source.ts";
import { collectRegionalTrends } from "../lib/consensus/international-trend-source.ts";
import { collectInternationalFunds } from "../lib/consensus/international-equity-source.ts";
import { preparePriceTables } from "../lib/consensus/trading-commodity-delivery.ts";
import { sessionDeliveryGap } from "../lib/consensus/market-history-health.ts";
import { collectSessionMonitor } from "../lib/consensus/session-monitor.ts";
import { prepareKibotPrimary } from "../lib/consensus/kibot-eod-primary.ts";
import { prepareFirstRateRanges } from "../lib/consensus/firstrate-ranges.ts";
import { prepareRegularCharts } from "../lib/consensus/regular-chart-source.ts";
import {prepareTechnicals} from "../lib/consensus/etfiq-technical-source.ts";
import {prepareReturnCheck} from "../lib/consensus/etfiq-return-source.ts";
import { prepareTltCoreRange } from "../lib/consensus/tlt-core-range.ts";
import { prepareTltPremarket } from "../lib/consensus/market-history-premarket.ts";
import { prepareMarketHistoryRanges } from "../lib/consensus/market-history-ranges.ts";
import { prepareReviewSources } from "../lib/consensus/review-sources.ts";
import { prepareFirstRate, prepareFirstRatePremarket } from "../lib/consensus/firstrate.ts";
import { prepareTltAuctionTrend } from "../lib/consensus/tlt-auction-source.ts";
import { prepareTltClosingTrend } from "../lib/consensus/tlt-close-preparation.ts";
import { prepareTltBoundaryQualification } from "../lib/consensus/market-history-boundary-preparation.ts";
import { weekdayFreeFeeds } from "./collect-following-feeds.ts";
import { editorialPreparationMode, fundEvidenceWarning, prepareAnalystSources } from "../lib/editorial-preparation-mode.ts";
import { attachForm144Sources } from "../lib/sec-form144-editorial.ts";
import {
  collectEditorialEvidence,
  PROJECT_ROOT,
  saveEditorialEvidence,
} from "./collect-editorial-evidence.ts";

const run = promisify(execFile);
const mode = editorialPreparationMode(process.argv.slice(2));
const {receive} = measuredSentiSense(PROJECT_ROOT);

async function collect(script: string, scriptArgs: string[] = [], timeout?: number) {
  const { stdout } = await run(
    process.execPath,
    ["--experimental-strip-types", resolve(PROJECT_ROOT, "scripts", script), ...scriptArgs],
    { cwd: PROJECT_ROOT, maxBuffer: 512_000, timeout },
  );
  return JSON.parse(stdout);
}

const release = await acquirePublicationLock(PROJECT_ROOT, "daily-data-preparation");
let failure: { error: unknown } | undefined;
const rangeAbort = new AbortController();
// Join the independent price-indicator packet before the draft sets its cutoff.
let distanceJob: Promise<{status:string}> | undefined;
const pairedVolatilityJob=mode.weekday
  ? collectVolatilityPairs(PROJECT_ROOT).catch(()=>null)
  : Promise.resolve(null);
const scheduleJob = checkIssuerSchedules().catch(()=>null);
const technicalJob = prepareTechnicals(PROJECT_ROOT).catch(()=>({status:"technical_readings_unavailable"}));
let regionalJob: Promise<{status:string}> | undefined;
const freeFeeds = mode.weekday
  ? weekdayFreeFeeds(PROJECT_ROOT,true).catch(error=>({
      mode:"free_sources", status:error instanceof Error && error.message==="Publication lock is busy" ? "busy" : "lock_error",
    }))
  : Promise.resolve({status:"skipped_public_only"});
// Change detection and original filing checks only. Publishing still uses the reviewed receipts offline.
const earningsReleaseJob = run("python3",["-B",resolve(PROJECT_ROOT,"scripts/wmr-results.py"),"--collect","--check-flows"],
  {cwd:PROJECT_ROOT,timeout:55_000,maxBuffer:8192,encoding:"utf8"})
  .then(({stdout})=>JSON.parse(stdout)).catch(()=>({status:"earnings_releases_unavailable"}));
const joltsJob=collectJolts(PROJECT_ROOT)
  .then(s=>({status:"verified",period:s.jolts!.current.period,releasedAt:s.source.releasedAt,nextAt:s.jolts!.nextReleaseAt}))
  .catch(()=>({status:"jolts_unavailable"}));
const projectionsJob=collectProjections(PROJECT_ROOT)
  .then(s=>({status:"verified",observedAt:s.source.observedAt,target:s.fedProjections!.target}))
  .catch(()=>({status:"fed_projections_unavailable"}));
const dealerJob=collectDealerOutlook(PROJECT_ROOT).catch(()=>({status:"dealer_outlook_unavailable"}));
const buybackJob=collectBuybacks(PROJECT_ROOT).catch(()=>({status:"treasury_buybacks_unavailable"}));
// Settle all background jobs before reporting a conflicting dated record.
const taiwanCloseJob=prepareTaiwanClose(PROJECT_ROOT).catch(error=>
  error instanceof TaiwanCloseConflict ? error : {status:"taiwan_close_unconfirmed"});
const twMarginsJob = collectTwMargins(PROJECT_ROOT).catch(() => ({ status: "taiwan_margins_unavailable" }));
const twInstitutionsJob=collectTwInstitutions(PROJECT_ROOT).catch(()=>({status:"taiwan_institutions_unavailable"}));
const realYieldsJob=collectRealYields(PROJECT_ROOT).then(s=>({status:"verified",observedAt:s.source.observedAt}))
  .catch(()=>({status:"treasury_curve_comparison_unavailable"}));
const federalTransfersJob = collectFederalTransfers(PROJECT_ROOT).then(({ source }) => ({
  status: "verified", observedAt: source.observedAt, directoryUpdated: source.vintageAt, retrievedAt: source.retrievedAt,
})).catch(error => ({ status: error instanceof DocumentReadTimeout ? "federal_transfers_timeout" : "federal_transfers_unavailable" }));
const euroEquityJob=collectEuroEquity(PROJECT_ROOT).then(({source})=>({
  status:"verified",observedAt:source.observedAt,vintageAt:source.vintageAt,retrievedAt:source.retrievedAt,
})).catch(()=>({status:"ecb_equity_unavailable"}));
const irishJob=collectIrishHouseholds(PROJECT_ROOT).then(({source})=>({
  status:"verified",observedAt:source.observedAt,releasedAt:source.releasedAt,retrievedAt:source.retrievedAt,
})).catch(error=>({status:error instanceof DocumentReadTimeout ? "irish_households_timeout" : "irish_households_unavailable"}));
const danishJob=collectDanishHouseholds(PROJECT_ROOT).then(s=>({status:"verified",observedAt:s.source.observedAt}))
  .catch(()=>({status:"danish_households_unavailable"}));
const savingsJob=collectSavings(PROJECT_ROOT).catch(()=>({status:"treasury_savings_unavailable"}));
const foreignDurationJob=collectForeignDuration(PROJECT_ROOT).catch(()=>({status:"german_long_yields_unavailable"}));
const japanLongJob=collectJapanLongBonds(PROJECT_ROOT).catch(()=>({status:"japan_long_yields_unavailable"}));
// Public Rule 605 data. One list check and two files per new reporting month.
const wholesaleJob=collectWholesale(PROJECT_ROOT).catch(()=>({status:"wholesale_review_required"}));
// A daily run may reuse a retained analyst packet, but only a configured
// key can initiate a fresh request. Public-only mode reads no account.
const analystJob = prepareAnalystSources(mode,
  () => prepareIssuerAnalysis(PROJECT_ROOT, {scheduled:true, receive}),
  () => prepareEtfEvidence(PROJECT_ROOT, {scheduled:true, receive}));
// Join the independent range checks before issuing a draft or releasing the lock.
let monthlyReturnJob: ReturnType<typeof prepareReturnCheck> | undefined;
let morningJob: Promise<Awaited<ReturnType<typeof prepareReviewedMorningTape>> | {status:string}> | undefined;
const rangeJob = prepareMarketHistoryRanges(PROJECT_ROOT, { live: mode.freePriceAccount, signal: rangeAbort.signal })
  .catch((error: Error) => ({ status: "unavailable", reason: error.message }));
const tltPremarketJob = rangeJob.then(() => prepareTltPremarket(PROJECT_ROOT, { live: mode.freePriceAccount, signal: rangeAbort.signal }))
  .catch((error: Error) => ({ status: "source_unavailable", reason: error.message.slice(0, 170) }));
const empireJob = collectEmpireSurvey(PROJECT_ROOT).catch(()=>{
  console.error("The Empire State Manufacturing Survey failed the release and index comparison. Survey omitted.");
  return undefined;
});
try {
  const baseEvidence = await collectEditorialEvidence(fetch, { archiveRoot: PROJECT_ROOT });
  const { editorialSources, ...form144 } = await collect("research-sec-form144.ts", ["--editorial"], 60_000)
    .catch((error: { killed?: boolean; stderr?: string }) => ({
      status: "unavailable", editorialSources: null,
      error: error.killed ? "SEC Form 144 check exceeded 60 seconds"
        : error.stderr?.match(/^Error: (.+)$/m)?.[1] || "SEC Form 144 check did not complete",
    }));
  // Reuse the existing two monthly curves and H.15 checks. No extra visit.
  // Do not replace a Form 144 notice when its list already fills the packet.
  const notices = attachForm144Sources(baseEvidence, editorialSources, new Date().toISOString());
  const curves = (await realYieldsJob).status==="verified" && notices.sources.length<30
    ? await includeLongRates(PROJECT_ROOT,notices,new Date().toISOString()).catch(()=>{
        console.error("Inflation-indexed yields did not match the dated editorial curve. Comparison withheld.");
        return notices;
      })
    : notices;
  const empire = await empireJob;
  const evidence = includeEmpireSurvey(curves, empire ?? null);
  const output = await saveEditorialEvidence(evidence);
  const editorial = {
    output,
    collectedAt: evidence.collectedAt,
    available: evidence.sources.filter(source => source.status === "ok").length,
    unavailable: evidence.sources.filter(source => source.status !== "ok").map(source => source.id),
  };
  const following = mode.following
    ? await collect("collect-following-feeds.ts", ["--scheduled"])
    : await freeFeeds;
  if (mode.weekday && following.status !== "ok")
    console.error("Weekday free feeds " + following.status + ". Check the following section in the preparation receipt.");
  const marketHistoryRanges = await rangeJob;
  // Public ZIPs and issuer documents can still be captured when signed comparisons are disabled.
  const firstRate = await prepareFirstRate(PROJECT_ROOT, false, undefined, false, mode.freePriceAccount ? "live" : "cached")
    .catch((error: { killed?: boolean; stderr?: string; message?: string }) => ({
      status: "unavailable",
      error: error.killed ? "FirstRate source capture exceeded 105 seconds"
        : error.stderr?.trim().slice(0, 200) || error.message || "FirstRate preparation did not complete",
    }));
  // Dividend calendars still need a post-close issuer check if every
  // rolling price archive ends on the prior session.
  const indexChecks=await pairedVolatilityJob;
  if(mode.weekday && (!indexChecks||indexChecks.failed.length||indexChecks.status==="conflict"))
    console.error("Review the private index comparison with consensus:check-volatility-pairs. Continuing independently.");
  const issuerSchedules = await scheduleJob;
  if (!issuerSchedules) console.error("Could not check issuer calendar publications.");
  for(const row of issuerSchedules?.rows??[]){
    if(row.state==="review")console.error("Review a new distribution calendar from "+row.issuer+" before relying on planned dates.");
    if(row.state==="unavailable")console.error("Could not verify the current "+row.issuer+" distribution calendar.");
  }
  const issuerDates = await reviewIssuerDates(PROJECT_ROOT, true).catch(() => ({status:"review"}));
  if (issuerDates.status === "review") console.error("Check issuer payments and dates before using any distribution.");
  const firstRateRanges = await prepareFirstRateRanges(PROJECT_ROOT)
    .catch((error: Error) => ({ status: "unavailable", reason: error.message }));
  const priorPremarket = await prepareFirstRatePremarket(PROJECT_ROOT);
  const tltPremarket = await tltPremarketJob;
  // Check both keyless sources in public-only mode too. Only the explicit
  // review command writes the public monitor, never daily preparation.
  const sessionMonitor = await collectSessionMonitor(PROJECT_ROOT).catch(() => null);
  // The morning reader uses the daily receipt above. Serialize its provider
  // requests with the two analyst readers while independent work continues.
  if (mode.freePriceAccount) morningJob = analystJob.then(() =>
    prepareReviewedMorningTape(PROJECT_ROOT, {scheduled:true, receive})).catch(() => ({status:"early_trading_unavailable"}));
  const internationalEquities = await collectInternationalFunds(PROJECT_ROOT)
    .then(s => ({status: s.status, session: s.series[0].date, funds: s.metrics.length, receipt: s.source.sha256}))
    .catch(() => ({status: "unavailable"}));
  // Share the provider's time slot. A complete prior-day return packet always takes priority.
  if (internationalEquities.status === "unavailable") regionalJob = technicalJob
    .then(() => collectRegionalTrends(PROJECT_ROOT))
    .then(s => ({status:s.status, session:s.series[0].date, funds:s.metrics.length, receipt:s.source.sha256}))
    .catch(() => ({status:"regional_trends_unavailable"}));
  const tltCoreRange = mode.freePriceAccount ?
    await prepareTltCoreRange(PROJECT_ROOT).catch(()=>({status:"unverified"})) : {status:"skipped_public_only"};
  // Batch official closing executions once per completed week. Never feed the comparison to settlement or scoring.
  const deliveryGap = await sessionDeliveryGap(sessionMonitor).catch(()=>({minuteFeed:{state:"unconfirmed"}}));
  if (deliveryGap) console.error("Missing session observations. Market History minute feed "+deliveryGap.minuteFeed.state+
    ". Check deliveryGap in the private preparation.");
  const lastComplete = sessionMonitor?.funds[0]?.regular?.session;
  const barRevisions = lastComplete && sessionMonitor.funds.every(f => f.regular?.session === lastComplete)
    ? await dailyRevisions(PROJECT_ROOT, lastComplete).catch(() => ({ status: "revision_check_unavailable" }))
    : { status: "regular_daily_unavailable" };
  if (barRevisions.status !== "checked") console.error("Review Market History revisions in the preparation receipt before issuing the chart.");
  const listingComparison = lastComplete && sessionMonitor.funds.every(f => f.regular?.session === lastComplete)
    ? await Promise.resolve().then(() => reviewListingWindow(PROJECT_ROOT, completedListingWindow(lastComplete),
        { live: mode.freePriceAccount, dailyCutoff: sessionMonitor.checkedAt, signal: AbortSignal.timeout(55_000) }))
      .catch(() => ({ status: "listing_comparison_unavailable" }))
    : { status: "regular_daily_unavailable" };
  // Seven public pages at most, read serially once per prior trading day.
  // Compare in private even if a Nasdaq closing cross is still pending.
  const allRegular = !!lastComplete && sessionMonitor.funds.every(f => f.regular?.session === lastComplete);
  const tradingCommodity = await preparePriceTables(PROJECT_ROOT, allRegular, true)
    .catch(() => ({ status:"source_check_unavailable" as const }));
  if ("review" in tradingCommodity && tradingCommodity.review)
    console.error("Check the ETF table revisions and private controls before using this comparison.");
  // Reuse the Friday listing check. Only a midweek, completed session
  // can initiate the bounded follow-up and it must leave the free reserve.
  const tltAuctionTrend = lastComplete && sessionMonitor.funds.every(f => f.regular?.session === lastComplete)
    ? await prepareTltAuctionTrend(PROJECT_ROOT, {live:mode.freePriceAccount,signal:AbortSignal.timeout(55_000)})
        .catch(() => ({ status:"tlt_auction_trend_unavailable" }))
    : {status:"regular_daily_unavailable"};
  const tltSettlementQualification = !mode.freePriceAccount ? { status: "skipped_public_only" } :
    await prepareTltBoundaryQualification(PROJECT_ROOT)
      .catch((error: Error) => ({ status: "unavailable", error: error.message.slice(0, 180) }));
  const tltClosingTrend = await prepareTltClosingTrend(PROJECT_ROOT).catch((error: Error) =>
    ({ status: "unavailable", error: error.message.slice(0, 220) }));
  const regularCharts = await prepareRegularCharts(PROJECT_ROOT,
    {live:mode.freePriceAccount,signal:AbortSignal.timeout(55_000)}).catch(()=>({status:"regular_chart_unavailable"}));
  // Compare only completed charts. The summary excludes returns, daily prices and cash amounts.
  // Reuse the sealed ETFIQ file when present, and keep gaps independent of the approved price ledger.
  monthlyReturnJob=prepareReturnCheck(PROJECT_ROOT,"checked" in regularCharts && regularCharts.checked>0
    ? regularCharts.day : null);
  const kibotSubscriber = mode.freePriceAccount
    ? await prepareKibotPrimary(PROJECT_ROOT).catch(() => ({ status: "source_unavailable" }))
    : { status: "skipped_public_only" };
  // Serialize the night's SEC filing comparison with the other EDGAR work.
  const iwmEarnings=await prepareIwmEarnings(PROJECT_ROOT).catch(()=>({status:"iwm_earnings_unavailable"}));
  const listedIncome=await prepareListedIncome(PROJECT_ROOT).catch(()=>({status:"listed_income_unavailable"}));
  const iwmStatements=await prepareIwmStatements(PROJECT_ROOT).catch(()=>({status:"iwm_statements_unavailable"}));
  const companyFilings = await disclosureBundle(PROJECT_ROOT,new Date().toISOString(),true)
    .then(async bundle => {
      const rows=bundle?.signals ?? [];
      const detail=bundle && rows.length ? await readFilingEvents(PROJECT_ROOT,bundle,new Date().toISOString(),fetch)
        .then(p=>({status:"checked",reports:p.reports.length,issuers:new Set(p.reports.map(r=>r.cik)).size,
          through:p.verifiedAt,proof:p.proof}))
        .catch(()=>({status:"check_filing_pages"})) : undefined;
      return {status: rows.length === 4 ? "verified" : rows.length ? "partial" : "no_comparison",
        through: rows[0]?.source.observedAt, funds: rows.map(s => s.instruments[0]), receipt: rows[0]?.source.sha256,detail};
    })
    .catch(() => ({status: "company_filings_unavailable"}));
  // On the first day of a new SEC holdings set, let disclosureBundle finish
  // identifying the companies before freezing the weekly target download.
  distanceJob = mode.weekday ? prepareDistances(PROJECT_ROOT)
    .catch(()=>({status:"analyst_distance_review"})) : Promise.resolve({status:"skipped_public_only"});
  if (companyFilings.status === "company_filings_unavailable")
    console.error("Company disclosures withheld. Check consensus:fund-current-reports and the SEC holdings archive.");
  const managerFunds = await collectManagerFunds(PROJECT_ROOT)
    .then(row => ({ status:"verified", period:row.source.observedAt, releasedAt:row.source.releasedAt,
      managers:row.managerFunds!.length, receipt:row.source.sha256 }))
    .catch(error => ({ status:error instanceof DocumentReadTimeout ? "manager_funds_timeout" : "manager_funds_unavailable" }));
  const fundOptions = await collectFundOptions(PROJECT_ROOT)
    .then(row => ({ status:"verified", period:row.source.observedAt, releasedAt:row.source.releasedAt,
      reports:row.fundOptionReports!.length, receipt:row.source.sha256 }))
    .catch(error => ({ status:error instanceof DocumentReadTimeout ? "fund_options_timeout" : "fund_options_unavailable" }));
  const {issuerAnalysts, fundComparisons} = await analystJob;
  const morningTape = await morningJob ?? {status:"skipped_public_only"};
  const openingIssuers = mode.freePriceAccount ? await collectMorningDistributions(PROJECT_ROOT) : [];
  for (const row of openingIssuers) if (row.status === "needs_review")
    console.error("Recheck the opening distribution for " + row.fund);
  const fundWarning = fundEvidenceWarning(fundComparisons);
  if(fundWarning) console.error(fundWarning);
  // The draft fixes its cutoff on entry. Join every independent collector
  // first so a slower source cannot miss its own publication window.
  const [wholesaleMarketOrders,treasuryBuybacks,japanLongYields,dealerOutlook,germanLongYields,savingsPurchases,twInstitutions,twMargins,euroPrivateEquity,irishHouseholds,danishHouseholds,realYields,projections,jolts]=await Promise.all(
    [wholesaleJob,buybackJob,japanLongJob,dealerJob,foreignDurationJob,savingsJob,twInstitutionsJob,twMarginsJob,euroEquityJob,irishJob,danishJob,realYieldsJob,projectionsJob,joltsJob]);
  const analystDistance = await distanceJob;
  if (["incomplete","analyst_distance_review"].includes(analystDistance.status))
    console.error("Check the analyst target comparisons with consensus:analyst-distance. Continuing independently.");
  const etfiqTechnicals = await technicalJob;
  const regionalTrends = await regionalJob ?? {status:"primary_available"};
  if(etfiqTechnicals.status!=="checked")console.error("Check the dated ETFIQ technical readings for all five funds.");
  const federalTransfers = await federalTransfersJob;
  const taiwanClose = await taiwanCloseJob;
  if (taiwanClose instanceof TaiwanCloseConflict) throw taiwanClose;
  // A completed overnight options visit can outlive provider access.
  // Finish its local write before the draft takes its evidence cutoff.
  const recoveredOptions = mode.weekday ? await resumeOptionVisit(PROJECT_ROOT,new Date().toISOString())
    .catch(()=>{console.error("Check the incomplete options visit before relying on the five profiles.");return "review" as const;})
    : null;
  const curve = evidence.sources.find(source => source.id === TREASURY_CURVE_ID && source.status === "ok");
  const consensus = await collect("publish-consensus.ts", curve ? ["--prepared-treasury", basename(output), digest(evidence)] : []);
  const issuerRevenue = await collect("research-issuer-revenue.ts", ["--collect-only"], 60_000)
    .catch((error: { killed?: boolean; stderr?: string }) => ({
      status: "unavailable",
      error: error.killed ? "SEC earnings check exceeded 60 seconds"
        : error.stderr?.match(/^Error: (.+)$/m)?.[1] || "SEC earnings check did not complete",
    }));
  const reviewSources = await prepareReviewSources(PROJECT_ROOT).catch(() => ({ status: "source_unavailable" }));
  // Weekday evidence runs continue even while publishing is off. Stay inside
  // the original lock and never let an offline audit discard a good collection.
  // Use the same EDGAR inventory that produced the notices. Compare the
  // filings privately after the other SEC reads, with no effect on the draft.
  const reportedSales = form144.status === "collected_private_context" && form144.cutoff
    ? await collect("compare-sec-sales.ts", [mode.weekday ? "--collect" : "--replay", form144.cutoff], 90_000)
        .catch(() => ({status:"needs_original_review"}))
    : {status:"no_notice_receipt"};
  // Complete any explicitly requested evaluation using late independent
  // controls. The draft is already sealed. No new guest study can start here.
  const closingStudies = mode.weekday ? await (async () => {
    const {resumeRequestedChecks} = await import("../lib/consensus/closing-resume.ts");
    return resumeRequestedChecks(PROJECT_ROOT);
  })().catch(() => ({status:"review"})) : undefined;
  if (closingStudies?.status === "review")
    console.error("Check the pending private closing originals. The reviewed draft is independent.");
  // Reuse the independent receipts left by those studies before asking
  // for any missing, prospective ordinary-session controls. No paid feed.
  const archiveReferences = mode.weekday && mode.freePriceAccount ? await (async () => {
    const {weekdayArchiveReferences} = await import("../lib/consensus/weekday-archive-references.ts");
    return weekdayArchiveReferences(PROJECT_ROOT, consensus.baseEdition, mode);
  })().catch(() => ({status:"review"})) : undefined;
  if (archiveReferences && !["checked","pending","unregistered"].includes(archiveReferences.status))
    console.error("Check archiveReferences in the private preparation. No archive licence or outcome was inferred.");
  // Use an existing free sample only. Do not start a closing study or use any paid account.
  const sampleCheck = mode.weekday ? await (async () => {
    const {prepareLatestSampleCheck} = await import("../lib/consensus/marketparquet-session-review.ts");
    return prepareLatestSampleCheck(PROJECT_ROOT);
  })().catch(() => ({status:"review"})) : undefined;
  if (sampleCheck?.status === "review")
    console.error("Check the private MarketParquet sample and closing records. The draft remains independent.");
  // One completed CTA report after draft sealing. A report may move a trade
  // between two dates, or refer to a session older than the previous open.
  const priorDayTrades = mode.weekday ? await (async () => {
    const {reviewCtaWindow} = await import("../lib/consensus/cta-prior-window.ts");
    return reviewCtaWindow(PROJECT_ROOT,"latest");
  })().catch(() => ({status:"review",conditionChecks:null})) : undefined;
  if (priorDayTrades && priorDayTrades.status!=="checked"){
    console.error("Check CTA prior-day reports and all affected session dates. No settlement was changed.");
    if(priorDayTrades.conditionChecks?.flagged){
      const {flagged,volumeOnly,inspect}=priorDayTrades.conditionChecks;
      console.error("CTA · %d reports by trade date flagged · %d volume only · %d need a price check.",flagged,volumeOnly,inspect);
    }
  }
  const studyBoard = mode.weekday ? await (async () => {
    try {
      const {refreshStudyBoard} = await import("../lib/consensus/private-study-board.ts");
      const { edition, publicationGap, inputTarget, inputsMatched, cohorts, ready, needsReview, intakeFailures, collection, collectionLosses, olderObservations, dailyRules, pendingRules, morningHour, targetRevisions } =
        await refreshStudyBoard(PROJECT_ROOT,consensus);
      if (intakeFailures) console.error("Private evidence intake needs review on the study board.");
      if(typeof pendingRules==="object" && pendingRules?.breakdown.missing) {
        const {readings,missing}=pendingRules.breakdown;
        console.error("Draft source check · %d missing readings affect %d comparisons. See the private board under Proposed readings.",readings,missing);
      }
      if(pendingRules==="expired")
        console.error("The morning review window closed. Collect a fresh draft for the next session.");
      if(collection==="unverified" || collectionLosses?.length || olderObservations?.length || (typeof pendingRules==="object" && (pendingRules?.originalFailed || pendingRules?.lost)))
        console.error("This collection needs an original-source review. Check the draft rows on the private board.");
      return { status:"refreshed", edition, publicationGap, inputTarget, inputsMatched, cohorts, ready, needsReview, intakeFailures, collection, collectionLosses, olderObservations, dailyRules, pendingRules, morningHour, targetRevisions };
    } catch {
      console.error("Private study board could not refresh. Check the saved edition and settlement state.");
      return { status:"unavailable" };
    }
  })() : undefined;
  const receipt = {
    schemaVersion: 1,
    preparedAt: new Date().toISOString(),
    editorial,
    empireSurvey: empire && evidence !== curves
      ? { status:"verified", dates:empire.source.data, indexComparisons:empire.rows.length*2 }
      : { status:empire === undefined ? "unavailable" : empire === null ? "outside_window" : "packet_full" },
    reviewSources,
    providerRequests: mode.freePriceAccount ? await readSentiSenseUsage(PROJECT_ROOT).catch(() => ({status:"counter_unavailable"})) : undefined,
    studyBoard,
    closingStudies,
    archiveReferences,
    sampleCheck,
    priorDayTrades,
    following,
    consensus,
    issuerRevenue,
    form144,
    reportedSales,
    firstRate,
    issuerDates,
    issuerSchedules,
    indexChecks,
    priorPremarket,
    morningTape,
    openingIssuers,
    cashComparisons: consensus.cashComparisons ?? [],
    regularComparisons: consensus.regularComparisons ?? [],
    sessionMonitor,
    deliveryGap,
    barRevisions,
    managerFunds,
    fundOptions,
    recoveredOptions,
    internationalEquities,
    regionalTrends,
    issuerAnalysts,
    earningsReleases: await earningsReleaseJob,
    iwmEarnings,
    listedIncome,
    iwmStatements,
    companyFilings,
    analystDistance,
    fundComparisons,
    treasuryBuybacks,
    japanLongYields,
    germanLongYields,
    realYields,
    projections,
    jolts,
    federalTransfers,
    euroPrivateEquity,
    irishHouseholds,
    danishHouseholds,
    savingsPurchases,
    twInstitutions,
    twMargins,
    taiwanClose,
    dealerOutlook,
    wholesaleMarketOrders,
    listingComparison,
    tradingCommodity,
    tltAuctionTrend,
    tltPremarket,
    tltCoreRange,
    regularCharts,
    etfiqTechnicals,
    monthlyReturnCheck:await monthlyReturnJob,
    tltClosingTrend,
    tltSettlementQualification,
    kibotSubscriber,
    regularSessionRanges: { rows: consensus.regularSessionRanges, marketHistory: marketHistoryRanges, firstRate: firstRateRanges },
  };
  await durableJSON(resolve(PROJECT_ROOT, ".editorial/latest-preparation.json"), receipt);
  console.log(JSON.stringify(receipt, null, 2));
} catch (error) {
  failure = { error };
  throw error;
} finally {
  rangeAbort.abort();
  await Promise.all([empireJob,pairedVolatilityJob, scheduleJob, distanceJob, regionalJob, technicalJob, earningsReleaseJob, federalTransfersJob, taiwanCloseJob, morningJob, monthlyReturnJob, joltsJob, projectionsJob, rangeJob, tltPremarketJob, freeFeeds, analystJob, wholesaleJob, japanLongJob, buybackJob, dealerJob, foreignDurationJob,savingsJob,twInstitutionsJob,twMarginsJob,euroEquityJob,irishJob,danishJob,realYieldsJob]);
  await finishPublicationLock(release, failure);
}
