import { createHash, randomUUID } from "node:crypto";
import {
  readFile,
  rename,
  readdir,
} from "node:fs/promises";
import { resolve } from "node:path";
import { acquirePublicationLock, finishPublicationLock } from "../publication-lock.ts";
import { durableJSON, durableDirectory, syncDirectory } from "../publication-storage.ts";
import { assertNoPendingEvaluation } from "./evaluation-transaction.ts";
import { FAMILIES } from "./registry.ts";
import { MARKETPARQUET_AGGREGATE_FILE, validateMarketParquetAggregate } from "./marketparquet-aggregate.ts";
import { KIBOT_RESEARCH_FILE, validateKibotResearch } from "./kibot-research.ts";
import { publicDate } from "../public-normalization.ts";
import { CHART_PREFIX, validateRegularCharts } from "./regular-chart.ts";
import { validateMatchedHours } from "./matched-hour.ts";
import { validateMorningDistributions } from "./morning-distributions.ts";
import { HOUR_PREFIX, validatePriorHours } from "./prior-hours.ts";
import { TAPE_PREFIX, validateMorningTape } from "./morning-tape.ts";
import { validateTltMomentum } from "./tlt-momentum.ts";
import { validateRegularComparisons } from "./regular-comparison.ts";
import { validateObservedFirstRate, verifyObservedFirstRate } from "./observed-firstrate.ts";
import { validateSessionSignals, verifySessionOriginals } from "./session-signals.ts";
import { dailyRuleBook } from "./daily-rule-book.ts";
import { validateDailyBreadth } from "./daily-rule-breadth.ts";
import { validateSourceCitation } from "./source-citation.ts";
import { isCftcPosition, validateCftcProvenance } from "./cftc-provenance.ts";
import { INSTRUMENTS, HORIZONS } from "./types.ts";
import { CALENDAR_ZONES } from "./time.ts";
import { holdingsSignal, validateHoldings } from "./holdings.ts";
import { validateIssuerGuidance } from "./issuer-guidance-match.ts";
import { validateTicRelease } from "./tic-release.ts";
import { validateSchwabRetailFlows } from "./schwab-retail-flows.ts";
import { validatePrimaryDealerPositions } from "./primary-dealer-positions.ts";
import { validateBlsPayrollNews } from "./bls-payroll-news.ts";
import { validateVxCurve } from "./vx-curve.ts";
import { validatePrivateCredit } from "./private-credit.ts";
import { validateOperfCapital } from "./operf-capital.ts";
import { validateHouseholdEquity } from "./household-equity.ts";
import { validateAnalystRatings } from "./analyst-ratings.ts";
import { validateEtfFlows } from "./etf-flows.ts";
import { validateFirstRateBreadth, validateFirstRateTechnical } from "./firstrate-technicals.ts";
import { validateTltPremarket } from "./tlt-premarket-signal.ts";
import { validateFirstRatePremarket, validatePremarketBreadth } from "./firstrate-premarket.ts";
import { RANGE_POLICY_V2, validateSessionRanges } from "./regular-session-range.ts";
import { validateEventOdds } from "./event-odds.ts";
import { TREASURY_AWARD_ID, validateTreasuryAuctionObservation } from "./treasury-auction-observation.ts";
import { validateTltCloseSignal } from "./tlt-close-signal.ts";
import { isTwMargin, validateTwMargins } from "./tw-margin-point.ts";
import {twEquityId,twBondId,validateTwInstitutions} from "./tw-institution-point.ts";
import {FOREIGN_DURATION_ID,validateForeignDuration} from "./foreign-duration-point.ts";
import {repoUseId,repoUseInput} from "./repo-use.ts";
import {dailyRuleWindow,nextRuleTarget} from "./daily-rule-window.ts";
import { validateNewsWindow } from "./news.ts";
import { verifyGdeltWindow } from "./news-window-proof.ts";
import { validateOptionPrints,verifyOptionPrints } from "./option-interest-proof.ts";
import { accountObservations, validateFuturesAccounts } from "./futures-evidence.ts";
import { ETF_CONTRACTS, validateFundOptions } from "./fund-options.ts";
import { MANAGER_FUNDS_ID, validateManagerFunds } from "./manager-funds.ts";
import {JOLTS_ID,validateJolts} from "./jolts-signal.ts";
import {FED_PROJECTIONS,validateProjections} from "./fed-projections.ts";
import {REAL_YIELDS_ID,validateRealYields} from "./treasury-real-yields.ts";
import { FEDERAL_TRANSFERS, validateFederalTransfers } from "./federal-transfers.ts";
import {EURO_PE_ID,validateEuroEquity} from "./ecb-private-equity.ts";
import {IRISH_ID,validateIrishHouseholds} from "./irish-households.ts";
import {DANISH_ID,validateDanishHouseholds} from "./danish-households.ts";
import {savingsInput,savingsId,savingsWindow} from "./treasury-savings-point.ts";
import {listedIncomeId,listedIncomeInput} from "./listed-income-point.ts";
import {iwmStatementId,iwmStatementInput} from "./iwm-statement-point.ts";
import {iwmEarningsId,iwmEarningsDailyInput,iwmEarningsWindow} from "./iwm-earnings-point.ts";
import {DEALER_OUTLOOK,validateDealerOutlook} from "./dealer-auction-outlook.ts";
import {BUYBACK_ID,validateBuyback} from "./treasury-buybacks.ts";
import {JGB_ID,validateJapanLongBonds} from "./japan-long-bonds.ts";
import {hasEarningsComparison, validateIssuerMargin} from "./issuer-margin.ts";
import {isFundReport,validateFundReports} from "./fund-reports.ts";
import { validateFilingEvents } from "./filing-events.ts";
import { isDistance, validateDistance } from "./analyst-distance.ts";
import { isDisclosureCount, validateDisclosureCounts } from "./fund-current-reports.ts";
import { hasTechnical, validateTechnicals } from "./etfiq-technicals.ts";
import { etfEvidence, validateEtfEvidence } from "./etf-evidence.ts";
import { RETAIL_AUCTION_ID, validateRetailAuction } from "./treasury-retail.ts";
import { WHOLESALE_ID, validateWholesale } from "./wholesale-activity.ts";
import { hasProfiles, validateOptionProfiles } from "./option-profile.ts";
import { isIssuerObservation, validateAnalystPanel } from "./issuer-analyst.ts";
import { INTERNATIONAL_TREND } from "./international-identity.ts";
import { INTERNATIONAL_ID, validateInternationalFunds } from "./international-equity.ts";
import {validateCurrencyEffect} from "./tlt-currency.ts";
import {validatePreviousMorning} from "./previous-morning.ts";
import {validateWeeklyTargets} from "./weekly-targets.ts";
import {validateTranslation} from "./tlt-fx-translation.ts";
import {validateChartCurrency} from "./tlt-chart-currency.ts";
import { TLT_AUCTION_TREND, validateAuctionTrend } from "./tlt-auction-trend.ts";
import { validateOrderActivity } from "./order-activity.ts";
import { validateFuturesOptions,verifyOptionInterest } from "./futures-options.ts";
import {isMove,validateMoves} from "./etf-move-check.ts";
import {checkReferenceRights} from "./cboe-website-access.ts";
import { validateMarketHistoryVolatility } from "./market-history-volatility.ts";
import { validateOptionActivity } from "./option-activity.ts";
import { validateSectorSignal } from "./twse-sector.ts";
import { taiwanObservationKey, validateTaiwan } from "./taiwan.ts";
import {validateDealerPolicy,DEALER_POLICY} from "./dealer-policy.ts";
import { NYFED_DESK_SURVEY_ID, validateNyFedDeskSurvey, verifyDealerPolicy } from "./nyfed-desk-survey.ts";
import { validateNyFedStockOutlook } from "./nyfed-stock-outlook.ts";
import { validateJapanPortfolioFlows } from "./japan-portfolio-flows.ts";
import { validateOnsInflation } from "./ons-inflation.ts";
import { validateFedRetailMoney } from "./fed-retail-money.ts";
import { validateUsTrade } from "./us-trade.ts";
import { freezeConsensus, validateConsensusRecords, versionedScoringPolicy } from "./as-issued.ts";
import type { Snapshot, HistoryEntry } from "./types.ts";
import {
  reviewedSignals,
  reviewedPolicySignals,
  reviewedEarningsCalendar,
  validateReview,
} from "./reviewed.ts";

export const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const date = (value: unknown) =>
  typeof value === "string" && !!publicDate(value);
const instant = (value: unknown) =>
  date(value) &&
  typeof value === "string" &&
  new Date(value).toISOString() === value;
export function validateSnapshot(snapshot: Snapshot, mode: "candidate" | "archive" = "candidate"): void {
  if (
    snapshot.schemaVersion !== 1 ||
    snapshot.origin !== "prospective" ||
    !/^[0-9TZ-]{20,30}$/.test(snapshot.id) ||
    !instant(snapshot.issuedAt) ||
    !instant(snapshot.cutoff) ||
    snapshot.cutoff > snapshot.issuedAt ||
    !snapshot.engineVersion
  )
    throw new Error("Invalid publication identity");
  if (
    !Array.isArray(snapshot.signals) ||
    !snapshot.signals.length ||
    new Set(snapshot.signals.map((s) => s.id)).size !== snapshot.signals.length
  )
    throw new Error("Signals must have unique identities");
  // Preserve the exact first Taiwan archive; its complete licence notice is supplied
  // separately at /consensus/ATTRIBUTION.txt and in the rendered source panel.
  // No new candidate or altered copy can use the earlier attribution format.
  const legacyTaiwanAttribution = mode === "archive" &&
    snapshot.id === "2026-11-04T22-24-25-360Z" &&
    digest(snapshot) === "cbfa41bc9745578cb32c7d6a5f872b29c4b10664d1df729f0114826ae7be973e";
  for (const signal of snapshot.signals) {
    validateEventOdds(signal, snapshot);
    validatePrivateCredit(signal);
    validateIssuerGuidance(signal, snapshot.cutoff);
    validateTicRelease(signal, snapshot.cutoff);
    validateSchwabRetailFlows(signal, snapshot.cutoff);
    validatePrimaryDealerPositions(signal, snapshot.cutoff);
    validateBlsPayrollNews(signal, snapshot.cutoff);
    validateVxCurve(signal, snapshot.cutoff);
    validateOperfCapital(signal, snapshot.cutoff);
    validateHouseholdEquity(signal);
    validateAnalystRatings(signal);
    validateEtfFlows(signal, snapshot.cutoff, snapshot.issuedAt);
    validateFirstRateTechnical(signal);
    validateFirstRatePremarket(signal, snapshot.cutoff);
    validateTltPremarket(signal, snapshot.cutoff);
    validateTltCloseSignal(signal, snapshot.cutoff);
    if (signal.id === TREASURY_AWARD_ID || signal.treasuryAuction !== undefined) {
      validateTreasuryAuctionObservation(signal, snapshot.cutoff, snapshot.signals.find(item => item.id === "treasury-calendar"));
    }
    validateOrderActivity(signal);
    validateFuturesOptions(signal);
    validateMarketHistoryVolatility(signal);
    validateCftcProvenance(signal);
    validateTaiwan(signal, legacyTaiwanAttribution);
    validateSectorSignal(signal, snapshot.cutoff);
    validateNyFedStockOutlook(signal);
    if (signal.id === NYFED_DESK_SURVEY_ID) validateNyFedDeskSurvey(signal, snapshot.cutoff);
    validateJapanPortfolioFlows(signal);
    validateUsTrade(signal);
    validateOnsInflation(signal, snapshot.cutoff);
    validateFedRetailMoney(signal, snapshot.cutoff);
    if (
      !FAMILIES.some((family) => family.id === signal.family) ||
      !signal.instruments.length ||
      signal.instruments.some((symbol) => !INSTRUMENTS.includes(symbol)) ||
      !signal.title ||
      !signal.methodology ||
      !signal.limitation
    )
      throw new Error(`Invalid signal contract: ${signal.id}`);
    if (
      !["available", "unavailable", "stale", "not_formed"].includes(
        signal.status,
      ) ||
      (signal.failureKind !== undefined &&
        !["transport", "validation"].includes(signal.failureKind)) ||
      !instant(signal.source.retrievedAt) ||
      Date.parse(signal.source.retrievedAt) > Date.parse(snapshot.cutoff)
    )
      throw new Error(`Invalid signal availability: ${signal.id}`);
    validateSourceCitation(signal.source.url);
    if (
      signal.status === "available" &&
      (!date(signal.source.observedAt) ||
        !signal.source.sha256 ||
        !/^[a-f0-9]{64}$/.test(signal.source.sha256))
    )
      throw new Error(`Available signal lacks provenance: ${signal.id}`);
    if (
      signal.source.observedAt &&
      Date.parse(signal.source.observedAt) > Date.parse(snapshot.cutoff)
    )
      throw new Error("Future observation");
    if (signal.directionalInstruments && (
      !Array.isArray(signal.directionalInstruments) ||
      new Set(signal.directionalInstruments).size !== signal.directionalInstruments.length ||
      signal.directionalInstruments.some(instrument => !signal.instruments.includes(instrument))
    )) throw new Error("Invalid directional instrument scope");
    for (const horizon of HORIZONS) {
      const score = signal.scores[horizon];
      if (
        score !== null &&
        (!Number.isFinite(score) ||
          Math.abs(score) > 1 ||
          signal.status !== "available")
      )
        throw new Error("Invalid directional score");
    }
    if (
      signal.series.some(
        (point, i) =>
          !date(point.date) ||
          Date.parse(point.date) > Date.parse(snapshot.cutoff) ||
          !Number.isFinite(point.value) ||
          (i > 0 && point.date <= signal.series[i - 1].date),
      )
    )
      throw new Error(
        `Unordered, duplicate, future or invalid series: ${signal.id}`,
      );
    if (
      signal.metrics.some(
        (metric) =>
          !Number.isFinite(metric.value) ||
          !date(metric.date) ||
          Date.parse(metric.date) > Date.parse(snapshot.cutoff),
      )
    )
      throw new Error("Invalid metric");
  }
  validateRegularCharts(snapshot.signals, snapshot.cutoff);
  validateTltMomentum(snapshot);
  validateRegularComparisons(snapshot);
  validateSessionSignals(snapshot.signals, snapshot.cutoff);
  validateObservedFirstRate(snapshot.signals,snapshot.cutoff,snapshot.issuedAt);
  validatePriorHours(snapshot.signals, snapshot.cutoff, snapshot.issuedAt);
  validateMorningTape(snapshot.signals, snapshot.cutoff, snapshot.issuedAt);
  validateMorningDistributions(snapshot);
  validateMatchedHours(snapshot);
  validateAuctionTrend(snapshot.signals, snapshot.cutoff);
  validateCurrencyEffect(snapshot);
  validateChartCurrency(snapshot);
  validateWeeklyTargets(snapshot);
  validatePreviousMorning(snapshot);
  validateTranslation(snapshot);
  validateInternationalFunds(snapshot.signals, snapshot.cutoff, snapshot.issuedAt);
  validateAnalystPanel(snapshot);
  validateFederalTransfers(snapshot.signals, snapshot.cutoff);
  validateEuroEquity(snapshot.signals,snapshot.cutoff);
  validateIrishHouseholds(snapshot.signals,snapshot.cutoff);
  validateDanishHouseholds(snapshot.signals,snapshot.cutoff);
  validateManagerFunds(snapshot.signals, snapshot.cutoff);
  validateFundOptions(snapshot.signals, snapshot.cutoff);
  validateFuturesAccounts(snapshot.signals, snapshot.cutoff);
  validateOptionPrints(snapshot.signals,snapshot.cutoff);
  validateJolts(snapshot.signals,snapshot.cutoff);
  validateProjections(snapshot.signals,snapshot.cutoff);
  validateRealYields(snapshot.signals,snapshot.cutoff);
  validateOptionProfiles(snapshot.signals,snapshot.cutoff);
  validateMoves(snapshot.signals,snapshot.cutoff);
  validateWholesale(snapshot.signals,snapshot.cutoff);
  validateRetailAuction(snapshot.signals,snapshot.cutoff);
  validateEtfEvidence(snapshot.signals,snapshot.cutoff);
  validateTechnicals(snapshot.signals,snapshot.cutoff,snapshot.issuedAt);
  validateDistance(snapshot.signals,snapshot.cutoff,snapshot.issuedAt);
  validateDisclosureCounts(snapshot.signals,snapshot.cutoff,snapshot.issuedAt);
  validateFilingEvents(snapshot.filingEvents,snapshot.signals,snapshot.cutoff,snapshot.issuedAt);
  validateFundReports(snapshot.signals,snapshot.cutoff);
  validateIssuerMargin(snapshot.signals,snapshot.cutoff);
  validateJapanLongBonds(snapshot.signals,snapshot.cutoff);
  validateBuyback(snapshot.signals,snapshot.cutoff);
  validateDealerOutlook(snapshot.signals,snapshot.cutoff);
  validateDealerPolicy(snapshot.signals,snapshot.cutoff);
  validateForeignDuration(snapshot.signals,snapshot.cutoff);
  validateTwInstitutions(snapshot.signals,snapshot.cutoff);
  validateTwMargins(snapshot.signals, snapshot.cutoff);
  validateFirstRateBreadth(snapshot.signals);
  validatePremarketBreadth(snapshot.signals, snapshot.cutoff);
  for (const catalyst of snapshot.catalysts) {
    validateSourceCitation(catalyst.url);
    if (
      !date(catalyst.at) ||
      !catalyst.title ||
      (catalyst.dateZone !== undefined &&
        (catalyst.at.length !== 10 ||
          !CALENDAR_ZONES.includes(catalyst.dateZone)))
    )
      throw new Error("Invalid catalyst");
    if (
      catalyst.kind === "release" &&
      Date.parse(catalyst.at) > Date.parse(snapshot.cutoff)
    )
      throw new Error("Future release");
  }
  if (snapshot.news) {
    const news = snapshot.news;
    const signal = snapshot.signals.find(
      (item) => item.id === "gdelt-finance-news",
    );
    const archiveURL = new URL(news.sourceUrl);
    if (
      !signal ||
      signal.status !== "available" ||
      signal.source.sha256 !== news.sourceHash ||
      !instant(news.batchAt) ||
      news.batchAt > snapshot.cutoff ||
      news.batchAt !== signal.source.observedAt ||
      archiveURL.protocol !== "https:" ||
      archiveURL.hostname !== "data.gdeltproject.org" ||
      archiveURL.search ||
      archiveURL.username ||
      archiveURL.password ||
      archiveURL.port ||
      !/^\/gdeltv2\/\d{14}\.gkg\.csv\.zip$/.test(archiveURL.pathname) ||
      !/^[a-f0-9]{64}$/.test(news.sourceHash) ||
      !Array.isArray(news.stories) ||
      news.stories.length !== news.storyCount ||
      news.storyCount < 1 ||
      news.positive + news.negative + news.balanced !== news.storyCount ||
      [
        news.positive,
        news.negative,
        news.balanced,
        news.matchedArticles,
        news.rowsScanned,
        news.publishers,
      ].some((value) => !Number.isInteger(value) || value < 0) ||
      news.matchedArticles < news.storyCount ||
      news.rowsScanned < news.matchedArticles ||
      news.meanTone === null ||
      !Number.isFinite(news.meanTone) ||
      Math.abs(news.meanTone) > 100 ||
      new Set(news.stories.map((story) => story.id)).size !== news.storyCount ||
      new Set(news.stories.map((story) => story.domain)).size !==
        news.publishers
    )
      throw new Error("Invalid news sample or provenance");
    validateNewsWindow(news,signal);
    for (const story of news.stories) {
      const url = new URL(story.url);
      if (
        !story.title ||
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.port ||
        url.hostname.replace(/^www\./, "") !== story.domain ||
        story.batchAt !== news.batchAt ||
        !Number.isFinite(story.tone) ||
        Math.abs(story.tone) > 100 ||
        !Number.isInteger(story.mentions) ||
        story.mentions < 1 ||
        (story.publishedAt !== null &&
          (!instant(story.publishedAt) || story.publishedAt > snapshot.cutoff))
      )
        throw new Error("Invalid sampled news story");
    }
  }
  for (const forecast of snapshot.forecasts ?? []) {
    if (
      !INSTRUMENTS.includes(forecast.instrument) ||
      !HORIZONS.includes(forecast.horizon) ||
      !Number.isFinite(forecast.probabilityUp) ||
      forecast.probabilityUp <= 0 ||
      forecast.probabilityUp >= 1 ||
      !date(forecast.trainedAt) ||
      forecast.trainedAt > snapshot.cutoff ||
      !forecast.modelId ||
      forecast.engineVersion !== snapshot.engineVersion ||
      forecast.target !== "next-session-open-to-horizon-close" ||
      forecast.priceAdjustment !== "total-return-adjusted"
    )
      throw new Error("Invalid as-issued model forecast");
  }
  if (snapshot.optionActivity) validateOptionActivity(snapshot.optionActivity, snapshot.cutoff);
  if (snapshot.regularSessionRanges !== undefined) validateSessionRanges(snapshot.regularSessionRanges, snapshot.cutoff);
  if(snapshot.signals.some(s=>s.id===iwmEarningsId)){
    const dates=iwmEarningsWindow(snapshot.cutoff);
    if(!dates || !iwmEarningsDailyInput(snapshot,dates.prior.session,dates.target.openAt))
      throw Error("IWM income comparison does not match the issue window or source fields");
  }
  if(snapshot.signals.some(s=>s.id===iwmStatementId)){
    const dates=iwmEarningsWindow(snapshot.cutoff);
    if(!dates || !iwmStatementInput(snapshot,dates.prior.session,dates.target.openAt))
      throw Error("IWM statutory net income does not match the issue window or source fields");
  }
  if(snapshot.signals.some(s=>s.id===listedIncomeId)){
    const dates=iwmEarningsWindow(snapshot.cutoff);
    if(!dates || !listedIncomeInput(snapshot,"MARKET",dates.prior.session,dates.target.openAt))
      throw Error("Listed net income does not match the issue window or source fields");
  }
  if(snapshot.signals.some(s=>s.id===savingsId)){
    const dates=savingsWindow(snapshot.cutoff);
    if(!dates || !savingsInput(snapshot,"MARKET",dates.prior.session,dates.target.openAt))
      throw Error("Savings evidence does not match the publication window");
  }
  if(snapshot.signals.some(s=>s.id===repoUseId)){
    const session=nextRuleTarget(snapshot.issuedAt);
    const dates=session && dailyRuleWindow(session);
    if(!dates || !repoUseInput(snapshot,dates.prior.session,dates.target.openAt))
      throw Error("Mean overnight usage does not match the dated reverse repo totals");
  }
  validateDailyBreadth(snapshot);
  const currentRules=dailyRuleBook.includes(snapshot.engineVersion);
  if(currentRules)dailyRuleBook.forVersion(snapshot.engineVersion,snapshot.cutoff,snapshot.issuedAt);
  else if(dailyRuleBook.rows.length && snapshot.issuedAt>=dailyRuleBook.rows[0].decidedAt)
    throw Error("Superseded daily engine at issue time");
  if(snapshot.engineVersion.startsWith("consensus-rules-3.") && !currentRules)
    throw Error("Unknown daily rule authorization");
  validateConsensusRecords(snapshot, mode === "candidate" || currentRules);
  const holdingSignals = snapshot.signals.filter(
    (s) => s.id.startsWith("sec-holdings-") && s.status === "available",
  );
  if (snapshot.holdings) {
    validateHoldings(snapshot.holdings, snapshot.cutoff);
    if (mode === "candidate" && (
      holdingSignals.length !== snapshot.holdings.length ||
      snapshot.holdings.some((item) => {
        const signal = holdingSignals.find(
          (s) => s.id === `sec-holdings-${item.id}`,
        );
        return (
          !signal ||
          JSON.stringify({ ...signal, collectionNote: undefined }) !==
            JSON.stringify(holdingsSignal(item))
        );
      })
    ))
      throw new Error("Institutional holdings and signal evidence disagree");
  } else if (holdingSignals.length)
    throw new Error("Institutional holdings require original report evidence");
  const reviews = snapshot.signals.filter((signal) =>
    signal.id.startsWith("review-"),
  );
  const policyReviews = snapshot.signals.filter((signal) =>
    signal.id.startsWith("policy-reviewed-"),
  );
  const issuerReviews = snapshot.signals.filter((s) =>
    s.id.startsWith("issuer-calendar-"),
  );
  const issuerCatalysts = snapshot.catalysts.filter((c) =>
    c.id.startsWith("issuer-earnings-"),
  );
  if (snapshot.review) {
    validateReview(snapshot.review, snapshot.cutoff);
    if (mode === "candidate" && (
      JSON.stringify(reviews) !==
      JSON.stringify(reviewedSignals(snapshot.review, snapshot.cutoff))
    ))
      throw new Error("Reviewed evidence and signal provenance disagree");
    if (mode === "candidate" && (
      JSON.stringify(policyReviews) !==
      JSON.stringify(reviewedPolicySignals(snapshot.review, snapshot.cutoff))
    ))
      throw new Error("Reviewed policy and source provenance disagree");
    const issuerCalendar = mode === "candidate" ? reviewedEarningsCalendar(
      snapshot.review,
      snapshot.cutoff,
    ) : null;
    if (issuerCalendar && (
      JSON.stringify(issuerReviews) !==
        JSON.stringify(issuerCalendar.signals) ||
      JSON.stringify(issuerCatalysts) !==
        JSON.stringify(issuerCalendar.catalysts)
    ))
      throw new Error(
        "Reviewed issuer calendar and source provenance disagree",
      );
  } else if (
    reviews.length ||
    policyReviews.length ||
    issuerReviews.length ||
    issuerCatalysts.length
  )
    throw new Error("Reviewed signals require their saved evidence packet");
  if ((currentRules || (mode === "candidate" && snapshot.engineVersion === "consensus-rules-2.0.0")) &&
      JSON.stringify(snapshot.signals) !== JSON.stringify(versionedScoringPolicy(snapshot).signals))
    throw new Error("Signals do not match the recorded directional policy");
}
export function observationDigest(snapshot: Snapshot): string {
  // A refetch alone must not create a new edition. Source revision or engine change does.
  return digest({
    engine: snapshot.engineVersion,
    signals: snapshot.signals.map(taiwanObservationKey).map((signal) => ({
      ...signal,
      summary: signal.status === "unavailable" ? null : signal.summary,
      collectionNote: undefined,
      eventOdds: signal.eventOdds?.method === "pmp-core-price-v1" ? {
        ...signal.eventOdds,
        anchor: { ...signal.eventOdds.anchor,
          source: { ...signal.eventOdds.anchor.source, retrievedAt:null, sha256:null } },
      } : signal.eventOdds,
      futuresAccounts: accountObservations(signal.futuresAccounts),
      // Acquisition times and whole-file digests still pin the source on
      // replay. They can change without changing any covered market.
      optionInterestReports: signal.optionInterestReports?.map(r => r.date),
      twseMonthStart: signal.twseMonthStart?.method,
      etfFlowUpdate: signal.etfFlowUpdate && {
        date:signal.etfFlowUpdate.date, net:signal.etfFlowUpdate.net, roundTrip:signal.etfFlowUpdate.roundTrip,
        percent:signal.etfFlowUpdate.percent, nav:signal.etfFlowUpdate.peers.navDate, category:signal.etfFlowUpdate.peers.category,
        creations:signal.etfFlowUpdate.peers.creations, redemptions:signal.etfFlowUpdate.peers.redemptions,
        flat:signal.etfFlowUpdate.peers.flat,
      },
      etfFlowPeers: signal.etfFlowPeers && {
        category: signal.etfFlowPeers.category, creations: signal.etfFlowPeers.creations,
        redemptions: signal.etfFlowPeers.redemptions, flat: signal.etfFlowPeers.flat, navDate: signal.etfFlowPeers.navDate,
      },
      metrics: signal.metrics.map((metric) => ({
        ...metric,
        date:
          signal.source.frequency === "scheduled events" ? null : metric.date,
      })),
      source: {
        ...signal.source,
        observedAt:
          signal.source.frequency === "scheduled events"
            ? null
            : signal.source.observedAt,
        retrievedAt: null,
        sha256: null,
        vintageAt: isCftcPosition(signal.id) ? signal.source.vintageAt : undefined,
      },
    })),
    catalysts: snapshot.catalysts,
    forecasts: snapshot.forecasts ?? [],
    news: snapshot.news ?? null,
    ...(snapshot.filingEvents ? {filingEvents: snapshot.filingEvents.groups} : {}),
    ...(snapshot.previousMorning ? { previousMorning:{session:snapshot.previousMorning.session,
      hours:snapshot.previousMorning.hours.map(({fund,up,down})=>({fund,up,down}))} } : {}),
    ...(snapshot.weeklyTargets ? { weeklyTargets: snapshot.weeklyTargets.map(({group,from,through,higher,lower,unchanged,uncertain}) =>
      ({group,from,through,higher,lower,unchanged,uncertain})) } : {}),
    ...(snapshot.tltFxTranslation ? { tltFxTranslation:{...snapshot.tltFxTranslation,
      verifiedAt:null,archiveHash:null} } : {}),
    ...(snapshot.tltChartCurrency ? { tltChartCurrency:{...snapshot.tltChartCurrency,
      verifiedAt:null,issuerAt:null,issuerHash:null,chartHash:null,archiveHash:null} } : {}),
    ...(snapshot.tltCurrencyEffect ? { tltCurrencyEffect: { ...snapshot.tltCurrencyEffect,
      verifiedAt:null, archiveHash:null, auctionHash:null } } : {}),
    ...(snapshot.preopenHours ? {
      preopenHours: snapshot.preopenHours.map(({ fund, session, movesBp }) => ({ fund, session, movesBp })),
    } : {}),
    ...(snapshot.matchedHours ? {
      matchedHours: snapshot.matchedHours.map(({ fund, session, previous, moveBp, previousMoveBp, volumeHundredths }) =>
        ({ fund, session, previous, moveBp, previousMoveBp, volumeHundredths })),
    } : {}),
    ...(snapshot.morningDistributions ? {
      morningDistributions: snapshot.morningDistributions.map(({ fund, session, pay, gapAfterCash }) =>
        ({ fund, session, pay, gapAfterCash })),
    } : {}),
    ...(snapshot.regularComparisons ? {
      regularComparisons: snapshot.regularComparisons.map(({ fund, session, openToClose, oneSession, fiveSessions, firstHourMoveAgrees }) =>
        ({ fund, session, openToClose, oneSession, fiveSessions, firstHourMoveAgrees })),
    } : {}),
    ...(snapshot.regularSessionRanges ? {
      regularSessionRanges: snapshot.regularSessionRanges.method === RANGE_POLICY_V2
        ? { method: RANGE_POLICY_V2, rows: snapshot.regularSessionRanges.rows.map(({ fund, session, closeFifth, source }) =>
            ({ fund, session, closeFifth, source })) }
        : snapshot.regularSessionRanges.rows.map(({ fund, session, closeFifth }) => ({ fund, session, closeFifth })),
    } : {}),
    ...(snapshot.optionActivity ? { optionActivity: { ...snapshot.optionActivity,
      rows: snapshot.optionActivity.rows.map(row => row.status === "observed"
        ? { symbol: row.symbol, status: row.status, putPercent: row.putPercent } : row) } } : {}),
    holdings:
      snapshot.holdings?.map((item) => ({
        ...item,
        current: { ...item.current, retrievedAt: null, hashes: null },
        previous: { ...item.previous, retrievedAt: null, hashes: null },
      })) ?? [],
    review: snapshot.review
      ? {
          ...snapshot.review,
          reviewedAt: null,
          sources: snapshot.review.sources.map((source) => ({
            ...source,
            retrievedAt: null,
            sha256: null,
          })),
        }
      : null,
  });
}
async function optionalJSON<T>(path: string): Promise<T | null> {
  try { return JSON.parse(await readFile(path, "utf8")) as T; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function indexedPublications(root: string, requireIndex = false): Promise<{ history: HistoryEntry[]; snapshots: Snapshot[] }> {
  const archive = resolve(root, "public/consensus");
  const indexPath = resolve(archive, "index.json");
  const history: HistoryEntry[] = requireIndex ? JSON.parse(await readFile(indexPath, "utf8")) : await optionalJSON<HistoryEntry[]>(indexPath) ?? [];
  if (!Array.isArray(history) || new Set(history.map(entry => entry.id)).size !== history.length)
    throw new Error("Invalid or duplicate history index");
  const snapshots: Snapshot[] = [];
  for (const [i, entry] of history.entries()) {
    if (!/^[0-9TZ-]{20,30}$/.test(entry.id) || !instant(entry.issuedAt) ||
        (i > 0 && entry.issuedAt <= history[i - 1].issuedAt))
      throw new Error("Invalid or nonchronological history index");
    const snapshot = await optionalJSON<Snapshot>(resolve(archive, `${entry.id}.json`));
    if (!snapshot) throw new Error("Indexed immutable archive is missing");
    validateSnapshot(snapshot, "archive");
    if (digest(snapshot) !== entry.sha256 || snapshot.id !== entry.id ||
        snapshot.issuedAt !== entry.issuedAt || snapshot.engineVersion !== entry.engineVersion)
      throw new Error("Immutable history failed verification");
    snapshots.push(snapshot);
  }
  return { history, snapshots };
}

async function unindexedFiles(root: string, history: HistoryEntry[]): Promise<string[]> {
  // Aggregate validation reports are reviewed public files beside the editions.
  const known = new Set(["index.json", "outcomes.json", "outcome-selection.json", MARKETPARQUET_AGGREGATE_FILE,
    KIBOT_RESEARCH_FILE, ...history.map(entry => `${entry.id}.json`)]);
  try {
    return (await readdir(resolve(root, "public/consensus"), { withFileTypes: true }))
      .filter(entry => !known.has(entry.name) && (entry.name.endsWith(".json") || entry.name.endsWith(".tmp")))
      .map(entry => entry.name).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/** Read-only build guard; recovery belongs to the locked publisher. */
export async function verifyPublicationTree(root: string): Promise<{ current: Snapshot; history: HistoryEntry[]; snapshots: Snapshot[] }> {
  await assertNoPendingEvaluation(root);
  const { history, snapshots } = await indexedPublications(root);
  const orphans = await unindexedFiles(root, history);
  if (orphans.length) throw new Error(`Unindexed publication files: ${orphans.join(", ")}`);
  const aggregate = await optionalJSON<unknown>(resolve(root, "public/consensus", MARKETPARQUET_AGGREGATE_FILE));
  if (aggregate !== null) validateMarketParquetAggregate(aggregate, history.map(entry => entry.id));
  const research = await optionalJSON<unknown>(resolve(root, "public/consensus", KIBOT_RESEARCH_FILE));
  if (research !== null) validateKibotResearch(research, history[0]);
  const current = await optionalJSON<Snapshot>(resolve(root, "lib/consensus/current.json"));
  if (!current || !history.length || history.at(-1)!.id !== current.id || digest(current) !== history.at(-1)!.sha256)
    throw new Error("Current edition differs from its immutable archive");
  validateSnapshot(current, "archive");
  return { current, history, snapshots };
}

/** Called only while holding the shared publication lock. Never rewrite archives. */
async function reconcilePublication(root: string): Promise<{ current: Snapshot | null; history: HistoryEntry[] }> {
  const { history, snapshots } = await indexedPublications(root);
  const currentPath = resolve(root, "lib/consensus/current.json");
  let current = await optionalJSON<Snapshot>(currentPath);
  if (current) {
    validateSnapshot(current, "archive");
    const indexed = history.find(entry => entry.id === current!.id);
    if (!indexed || digest(current) !== indexed.sha256)
      throw new Error("Current edition is not a verified indexed archive; recovery stopped");
  }
  const orphans = await unindexedFiles(root, history);
  if (orphans.length) {
    const archive = resolve(root, "public/consensus");
    const quarantine = resolve(root, ".consensus/publication-quarantine", randomUUID());
    await durableDirectory(quarantine, 0o700);
    const records = [];
    for (const name of orphans) {
      let validation = "valid unindexed edition; not committed to the publication index";
      try {
        const orphan = JSON.parse(await readFile(resolve(archive, name), "utf8")) as Snapshot;
        validateSnapshot(orphan, "archive");
        if (name !== `${orphan.id}.json`) throw new Error("Incomplete temporary publication file");
      } catch (error) { validation = error instanceof Error ? error.message : "Invalid unindexed file"; }
      // Preserve bytes privately rather than treating an uncommitted candidate as issued.
      await rename(resolve(archive, name), resolve(quarantine, name));
      await syncDirectory(quarantine);
      await syncDirectory(archive);
      records.push({ name, validation });
    }
    await durableJSON(resolve(quarantine, "manifest.json"), { recoveredAt: new Date().toISOString(), files: records });
  }
  const latest = snapshots.at(-1);
  if (latest && current?.id !== latest.id) {
    await durableJSON(currentPath, latest);
    current = latest;
  }
  return { current, history };
}

export type PublicationStep = "archive" | "index" | "current";
export const COLLECTION_REVIEW_MS = 4 * 3600000;
/** Replay the same original deliveries during read-only review and again
 * with the publication lock held. Include neutral and contextual evidence. */
export async function verifyCollectedSources(root: string, snapshot: Snapshot) {
  for (const signal of snapshot.signals) if (signal.twseMonthStart) {
    const { verifyTaiwanTurn } = await import("./taiwan-month-source.ts");
    await verifyTaiwanTurn(root, signal, snapshot.cutoff);
  }
  if (snapshot.signals.some(s => s.id === "twse-taiex-return" || s.id === "twse-taiex-price")) {
    const { verifyTaiwanClose } = await import("./taiwan-close-source.ts");
    await verifyTaiwanClose(root, snapshot.signals, snapshot.cutoff);
  }
  // A regular intramonth TAIEX reading can supply eight daily comparisons
  // even before the first approval. Recheck it while the lock is held.
  const twse=snapshot.signals.find(s=>s.id==="twse-taiex-return");
  if(twse && !twse.twseMonthStart && twse.status==="available" && twse.series.length>=2 &&
    twse.collectionNote===undefined && twse.failureKind===undefined &&
    twse.source.observedAt && twse.source.observedAt===nextRuleTarget(snapshot.issuedAt)){
    const {verifyTaiwanOriginal}=await import("./taiwan-originals.ts");
    if(!await verifyTaiwanOriginal(root,snapshot,"MARKET"))
      throw Error("The Taiwan daily return differs from its original delivery");
  }
  await verifySessionOriginals(root, snapshot.signals, snapshot.cutoff);
  await verifyObservedFirstRate(root,snapshot.signals,snapshot.cutoff);
  if (snapshot.signals.some(s => s.id.startsWith(HOUR_PREFIX))) {
    const { verifyPriorHours } = await import("./prior-hour-source.ts");
    await verifyPriorHours(root, snapshot);
  }
  if (snapshot.previousMorning !== undefined) {
    const {verifyPreviousMorning} = await import("./previous-morning-source.ts");
    await verifyPreviousMorning(root,snapshot);
  }
  if (snapshot.weeklyTargets !== undefined) {
    const { verifyWeeklyTargetSources } = await import("./weekly-target-source.ts");
    await verifyWeeklyTargetSources(root,snapshot);
  }
  if (snapshot.tltFxTranslation !== undefined) {
    const {verifyTranslation}=await import("./tlt-fx-translation-source.ts");
    await verifyTranslation(root,snapshot);
  }
  if (snapshot.tltChartCurrency !== undefined) {
    const {verifyChartCurrency}=await import("./tlt-chart-currency-source.ts");
    await verifyChartCurrency(root,snapshot);
  }
  if (snapshot.matchedHours !== undefined || snapshot.preopenHours !== undefined) {
    const { verifyMatchedHours } = await import("./matched-hour-source.ts");
    await verifyMatchedHours(root, snapshot);
  }
  if (snapshot.morningDistributions !== undefined) {
    const { verifyMorningDistributions } = await import("./morning-distribution-source.ts");
    await verifyMorningDistributions(root, snapshot);
  }
  if (snapshot.signals.some(s => s.id.startsWith(TAPE_PREFIX))) {
    const { verifyMorningTape } = await import("./morning-tape-source.ts");
    await verifyMorningTape(root, snapshot);
  }
  if(snapshot.signals.some(s=>s.id==="sec-private-equity-assets"&&s.status==="available")){
    const {verifySecFundReport}=await import("./private-fund-report.ts");
    await verifySecFundReport(root,snapshot.signals,snapshot.cutoff);
  }
  if(snapshot.signals.some(s=>s.id.startsWith(CHART_PREFIX)||hasProfiles(s)||isMove(s))){
    const {verifyChartAndOptionOriginals}=await import("./etf-move-source.ts");
    await verifyChartAndOptionOriginals(root,snapshot.signals,snapshot.cutoff,snapshot.regularSessionRanges,snapshot.regularComparisons);
  }
  if (snapshot.signals.some(isTwMargin)) {
    const { verifyTwMarginOriginals } = await import("./tw-margin-source.ts");
    validateTwMargins(snapshot.signals, snapshot.issuedAt);
    await verifyTwMarginOriginals(root, snapshot.signals, snapshot.cutoff);
  }
  if(snapshot.signals.some(s=>s.id===twEquityId || s.id===twBondId)){
    const {verifyTwInstitutionOriginals}=await import("./tw-institution-source.ts");
    validateTwInstitutions(snapshot.signals,snapshot.issuedAt);
    await verifyTwInstitutionOriginals(root,snapshot.signals,snapshot.cutoff);
  }
  if(snapshot.signals.some(s=>s.id===FOREIGN_DURATION_ID)){
    const {verifyForeignDurationOriginals}=await import("./foreign-duration-source.ts");
    validateForeignDuration(snapshot.signals,snapshot.issuedAt);
    await verifyForeignDurationOriginals(root,snapshot.signals,snapshot.cutoff);
  }
  if(snapshot.signals.some(s=>s.id===repoUseId)){
    const {verifyRepoUseOriginal}=await import("./repo-use-source.ts");
    await verifyRepoUseOriginal(root,snapshot.signals,snapshot.cutoff);
  }
  await verifyOptionInterest(root,snapshot.signals,snapshot.cutoff);
  await verifyOptionPrints(root,snapshot.signals,snapshot.cutoff);
  await verifyGdeltWindow(root,snapshot);
  if(snapshot.signals.some(s=>s.futuresAccounts)){
    const {verifyFuturesAccounts}=await import("./futures-source.ts");
    await verifyFuturesAccounts(root,snapshot.signals,snapshot.cutoff);
  }
  if (snapshot.signals.some(s=>s.id===MANAGER_FUNDS_ID)) {
    const { verifyManagerOriginals } = await import("./manager-source.ts");
    validateManagerFunds(snapshot.signals, snapshot.issuedAt);
    await verifyManagerOriginals(root, snapshot.signals, snapshot.cutoff);
  }
  if (snapshot.signals.some(s=>s.id===ETF_CONTRACTS)) {
    const { verifyFundOptionOriginals } = await import("./fund-options-source.ts");
    validateFundOptions(snapshot.signals, snapshot.issuedAt);
    await verifyFundOptionOriginals(root, snapshot.signals, snapshot.cutoff);
  }
  if(snapshot.signals.some(s=>s.id===JOLTS_ID)){
    const {verifyJoltsOriginals}=await import("./jolts-source.ts");
    validateJolts(snapshot.signals,snapshot.issuedAt);
    await verifyJoltsOriginals(root,snapshot.signals,snapshot.cutoff);
  }
  if(snapshot.signals.some(s=>s.id===FED_PROJECTIONS)){
    const {verifyProjectionOriginals}=await import("./fed-projections-source.ts");
    validateProjections(snapshot.signals,snapshot.issuedAt);
    await verifyProjectionOriginals(root,snapshot.signals,snapshot.cutoff);
  }
  if(snapshot.signals.some(s=>s.id===REAL_YIELDS_ID)){
    const {verifyRealYieldOriginals}=await import("./treasury-real-yields-source.ts");
    await verifyRealYieldOriginals(root,snapshot.signals,snapshot.cutoff);
  }
  if (snapshot.signals.some(s => s.id === FEDERAL_TRANSFERS)) {
    const { verifyFederalTransfers } = await import("./federal-transfer-source.ts");
    await verifyFederalTransfers(root, snapshot.signals, snapshot.cutoff);
  }
  if(snapshot.signals.some(s=>s.id===EURO_PE_ID)){
    const {verifyEuroEquity}=await import("./ecb-private-source.ts");
    await verifyEuroEquity(root,snapshot.signals,snapshot.cutoff);
  }
  if(snapshot.signals.some(s=>s.id===IRISH_ID)){
    const {verifyIrishHouseholds}=await import("./irish-household-source.ts");
    await verifyIrishHouseholds(root,snapshot.signals,snapshot.cutoff);
  }
  if(snapshot.signals.some(s=>s.id===DANISH_ID)){
    const {verifyDanishHouseholdOriginals}=await import("./danish-household-source.ts");
    await verifyDanishHouseholdOriginals(root,snapshot.signals,snapshot.cutoff);
  }
  if(snapshot.signals.some(s=>s.id===savingsId)){
    const {verifySavingsOriginals}=await import("./treasury-savings-source.ts");
    await verifySavingsOriginals(root,snapshot.signals,snapshot.cutoff);
  }
  if(snapshot.signals.some(s=>s.id===listedIncomeId)){
    const {verifyListedIncomeOriginals}=await import("./listed-income-source.ts");
    await verifyListedIncomeOriginals(root,snapshot.signals,snapshot.cutoff);
  }
  if(snapshot.signals.some(s=>s.id===iwmStatementId)){
    const {verifyIwmStatements}=await import("./iwm-statement-source.ts");
    await verifyIwmStatements(root,snapshot.signals,snapshot.cutoff);
  }
  if(snapshot.signals.some(s=>s.id===iwmEarningsId)){
    const {verifyIwmEarningsOriginals}=await import("./iwm-earnings-source.ts");
    await verifyIwmEarningsOriginals(root,snapshot.signals,snapshot.cutoff);
  }
  if (snapshot.signals.some(s=>s.id===DEALER_OUTLOOK)) {
    const {verifyDealerOriginals}=await import("./dealer-auction-source.ts");
    validateDealerOutlook(snapshot.signals,snapshot.issuedAt);
    await verifyDealerOriginals(root,snapshot.signals,snapshot.cutoff);
  }
  if (snapshot.signals.some(s=>s.id===BUYBACK_ID)) {
    const {verifyBuybackOriginals}=await import("./treasury-buybacks-source.ts");
    validateBuyback(snapshot.signals,snapshot.issuedAt);
    await verifyBuybackOriginals(root,snapshot.signals,snapshot.cutoff);
  }
  if (snapshot.signals.some(s=>s.id===DEALER_POLICY)) {
    await verifyDealerPolicy(root,snapshot.signals,snapshot.cutoff);
  }
  if (snapshot.signals.some(s=>s.id===JGB_ID)) {
    const {verifyJapanOriginals}=await import("./japan-long-bonds-source.ts");
    validateJapanLongBonds(snapshot.signals,snapshot.issuedAt);
    await verifyJapanOriginals(root,snapshot.signals,snapshot.cutoff);
  }
  if (snapshot.signals.some(hasEarningsComparison)) {
    const {verifyIssuerMargin}=await import("./issuer-margin-source.ts");
    validateIssuerMargin(snapshot.signals,snapshot.issuedAt);
    await verifyIssuerMargin(root,snapshot.signals,snapshot.cutoff);
  }
  if (snapshot.signals.some(isFundReport)) {
    const {verifyFundReportOriginals}=await import("./fund-report-source.ts");
    await verifyFundReportOriginals(root,snapshot.signals,snapshot.cutoff);
  }
  if (snapshot.signals.some(isDistance)) {
    const {verifyDistances} = await import("./analyst-distance-source.ts");
    await verifyDistances(root,snapshot.signals,snapshot.cutoff);
  }
  if (snapshot.filingEvents!==undefined || snapshot.signals.some(isDisclosureCount)) {
    const {verifyDisclosureOriginals} = await import("./fund-current-report-source.ts");
    await verifyDisclosureOriginals(root,snapshot.signals,snapshot.cutoff,snapshot.filingEvents);
  }
  if (snapshot.signals.some(hasTechnical)) {
    const { verifyTechnicalOriginals } = await import("./etfiq-technical-source.ts");
    await verifyTechnicalOriginals(root,snapshot.signals,snapshot.cutoff);
  }
  if (snapshot.signals.some(etfEvidence)) {
    const {verifyEtfOriginals}=await import("./etf-evidence-source.ts");
    await verifyEtfOriginals(root,snapshot.signals,snapshot.cutoff);
  }
  if (snapshot.signals.some(s=>s.id===RETAIL_AUCTION_ID)) {
    const { verifyRetailSource } = await import("./treasury-retail-source.ts");
    await verifyRetailSource(root,snapshot.signals,snapshot.cutoff);
  }
  if (snapshot.signals.some(s=>s.id===WHOLESALE_ID)) {
    const { verifyWholesale } = await import("./wholesale-source.ts");
    await verifyWholesale(root,snapshot.signals,snapshot.cutoff);
  }
  if (snapshot.signals.some(s => isIssuerObservation(s.id))) {
    const { verifyIssuerAnalystOriginals } = await import("./issuer-analyst-source.ts");
    await verifyIssuerAnalystOriginals(root,snapshot);
    const { verifyHoldingTargets } = await import("./holding-target-source.ts");
    await verifyHoldingTargets(root,snapshot);
  }
  if (snapshot.signals.some(s => s.id === INTERNATIONAL_ID)) {
    const { verifyInternationalOriginals } = await import("./international-equity-source.ts");
    await verifyInternationalOriginals(root, snapshot.signals, snapshot.cutoff);
  }
  if (snapshot.signals.some(s => s.id === INTERNATIONAL_TREND)) {
    const { verifyRegionalOriginals } = await import("./international-trend-source.ts");
    await verifyRegionalOriginals(root, snapshot.signals, snapshot.cutoff);
  }
  if (snapshot.signals.some(s => s.id===TLT_AUCTION_TREND)) {
    const { verifyTltAuctionOriginals } = await import("./tlt-auction-source.ts");
    await verifyTltAuctionOriginals(root,snapshot.signals,snapshot.cutoff);
    if (snapshot.tltCurrencyEffect) {
      const {verifyCurrencyOriginal}=await import("./tlt-currency-source.ts");
      await verifyCurrencyOriginal(root,snapshot);
    }
  }
  if (snapshot.signals.some(signal => signal.eventOdds)) {
    const { verifyOddsOriginals } = await import("./event-odds-source.ts");
    await verifyOddsOriginals(root, snapshot);
  }
}

function assertCollectionWindow(draft: Snapshot, at: string, startedAt: string) {
  if (!instant(at) || !instant(draft.cutoff) || !instant(draft.issuedAt) ||
      draft.cutoff > draft.issuedAt || at < draft.issuedAt || at < startedAt ||
      Date.parse(at) - Date.parse(draft.cutoff) > COLLECTION_REVIEW_MS)
    throw new Error("Publication requires a recent reviewed collection");
  const target = nextRuleTarget(draft.cutoff);
  if (!target || nextRuleTarget(at) !== target)
    throw new Error("The issue window closed or the next opening is unverified. Collect a new draft.");
}

export async function publishCollectedSnapshot(
  root: string,
  draft: Snapshot,
  expectedHash: string,
  expectedCurrentId: string | null,
  clock: () => string = () => new Date().toISOString(),
) {
  if (digest(draft) !== expectedHash) throw new Error("Reviewed collection hash changed");
  const issuedAt = clock();
  assertCollectionWindow(draft, issuedAt, issuedAt);
  return publishSnapshot(root, { ...draft, issuedAt, id: issuedAt.replace(/[:.]/g, "-") }, {
    expectedCurrentId,
    // Acquiring the lock and rechecking local originals can cross the bell.
    beforeArchive: () => assertCollectionWindow(draft, clock(), issuedAt),
  });
}

export async function publishSnapshot(
  root: string,
  snapshot: Snapshot,
  options: {
    afterStep?: (step: PublicationStep) => void | Promise<void>;
    expectedCurrentId?: string | null;
    beforeArchive?: () => void;
  } = {},
): Promise<{ changed: boolean; id: string; sha256: string }> {
  validateSnapshot(snapshot);
  checkReferenceRights(snapshot.signals,snapshot.issuedAt);
  const currentPath = resolve(root, "lib/consensus/current.json"),
    archive = resolve(root, "public/consensus"),
    indexPath = resolve(archive, "index.json");
  const release = await acquirePublicationLock(root, "consensus");
  let failure: {error: unknown} | undefined;
  try {
    await assertNoPendingEvaluation(root);
    // Reopen even an initially empty book under the publication lock. A first
    // approval can have landed while this process was collecting V2 inputs.
    const { verifyRulePublication }=await import("./daily-rule-review.ts");
    await verifyRulePublication(root,snapshot);
    await verifyCollectedSources(root, snapshot);
    const { current: prior, history: index } = await reconcilePublication(root);
    if (options.expectedCurrentId !== undefined && (prior?.id ?? null) !== options.expectedCurrentId)
      throw new Error("Current edition changed after collection; review a new draft");
    if (snapshot.signals.some(signal=>signal.id.startsWith("etfiq-flow-") || signal.etfFlowUpdate!==undefined)) {
      const {verifyFlowUpdates} = await import("./etf-flow-peers.ts");
      await verifyFlowUpdates(root,snapshot,prior);
    }
    // Later 8-K/A filings can correct a results release we already carry.
    const releasesToCheck = snapshot.review?.sources.filter(source => source.id.startsWith("release-") &&
      ((source.id.startsWith("release-sec-") && Date.parse(snapshot.cutoff) - Date.parse(source.publishedAt) <= 7 * 86_400_000) ||
       !prior?.review?.sources.some(verified => digest(source) === digest(verified))));
    if (releasesToCheck?.length) {
      const { checkReviewSources } = await import("./review-sources.ts");
      await checkReviewSources(root, releasesToCheck, snapshot.cutoff);
    }
    if (prior && observationDigest(prior) === observationDigest(snapshot))
      return { changed: false, id: prior.id, sha256: digest(prior) };
    if (prior && snapshot.issuedAt <= prior.issuedAt)
      throw new Error("New edition must follow the current issue time");
    snapshot = freezeConsensus(snapshot);
    validateSnapshot(snapshot);
    const path = resolve(archive, `${snapshot.id}.json`),
      hash = digest(snapshot);
    if (index.some((entry) => entry.id === snapshot.id))
      throw new Error("Duplicate history entry");
    options.beforeArchive?.();
    await durableJSON(path, snapshot, true);
    await options.afterStep?.("archive");
    await durableJSON(indexPath, [
      ...index,
      {
        id: snapshot.id,
        issuedAt: snapshot.issuedAt,
        sha256: hash,
        engineVersion: snapshot.engineVersion,
      },
    ]);
    await options.afterStep?.("index");
    await durableJSON(currentPath, snapshot);
    await options.afterStep?.("current");
    return { changed: true, id: snapshot.id, sha256: hash };
  } catch (error) {
    failure = {error};
    throw error;
  } finally {
    await finishPublicationLock(release, failure);
  }
}
