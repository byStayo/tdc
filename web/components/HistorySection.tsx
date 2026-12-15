"use client";

import ReaderChoice from "./ReaderChoice";
import { ReaderSelect } from "./ReaderInput";
import type { briefingPerformance } from "@/lib/edition-display";
import { easternTime as time } from "@/lib/date-format";
import { ChevronRight, ExternalLink, History } from "lucide-react";
import { BOC_DECISION_RESEARCH } from "@/lib/consensus/boc-decision-study";
import { performanceView } from "@/lib/consensus/performance-view";
import { editionTiming } from "@/lib/consensus/edition-timing";
import { INSTRUMENTS } from "@/lib/consensus/types";
import type { DailySettlementStatus } from "@/lib/consensus/outcome-coverage-audit";
import { G17_MANUFACTURING_RESEARCH, IEM_ELECTION_RESEARCH, BLS_PAYROLL_RESEARCH, OFR_VOLATILITY_RESEARCH, OFR_GEOGRAPHIC_RESEARCH, KIBOT_DATED_RESEARCH, FOMC_EVE_RESEARCH, FT900_RESEARCH, QQQ_ISSUER_GUIDANCE_RESEARCH, SPY_CLOSE_LOCATION_RESEARCH, TIC_TREASURY_RESEARCH, SWVXX_FLOW_RESEARCH, VX_CURVE_RESEARCH, TAIL_RISK_RESEARCH, researchStudyFor, type FomcEveStudyRow, type KibotResearch } from "@/lib/consensus/kibot-research";
import type { HistoryEntry, Instrument, Snapshot } from "@/lib/consensus/types";
import styles from "./MorningBoard.module.css";
import EtfPriceChecks from "./EtfPriceChecks";
import layout from "./MorningLayout.module.css";
import { pct, date, datedYear } from "./MorningDisplay";
import type { Horizon } from "@/lib/consensus/types";

export interface Experiments {
  experiments: {
    id: string;
    instrument: string;
    horizon: string;
    testSamples?: number;
    candidateBrier?: number;
    baseRateBrier?: number;
    baselineBeaten: boolean;
  }[];
  source: { url: string };
  note: string;
}

export default function HistorySection({
  latestId, history, performance, dailySettlements, experiments, kibotResearch,
  loading, historyError, chooseIssue, openEdition, edition, instrument,
  horizon, showAllEditions, setShowAllEditions, historical, timing,
}: {
  latestId: string;
  history: HistoryEntry[];
  performance: ReturnType<typeof briefingPerformance>;
  dailySettlements: DailySettlementStatus[];
  experiments: Experiments;
  kibotResearch: KibotResearch | null;
  loading: boolean;
  historyError: string;
  chooseIssue: (id: string) => Promise<boolean>;
  openEdition: () => void;
  edition: Pick<Snapshot,"id"|"engineVersion">;
  instrument: Instrument;
  horizon: Horizon;
  showAllEditions: boolean;
  setShowAllEditions: React.Dispatch<React.SetStateAction<boolean>>;
  historical: boolean;
  timing: ReturnType<typeof editionTiming>;
}) {
  const fomcEve = kibotResearch?.studies.find((row): row is FomcEveStudyRow => "testEves" in row);
  const ofrStudy = kibotResearch?.studies.find(row => "nativeOnlySamples" in row);
  const geographicStudy = kibotResearch?.studies.find(row => "deferredNativeSamples" in row);
  const electionStudy = kibotResearch?.studies.find(row => "test2020Samples" in row);
  const manufacturingStudy = kibotResearch?.studies.find(row => "priorTechnicalTestSamples" in row);
  const cohort = performanceView(
    performance,
    instrument,
    horizon,
    edition.engineVersion,
  );
  const pendingTargets = (performance.awaiting[`${edition.id}/${horizon}`] ?? []).filter(
    ticker => instrument === "MARKET" || ticker === instrument,
  );
  const learning = performance.learning.filter(
    (item) =>
      (instrument === "MARKET" || item.instrument === instrument) &&
      item.horizon === horizon &&
      item.engineVersion === edition.engineVersion,
  );
  return <>
    <div className={styles.sectionHeading}>
      <div>
        <span className={styles.eyebrow}>
          HISTORY
        </span>
        <h2>Past editions and results</h2>
      </div>
      <label className={styles.issueSelect}>
        Saved edition
        <ReaderSelect
          value={edition.id}
          disabled={loading}
          onValue={value => void chooseIssue(value)}
        >
          {[...history].reverse().map((entry) => (
            <option value={entry.id} key={entry.id}>
              {date(entry.issuedAt)} · {time(entry.issuedAt)} ET
            </option>
          ))}
        </ReaderSelect>
      </label>
    </div>
    {loading && <p role="status">Loading edition…</p>}
    {historyError && <p role="alert">{historyError}</p>}
    <nav className={styles.historyJumps} aria-label="In History">
      <a href="#history-results">Results</a>
      <a href="#history-editions">Editions</a>
      {!historical && horizon==="daily" && dailySettlements.length>0 && <a href="#history-settlements">Settlements</a>}
      {kibotResearch && <a href="#history-studies">ETF studies</a>}
      <a href="#history-models">Model tests</a>
    </nav>
    {pendingTargets.length > 0 && <p className={styles.pendingTargets}>
      {pendingTargets.length} {horizon} {pendingTargets.length === 1 ? "target awaits" : "targets await"} verified prices or reviewed calendar coverage for this edition.
      These are unresolved edition targets, not independent training samples.
    </p>}
    <div className={styles.historyStats} id="history-results" tabIndex={-1}>
      <div>
        <span>As-issued editions</span>
        <strong>{history.length}</strong>
        <small>Immutable, source-linked snapshots</small>
      </div>
      <div>
        <span>
          {instrument === "MARKET"
            ? "Instrument outcomes"
            : "Scored outcomes"}
        </span>
        <strong>{cohort.resolved ?? "—"}</strong>
        <small>
          {performance.status === "awaiting_price_evidence"
            ? "Requires verified future session prices"
            : `${horizon} outcomes · ${instrument === "MARKET" ? "across five instruments" : "verified session prices"}`}
        </small>
      </div>
      <div>
        <span>Directional accuracy</span>
        <strong>{pct(cohort.accuracy)}</strong>
        <small>
          {cohort.calls ?? "—"} {horizon} calls · {timing.ruleLabel}
        </small>
      </div>
      <div>
        <span>Trained model</span>
        <strong>
          {learning.some(
            (item) =>
              item.activeModelId ||
              (item.activeModelId === undefined && item.promoted),
          )
            ? "Active"
            : "Pending"}
        </strong>
        <small>
          {Math.max(0, ...learning.map((item) => item.samples))}{" "}
          resolved observations per target
        </small>
      </div>
    </div>
    <p className={styles.finePrint}>
      {instrument === "MARKET" &&
        "MARKET is context only; it has no scored trade. Figures above summarize this horizon across the five instrument editions. "}
      Figures and training are specific to {timing.ruleLabel}. Scoring
      uses the last edition before each session opens, including when
      the rule version changes. Earlier editions remain in the audit
      record. Model qualification requires at least 100 new,
      non-overlapping test outcomes and an uncertainty check against
      the baselines.
    </p>
    <p className={styles.finePrint}>
      This conservative gate takes time: roughly 500 daily, 2,500
      weekly or 10,500 monthly session labels before a first candidate
      can be tested (about 2, 10 or 42 trading years). Extra editions
      do not shorten that wait. Missing data can extend it. Promotion
      may never occur; unqualified projections stay withheld.
    </p>
    <div className={styles.twoColumns}>
      <section className={styles.panel} id="history-editions" tabIndex={-1}>
        <h3>The record, exactly as it was</h3>
        <p className={styles.muted}>
          Each publication preserves its cutoff, observations and
          calculation version. Later revisions cannot quietly rewrite
          an old call.
        </p>
        <div className={styles.editionList}>
          {[...history]
            .reverse()
            .slice(0, showAllEditions ? history.length : 5)
            .map((entry) => (
              <ReaderChoice
                key={entry.id}
                data-edition={entry.id}
                aria-current={entry.id === edition.id ? "true" : undefined}
                onClick={async () => {
                  if (await chooseIssue(entry.id)) {
                    openEdition();
                    window.scrollTo(0,0);
                  }
                }}
              >
                <History size={17} />
                <span>
                  {date(entry.issuedAt)} · {time(entry.issuedAt)} ET
                  <small>{entry.engineVersion}{entry.id === latestId ? " · Latest" : ""}{entry.id === edition.id ? " · Viewing" : ""}</small>
                </span>
                <ChevronRight size={17} />
              </ReaderChoice>
            ))}
        </div>
        {history.length > 5 && <ReaderChoice className={styles.historyToggle} aria-expanded={showAllEditions} onClick={() => setShowAllEditions(value => !value)}>{showAllEditions ? "Show latest 5 editions" : `Show all ${history.length} editions`}</ReaderChoice>}
      </section>
      <section className={styles.panel}>
        <h3>How improvement earns its place</h3>
        <ol className={styles.learningSteps}>
          <li>
            <strong>Freeze the forecast</strong>
            <span>
              Inputs are preserved before the target session opens.
            </span>
          </li>
          <li>
            <strong>Wait for the outcome</strong>
            <span>
              Compare the next 1, 5 and 21 complete sessions, adjusted
              for splits and distributions.
            </span>
          </li>
          <li>
            <strong>Train on the past</strong>
            <span>
              Chronological splits exclude labels that overlap
              validation or test dates.
            </span>
          </li>
          <li>
            <strong>Challenge the baseline</strong>
            <span>
              Evaluate calibration and Brier score against a base-rate
              model and the current model.
            </span>
          </li>
          <li>
            <strong>Promote only with evidence</strong>
            <span>
              Versioned candidates must improve held-out results. No
              learning or accuracy is claimed before that.
            </span>
          </li>
        </ol>
      </section>
    </div>
    {!historical && horizon === "daily" && dailySettlements.length > 0 && (
      <section className={`${styles.panel} ${styles.experiments}`} id="history-settlements" tabIndex={-1}>
        <div className={styles.panelHead}><h3>Recent daily settlements</h3></div>
        <div className={styles.tableScroll}>
          <table role="table">
            <caption>Verified prices for the last forecast before each open. Updated {datedYear(performance.generatedAt)} at {time(performance.generatedAt)} ET.</caption>
            <thead role="rowgroup"><tr role="row">
              <th scope="col" role="columnheader">Session and forecast</th>
              {instrument === "MARKET" ? <>
                <th scope="col" role="columnheader">Settled ETFs</th>
                <th scope="col" role="columnheader">Awaiting prices</th>
              </> : <th scope="col" role="columnheader">{instrument}</th>}
            </tr></thead>
            <tbody role="rowgroup">{dailySettlements.map(row => (
              <tr key={row.session} role="row">
                <th scope="row" role="rowheader"><a href={`/consensus/${row.edition}.json`}>{datedYear(row.session)}</a></th>
                {instrument === "MARKET" ? <>
                  <td role="cell" data-label="Settled ETFs">{row.settled.join(", ") || "—"}</td>
                  <td role="cell" data-label="Awaiting prices">{INSTRUMENTS.filter(symbol => symbol !== "MARKET" && !row.settled.includes(symbol)).join(", ") || "—"}</td>
                </> : <td role="cell" data-label={instrument}>{row.settled.includes(instrument) ? "Settled" : "Awaiting prices"}</td>}
              </tr>
            ))}</tbody>
          </table>
        </div>
      </section>
    )}
    {!historical && <EtfPriceChecks instrument={instrument} />}
    {kibotResearch && (
      <section className={`${styles.panel} ${styles.experiments}`} id="history-studies" tabIndex={-1}>
        <div className={styles.panelHead}>
          <div>
            <h3>ETF validation research</h3>
            <p className={styles.muted}>Same-session forecast checks through {kibotResearch.through}.</p>
          </div>
        </div>
        <div className={styles.tableScroll}>
          <table role="table">
            <caption>Each check uses the last edition before the open. Eligible inputs meet the current model’s data requirements. A forecast can still abstain.</caption>
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">ETF</th>
                <th scope="col" role="columnheader">Sessions checked</th>
                {kibotResearch.schemaVersion !== 1 && <th scope="col" role="columnheader">Sessions with eligible inputs</th>}
                <th scope="col" role="columnheader">Forecast calls</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {kibotResearch.daily.filter(row => instrument === "MARKET" || row.instrument === instrument).map(row => (
                <tr key={row.instrument} role="row">
                  <th scope="row" role="rowheader">{row.instrument}</th>
                  <td role="cell" data-label="Sessions checked">{row.sessions}</td>
                  {kibotResearch.schemaVersion !== 1 && <td role="cell" data-label="Sessions with eligible inputs">{row.eligibleSessions}</td>}
                  <td role="cell" data-label="Forecast calls">{row.calls}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className={styles.tableScroll}>
          <table role="table" className={styles.studies}>
            <caption>Historical tests on sessions before the first public forecast. Lower Brier scores are better. Each model had to improve on the training base rate and a 50/50 forecast by more than 0.01.</caption>
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">Study</th>
                <th scope="col" role="columnheader">ETF</th>
                <th scope="col" role="columnheader">Held out / total</th>
                <th scope="col" role="columnheader">Model Brier</th>
                <th scope="col" role="columnheader">Comparison Brier</th>
                <th scope="col" role="columnheader">Result</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {kibotResearch.studies.filter(row => instrument === "MARKET" || row.instrument === instrument).map(row => (
                <tr key={`${researchStudyFor(row).id}:${row.family}:${row.instrument}`} role="row">
                  <th scope="row" role="rowheader">
                    {researchStudyFor(row).label}
                  </th>
                  <td role="cell" data-label="ETF">{row.instrument}</td>
                  <td role="cell" data-label="Held out / total">{row.testSamples} / {row.samples}</td>
                  <td role="cell" data-label="Model Brier">{row.modelBrier.toFixed(4)}</td>
                  <td role="cell" data-label="Comparison Brier">
                    Base rate {row.baseRateBrier.toFixed(4)}
                    {"fxOnlyBrier" in row && <><br />FX only {row.fxOnlyBrier.toFixed(4)}</>}
                    {"returnOnlyBrier" in row && <><br />{row.studyId === FOMC_EVE_RESEARCH.id ? "Prior session return only" : "Same-day return only"} {row.returnOnlyBrier.toFixed(4)}</>}
                    {"ageOnlyBrier" in row && <><br />Filing age only {row.ageOnlyBrier.toFixed(4)}</>}
                    {"controlBrier" in row && <><br />{KIBOT_DATED_RESEARCH
                      .find(study => study.id === row.studyId)?.controlLabel} {row.controlBrier.toFixed(4)}</>}
                    {"coinBrier" in row && <><br />50/50 {row.coinBrier.toFixed(4)}</>}
                  </td>
                  <td role="cell" data-label="Result">
                    {row.clearedMargin ? "Passed" : "Below threshold"}
                    {"exportCoefficientSign" in row && <><br />Export coefficient {row.exportCoefficientSign}</>}
                    {"eveCoefficientSign" in row && <><br />Calendar coefficient {row.eveCoefficientSign}</>}
                    {"earningsCoefficientSign" in row && <><br />Surprise coefficient {row.earningsCoefficientSign}
                      <br />95% interval for improvement over filing age alone {row.controlImprovement95.map(n => n.toFixed(4)).join(" to ")}</>}
                    {"studyId" in row && row.studyId === BLS_PAYROLL_RESEARCH.id && <>
                      <br />Revision coefficient {row.coefficientSign} (expected {BLS_PAYROLL_RESEARCH.expectedSign})
                      <br />95% interval for improvement over the headline alone {row.controlImprovement95.map(n => n.toFixed(4)).join(" to ")}
                    </>}
                    {"nativeOnlySamples" in row && <>
                      <br />Coefficient for falling volatility {row.coefficientSign} (expected {OFR_VOLATILITY_RESEARCH.expectedSign})
                      <br />95% interval for improvement over the rest of the index {row.controlImprovement95.map(n => n.toFixed(4)).join(" to ")}
                    </>}
                    {"deferredNativeSamples" in row && <>
                      <br />95% interval for improvement over U.S. stress alone {row.controlImprovement95.map(n => n.toFixed(4)).join(" to ")}
                      <br />Adjusted p-value {row.adjustedControlP.toFixed(4)} across {row.comparisonCount} comparisons
                    </>}
                    {"test2020Samples" in row && <>
                      <br />Coefficient for greater certainty {row.coefficientSign} (expected positive)
                      <br />95% interval for improvement over vote share {row.controlImprovement95.map(n => n.toFixed(4)).join(" to ")}
                      <br />Two-campaign test p-value {row.campaignControlP.toFixed(2)}
                    </>}
                    {"priorTechnicalTestSamples" in row && <>
                      <br />Manufacturing coefficient {row.coefficientSign} (expected positive)
                      <br />95% interval for improvement over total production alone {row.controlImprovement95.map(n => n.toFixed(4)).join(" to ")}
                    </>}
                    {"priorStudyTestSessions" in row && <>
                      <br />Services coefficient {row.coefficientSign} (expected negative)
                      <br />95% interval for improvement over headline inflation alone {row.controlImprovement95.map(n => n.toFixed(4)).join(" to ")}
                      <br />{row.priorStudyTestSessions} of {row.testSamples} final sessions appeared in an earlier TLT study.
                    </>}
                    {"excludedPriorDates" in row && <>
                      <br />Retail fund coefficient {row.coefficientSign} (expected positive)
                      <br />95% interval for improvement over deposits alone {row.controlImprovement95.map(n => n.toFixed(4)).join(" to ")}
                      <br />{row.excludedPriorDates} previously studied sessions were excluded before fitting.
                    </>}
                    {"excludedTargetOverlap" in row && <>
                      <br />TAIL holds equity index puts, Treasuries and cash. This comparison used reconstructed 2018–19 fund prices from three sessions before each forecast.
                      <br />95% interval for improvement over SPY and IEF {row.controlImprovement95.map(n => n.toFixed(4)).join(" to ")}
                      <br />Earlier SPY research overlapped {row.excludedTargetOverlap} target dates and {row.excludedInputOverlap} additional input dates. Both groups were excluded.
                      <br /><a href={TAIL_RISK_RESEARCH.prospectus} target="_blank" rel="noopener noreferrer">Cambria prospectus</a>
                      {" · "}<a href={TAIL_RISK_RESEARCH.prices} target="_blank" rel="noopener noreferrer">Kibot price history</a>
                    </>}
                    {"strictBeforeCutoff" in row && <><br />{row.strictBeforeCutoff} dates have a verified pre-open receipt</>}
                    {"testRateChanges" in row && <>
                      <br />The Bank of Canada changed its rate at {row.testRateChanges} of the {row.testSamples} held-out decisions.
                      <br />95% interval for improvement over prior rate changes {row.controlImprovement95.map(n => n.toFixed(4)).join(" to ")}
                      <br /><a href={BOC_DECISION_RESEARCH.source}>Bank of Canada policy rates</a>
                      {" · "}<a href={BOC_DECISION_RESEARCH.usControl}>Federal Reserve policy rates</a>
                    </>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {kibotResearch.schemaVersion >= 3 && (instrument === "MARKET" || instrument === "DIA") && (
          <p className={styles.muted}>
            The DIA study tested whether the monthly change in U.S. exports added predictive value beyond the euro–dollar rate.
            It used the first 7:48 a.m. New York cutoff after publication and excluded shortened sessions. Passing also required a positive export
            coefficient and an improvement of more than 0.01 over FX alone. These historical dates overlap earlier studies.{" "}
            <a href={FT900_RESEARCH.census} target="_blank" rel="noopener noreferrer">U.S. Census Bureau and BEA trade releases</a>
            {" · "}<a href={FT900_RESEARCH.ecb} target="_blank" rel="noopener noreferrer">ECB exchange rates</a>
          </p>
        )}
        {kibotResearch.schemaVersion >= 4 && (instrument === "MARKET" || instrument === "SPY") && (
          <p className={styles.muted}>
            The SPY study tested whether the close’s position within a full New York calendar day’s trading range added
            information beyond that day’s open-to-close return. The outcome was a later regular session’s direction.
            Historical 2025 bars were retrieved in 2026. The replay applied the provider’s delivery delay and reused dates
            from earlier studies. Passing required a positive close-location coefficient and a Brier improvement greater than
            0.01 against each comparison.{" "}
            <a href={SPY_CLOSE_LOCATION_RESEARCH.bars} target="_blank" rel="noopener noreferrer">Market History bar definitions</a>
            {" · "}<a href={SPY_CLOSE_LOCATION_RESEARCH.delivery} target="_blank" rel="noopener noreferrer">Delivery schedule</a>
            {" · "}<a href={SPY_CLOSE_LOCATION_RESEARCH.terms} target="_blank" rel="noopener noreferrer">Source terms</a>
          </p>
        )}
        {fomcEve && (instrument === "MARKET" || instrument === "SPY") && (
          <p className={styles.muted}>
            The Fed calendar study paired the session before each originally scheduled decision with the same weekday
            one week earlier, using schedules the Fed announced the year before. The final test covered {fomcEve.testSamples} sessions,
            including {fomcEve.testEves} meeting eves. The comparison used the preceding session’s return. Some test dates also appear in earlier SPY research.
            {" "}<a href={FOMC_EVE_RESEARCH.schedule} target="_blank" rel="noopener noreferrer">Original Fed schedule</a>
            {" · "}<a href={FOMC_EVE_RESEARCH.paper} target="_blank" rel="noopener noreferrer">New York Fed research</a>
          </p>
        )}
        {kibotResearch.schemaVersion >= 6 && (instrument === "MARKET" || instrument === "QQQ") && (
          <p className={styles.muted}>
            The QQQ study compared AMD, NVIDIA and Texas Instruments revenue with each company’s earlier guidance midpoint.
            The target was the first session after all required filing dates. Shortened sessions were excluded and overlapping releases
            counted once. The comparison used time since the announcement. These three semiconductor companies were selected
            for source availability. Eleven of the final 25 dates also appeared in the older QQQ momentum test.{" "}
            <a href={QQQ_ISSUER_GUIDANCE_RESEARCH.sec} target="_blank" rel="noopener noreferrer">Original SEC filings</a>
            {" · "}<a href={QQQ_ISSUER_GUIDANCE_RESEARCH.timing} target="_blank" rel="noopener noreferrer">EDGAR release timing</a>
          </p>
        )}
        {kibotResearch.schemaVersion >= 7 && (instrument === "MARKET" || instrument === "TLT") && (
          <p className={styles.muted}>
            The TLT study followed 126 original monthly Treasury releases. It tested whether foreign demand for Treasury
            bonds and notes added information beyond demand for other U.S. securities and the 2023 reporting change.{" "}
            <a href={TIC_TREASURY_RESEARCH.source}>Treasury release times</a>
          </p>
        )}
        {kibotResearch.schemaVersion >= 7 && (instrument === "MARKET" || instrument === "SPY") && (
          <p className={styles.muted}>
            The retail study followed the final full reporting week of each month for the same Schwab investor share class.
            Its comparison used the fund’s yield. The volatility study compared the two nearest monthly VIX futures against
            the second contract alone. Both settlements matched the exchange on all 247 reconstructed dates. Four dates
            also had an independently dated copy before the next 8 a.m. cutoff.{" "}
            <a href={SWVXX_FLOW_RESEARCH.source}>SEC fund filings</a>
            {" · "}<a href={VX_CURVE_RESEARCH.source}>Futures settlement data</a>
          </p>
        )}
        {kibotResearch.schemaVersion >= 8 && (instrument === "MARKET" || instrument === "TLT") && (
          <p className={styles.muted}>
            The payroll study used original 8:30 a.m. Eastern employment reports. It tested whether revisions to the
            previous two months added information about TLT’s open-to-close direction on the next trading day,
            beyond the newly reported change in payrolls. January benchmark reports and shortened target sessions were excluded.{" "}
            <a href={BLS_PAYROLL_RESEARCH.source}>Bureau of Labor Statistics employment reports</a>
          </p>
        )}
        {ofrStudy && (instrument === "MARKET" || instrument === "SPY") && (
          <p className={styles.muted}>
            The Office of Financial Research study tested whether falling volatility predicted SPY’s next full-session direction.
            Official files archived before the forecast cutoff supplied {ofrStudy.nativeOnlySamples} eligible dates, below the 120 needed for that test.
            The separately registered comparison used {ofrStudy.nativeSamples} dates from original files and {ofrStudy.mirrorSamples} from
            timestamped copies, rounding all inputs to four decimals. The interval describes uncertainty in the comparison.{" "}
            <a href={OFR_VOLATILITY_RESEARCH.source}>OFR Financial Stress Index</a>
            {" · "}<a href={OFR_VOLATILITY_RESEARCH.archive}>Library of Congress archive</a>
            {" · "}<a href={OFR_VOLATILITY_RESEARCH.mirror}>Four-decimal archive</a>
          </p>
        )}
        {electionStudy && (instrument === "MARKET" || instrument === "SPY") && (
          <p className={styles.muted}>
            The Iowa Electronic Markets contracts priced the U.S. presidential popular vote. The study tested whether
            greater certainty about its winner helped predict SPY’s next full session beyond the expected vote-share margin.
            Both parties’ contracts traded in both markets on every included date. The two held-out campaigns contributed
            {" "}{electionStudy.test2020Samples} SPY sessions for 2020 and {electionStudy.test2024Samples} for 2024.
            The interval describes variation within those campaigns.{" "}
            <a href={IEM_ELECTION_RESEARCH.olderData}>Iowa historical election data</a>
            {" · "}<a href={IEM_ELECTION_RESEARCH.recentData}>Iowa 2024 election data</a>
          </p>
        )}
        {manufacturingStudy && (instrument === "MARKET" || instrument === "DIA") && (
          <p className={styles.muted}>
            The Federal Reserve manufacturing study tested DIA’s open-to-close direction on the next full session.
            Of {manufacturingStudy.monthlyReleases} original releases, {manufacturingStudy.unconfirmedClocks} had unconfirmed time zones
            and one had two preliminary months. The earlier DIA technical study used {manufacturingStudy.priorTechnicalTestSamples} of
            the {manufacturingStudy.testSamples} held-out dates. The interval describes uncertainty in the comparison.{" "}
            <a href={G17_MANUFACTURING_RESEARCH.source}>Federal Reserve monthly reports</a>
            {" · "}<a href={G17_MANUFACTURING_RESEARCH.vintages}>Original growth estimates</a>
          </p>
        )}
        {geographicStudy && (instrument === "MARKET" || instrument === "DIA") && (
          <p className={styles.muted}>
            The regional stress test asked whether a fall in financial stress outside the U.S. helped predict a positive DIA session.
            It used {geographicStudy.nativeSamples} original Treasury observations and {geographicStudy.mirrorSamples} timestamped copies.
            The study held {geographicStudy.deferredNativeSamples} early original releases until two federal business days had elapsed
            since the observation.{" "}
            <a href={OFR_GEOGRAPHIC_RESEARCH.source}>Treasury regional stress measures</a>
            {" · "}<a href={OFR_GEOGRAPHIC_RESEARCH.archive}>Archived Treasury releases</a>
          </p>
        )}
        <a className={layout.inspectLink} href={kibotResearch.source} target="_blank" rel="noopener noreferrer">
          Kibot research data terms <ExternalLink size={13} />
        </a>
      </section>
    )}
    <section className={`${styles.panel} ${styles.experiments}`} id="history-models" tabIndex={-1}>
      <div className={styles.panelHead}>
        <div>
          <span className={styles.eyebrow}>
            REAL DATA · HISTORICAL RECONSTRUCTION
          </span>
          <h3>The first models had to prove themselves.</h3>
        </div>
        <span className={styles.status}>
          {
            experiments.experiments.filter(
              (item) => item.baselineBeaten,
            ).length
          }{" "}
          / {experiments.experiments.length} cleared the gate
        </span>
      </div>
      <p className={styles.muted}>
        Nine currency models were trained on ECB reference-rate
        history using momentum, RSI, volatility and moving-average
        distance. None cleared the required improvement over the
        baselines. These experiments are separate from the prospective
        daily-consensus record.
      </p>
      <div className={styles.tableScroll}>
        <table role="table">
          <caption>
            Chronological holdout results. Brier score measures
            probability error; lower is better.
          </caption>
          <thead role="rowgroup">
            <tr role="row">
              <th scope="col" role="columnheader">Currency</th>
              <th scope="col" role="columnheader">Horizon</th>
              <th scope="col" role="columnheader">Test samples</th>
              <th scope="col" role="columnheader">Model error</th>
              <th scope="col" role="columnheader">Base-rate error</th>
              <th scope="col" role="columnheader">Decision</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {experiments.experiments.map((item) => (
              <tr key={item.id} role="row">
                <th scope="row" role="rowheader">{item.instrument}</th>
                <td role="cell" data-label="Horizon">{item.horizon}</td>
                <td role="cell" data-label="Test samples">{item.testSamples ?? "—"}</td>
                <td role="cell" data-label="Model error">{item.candidateBrier?.toFixed(4) ?? "—"}</td>
                <td role="cell" data-label="Base-rate error">{item.baseRateBrier?.toFixed(4) ?? "—"}</td>
                <td role="cell" data-label="Decision">
                  {item.baselineBeaten
                    ? "Shadow evaluation required"
                    : "Not promoted"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={styles.finePrint}>{experiments.note}</p>
      <a
        className={layout.inspectLink}
        href={experiments.source.url}
        target="_blank"
        rel="noopener noreferrer"
      >
        Source: European Central Bank <ExternalLink size={13} />
      </a>
    </section>
  </>;
}
