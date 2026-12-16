import { openingGap } from "./opening-gap.ts";
import {savedClosingCardAt} from "./close-scorecard-report.ts";
import { readVolatilityPairs } from "./volatility-pair-source.ts";
import { inputReceipts, type InputReceipts } from "./input-receipts.ts";
import { checkInputDelivery, deliveryStyles, renderInputDelivery } from "./input-delivery.ts";
import {privateOptionMove,renderOptionMove,type OptionMoveReview} from "./private-option-move.ts";
import { technicalReview,renderTechnicalReview,technicalStyles,type TechnicalReview } from "./private-etfiq-technicals.ts";
import { privateReturnReview, renderReturnReview, returnStyles, type ReturnReview } from "./private-return-review.ts";
import { pairStyles, privatePairs, renderPairs, type PairProgress } from "./private-pair-progress.ts";
import { readSharedProgress, renderSharedProgress, sharedStyles, type SharedProgress } from "./private-x-shared.ts";
import { readXArchive, renderXArchive, xArchiveStyles, type ArchiveCoverage } from "./private-x-archive.ts";
import { issuerSchedules, issuerSummary, latestIssuerDates, type IssuerCheck } from "./private-distributions.ts";
import { prepareArchiveControls, type ReferenceReadiness } from "./private-archive-controls.ts";
import { reviewPrivatePriceQueue, type PrivatePriceQueue } from "./private-price-queue.ts";
import type { PriceWindowReview } from "./private-price-windows.ts";
import { pricePlanStyles, renderPricePlan } from "./private-price-render.ts";
import { marketParquetDailyPolicy } from "./marketparquet-daily.ts";
import { privateAdditionStatus, privateSensitivityStatus, renderAdditions, additionStyles, type PrivateAdditions, type SourceSensitivity } from "./private-addition-status.ts";
import { privateOverseasStatus, renderOverseas, overseasStyles, type PrivateOverseas } from "./private-overseas-status.ts";
import { privateProviderUsage, renderProviderUsage, providerStyles, type ProviderUsage } from "./private-provider-usage.ts";
import { wsbHistory, wsbTerms } from "./marketgrep-coverage.ts";
import {renderVoteProgress,progressStyles} from "./private-rule-progress.ts";
import { privateFifteenStatus, renderFifteen, fifteenStyles, type PrivateFifteen } from "./private-fifteen-status.ts";
import { privateHedgeStatus, renderHedges, type PrivateHedges, privateFuturesStatus, renderFutures, futuresStyles, type PrivateFutures } from "./private-futures-status.ts";
import { privateFlowReview, renderFlowReview, type PrivateFlowReview } from "./private-sec-flow-review.ts";
import { randomUUID } from "node:crypto";
import { rename, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { durableDirectory, durableJSON, syncDirectory } from "../publication-storage.ts";
import {gapSteps,type SourceBreakdown} from "./daily-source-gaps.ts";
import type {PendingRuleCheck} from "./pending-rule-check.ts";
import {assertWitnessedBoard, deliverySteps, type OpeningDelivery, type OpeningWitness} from "./opening-delivery.ts";
import { allFunds } from "./daily-rule-protocol.ts";
import {readOpeningBalance,type BalanceView} from "./opening-balance-source.ts";
import { openingPriceReview } from "./trial-price-impact.ts";
import type { OpeningHistory, TrackedRules } from "./opening-history.ts";
import {dailyRuleBoard,type DailyRuleBoard} from "./daily-rule-board.ts";
import { weeklyAdjustments, renderWeeklyAdjustments, type WeeklyAdjustments } from "./private-weekly-adjustments.ts";
import { shortReview, renderShortReview, type ShortReview } from "./private-short-review.ts";
import {privateCrossReview,renderClosingCross,type CrossReview} from "./private-closing-cross.ts";
import { privatePrelaunchStatus, privateDeltaStatus } from "./private-prelaunch-status.ts";
import { filingLabels } from "./revenue-filing.ts";
import { revenueReleaseStatus } from "./revenue-release-source.ts";
import { privateConfluenceStatus, renderConfluence, confluenceStyles, type PrivateConfluence } from "./private-confluence-status.ts";
import { privateJapanStatus } from "./private-japan-status.ts";
import { privateFilings, renderFilingEvents, filingEventStyles, type PrivateFilings } from "./private-filing-events.ts";
import { privateFilingStatus } from "./private-filing-status.ts";
import { privateInternationalStatus } from "./private-international-status.ts";
import { privateFedReview,renderFedReview,type FedReview,privateRateReview,renderRateReview,riskStyles,type RateReview } from "./private-treasury-risk.ts";
import { privateIex,renderIex,type IexReport } from "./private-iex.ts";
import { privateExits,renderExitCheck,type PrivateExits } from "./private-exit-review.ts";
import { privateArchivePriceStatus } from "./private-archive-price-status.ts";
import { withTltReport } from "./tlt-issuer-replay.ts";
import { growthCheck, renderGrowthCheck, type GrowthCheck } from "./private-earnings-growth.ts";
import { profitCheck, renderProfitCheck, type ProfitCheck } from "./private-profit-study.ts";
import { billReview, renderBillReview, type BillReview } from "./private-bill-study.ts";
import { txoCheck, renderTxo, type TxoCheck } from "./private-txo-turnover.ts";
import { attentionCheck,renderAttentionCheck,type AttentionCheck } from "./private-page-attention.ts";
import { holderCheck, renderHolderCheck, type HolderCheck } from "./private-holder-review.ts";
import { renderSettlement, settlementReview, type SettlementReview } from "./private-settlement.ts";
import { compareBankCloses } from "./sec-contract-closes.ts";
import { type checkTradingCommodity, OfflinePriceReplayTimeout } from "./trading-commodity.ts";
import { preparePriceTables, type DatedDelivery } from "./trading-commodity-delivery.ts";
import { privatePriceStatus } from "./private-price-status.ts";
import { privateOptionIntake } from "./family-monitor.ts";
import { FAMILIES } from "./registry.ts";
import { auditDirectionalPanel } from "./directional-panel-evaluation.ts";
import { archivedOptionUpdates, type OptionRevisionCheck } from "./option-revisions.ts";
import { previewStudyInputs, readStudyArchive, type InputPreview } from "./study-input-preview.ts";
import { socialStatus } from "./private-social-status.ts";
import { privateCollectionStatus, type CollectionPin, type PendingCollection } from "./private-collection-status.ts";
import { newYorkDate } from "./time.ts";
import { studyReadiness } from "./study-readiness.ts";
import { privateTurnoverStatus, renderTurnover, type TurnoverBoard } from "./turnover-board.ts";
import { targetRevisionBoard, renderRevisions, type RevisionReport } from "./target-revision-board.ts";
import { morningHourBoard, renderMorningHour, type MorningReport } from "./morning-hour-board.ts";
import { readStudyIntakeReceipts, type StudyIntakeSummary } from "./study-intake-receipt.ts";

type Intake = Awaited<ReturnType<typeof privateOptionIntake>>;
type Progress = Awaited<ReturnType<typeof studyReadiness>>;
type Replay = Awaited<ReturnType<typeof auditDirectionalPanel>>;
const text = (v: unknown) => String(v ?? "—").replaceAll("&","&amp;").replaceAll("<","&lt;")
  .replaceAll(">","&gt;").replaceAll('"',"&quot;");
const label = (family: string) => FAMILIES.find(f => f.id === family)?.label ?? family;
const ratio = (n: number | null, d: number) => d && n !== null ? n + " / " + d : "—";

const gates={
  registered:"Morning check due",unregistered:"Awaiting registration",unverified:"Verify evidence",
  retired:"Retired",approved:"Approved · waiting for a release",voting:"Voting",calendar:"Release timing",missing:"Missing reading",review:"Review inputs",
  predates:"Earlier observation",needs_witness:"Confirm before open",missed:"Opening missed",
  witnessed:"Enrolled",settling:"Settlement pending",admitted:"Outcome admitted",closed:"Test failed",ready:"Test passed",
} as const;

export function renderListedReports(report:DailyRuleBoard["listedReports"] | DailyRuleBoard["iwmReports"]){
  if(!report)return "";
  if(report.state==="review")return '<p>Check the retained SEC originals before using the filing sample.</p>';
  const {summary:r,included}=report,e=r.excluded;
  const iwm="holdingsDate" in r;
  const status=included?"Matched to this issue":r.verified>=3?"Prepared for review":"Fewer than three qualifying companies";
  const reasons=[
    [e.issuer,"issuer type"],[e.listing,"listing"],[e.timing,"filing time"],
    [e.period,"reporting period or facts"],[e.repeat,"repeated filing"],
    ["identity" in e?e.identity:0,"share class"],["comparison" in e?e.comparison:0,"incomparable income figures"],
  ] as const;
  const excluded=reasons.filter(([n])=>n>0).map(([n,why])=>n+" for "+why);
  return `<section id="${iwm?"iwm-filing-check":"filing-check"}"><h3>${iwm?"IWM holdings":"Listed company earnings"} · ${text(r.prior)}</h3>
    <p>${text(status)}. For the ${text(r.target)} opening, ${r.screened} of ${r.candidates} candidates were checked.
    ${r.verified} companies qualified across ${r.quarterly} quarterly and ${r.annual} annual reports.</p>
    ${excluded.length?`<p>Excluded ${text(new Intl.ListFormat("en-US").format(excluded))}.</p>`:""}
    ${iwm?`<p>Matched against ${r.identifiedHoldings} long equity holdings reported for ${text(r.holdingsDate)}. The comparison uses filing dates. An earnings announcement can arrive earlier.</p>`:
    "<p>The test compares corporate profits with the same period a year earlier. The TLT test measures how bonds respond to company earnings. TLT’s own income is reported separately.</p>"}
    </section>`;
}

const proofNames:Record<OpeningDelivery["proof"],string>={
  missing:"No public receipt",earlier:"Earlier check only",confirmed:"Morning confirmed",invalid:"Review the public receipt"
};
const shortClock=(value:string)=>new Intl.DateTimeFormat("en-US",{
  timeZone:"America/New_York",hour:"numeric",minute:"2-digit"
}).format(new Date(value));

export function renderOpeningBalance(view?:BalanceView) {
  if (!view || view.status === "ineligible") return "";
  const title = '<h2 id="opening-balance">Before the bell</h2>';
  if (view.status !== "recorded") return title + (view.status === "review" ?
    "<p>Recheck the morning record before comparing it with the close.</p>" :
    "<p>No combined reading was saved for this edition. It cannot be added after the open.</p>");
  const labels = {up:"Up",nonpositive:"Flat or down",missing:"Incomplete",tie:"Tied"};
  const outcome = (t:typeof view.funds[number]["full"]) => `<strong>${labels[t.result]}</strong><br><small>${t.positive} positive · ${t.negative} negative · ${t.neutral} neutral</small>`;
  return title+`<p>${text(view.session)} · Saved at ${text(shortClock(view.recordedAt))} ET after the public check at ${text(shortClock(view.observedAt))} ET.
    This private comparison gives each family one sign. The second test requires all fourteen dated readings.
    Social expires separately. A tie gives no prediction.</p>
    <div class="opening-record"><table class="matrix"><thead><tr><th scope="col">ETF</th><th scope="col">Issued families</th>
      <th scope="col">All 14 readings</th><th scope="col">Published call</th></tr></thead>
    <tbody>${view.funds.map(row => `<tr><th scope="row">${text(row.fund)}</th><td><span class="ticker">Issued families</span>${outcome(row.issued)}</td>
      <td><span class="ticker">All 14</span>${outcome(row.full)}<br><small>${row.full.used}/14 present</small></td>
      <td><span class="ticker">Published call</span>${row.call === "withheld" ? "Withheld" : row.call === "up" ? "Up" : "Down"}</td></tr>`).join("")}</tbody></table></div>`;
}

export function renderTrialPrices(impact:TrackedRules["priceImpact"]) {
  if(!impact)return "";
  const title='<h2 id="trial-prices">Which prices matter to the signal tests?</h2>';
  if(impact==="review")return title+"<p>Check the issue, daily witnesses and price queue before ranking dates.</p>";
  if(!impact.records.length)return title+"<p>No closed daily tests with a verified opening are waiting on a price.</p>";
  const count=(n:number,unit:string,plural=unit+"s")=>n+" "+(n===1?unit:plural);
  const size=(r:typeof impact.records[number])=>r.market.length+r.direct.length;
  const most=size(impact.records[0]);
  return `${title}<div class="trial-prices">
    <p><strong>${count(impact.records.length,"ETF session")}</strong> · ${count(impact.comparisons,"comparison")}
    across ${count(impact.families,"family","families")} · ${count(impact.editions,"daily forecast")} in the archive</p>
    <p>Each fund needs one verified outcome for the final issue before its opening. Earlier editions for that date add no test observations.
    A verified price still has to pass the study’s eligibility checks.</p>
    <div class="trial-ranks">${impact.records.map(r=>{
      const evidence=(name:string,families:string[])=>families.length?`<p><strong>${name} · ${families.length}</strong><br>${families.map(f=>text(label(f))).join(" · ")}</p>`:"";
      return `<details><summary><span>${text(r.fund)}</span><time datetime="${text(r.session)}">${text(r.session)}</time>
        <i aria-hidden="true"><i style="width:${(100*size(r)/most).toFixed(2)}%"></i></i><b>${count(size(r),"test")}</b></summary>
        ${evidence("Across the market",r.market)}${evidence("This ETF",r.direct)}
        <small>${count(r.editions,"archived daily forecast")} · one fund and date</small></details>`;
    }).join("")}</div>
    <p>${impact.market} market-wide · ${impact.comparisons-impact.market} ETF-specific. Ordered by tests awaiting a price.
    Source choices and collection order stay fixed.</p>
  </div>`;
}

export function renderOpeningHistory(records?: OpeningHistory) {
  if (!records || !records.length) return "";
  const title = '<h2 id="opening-history">Recent openings</h2>';
  if (records === "review") return title + "<p>Check the registration records and the last completed evaluation.</p>";
  const ledger = records.map(row => {
    const date = text(row.session);
    if (row.proof === "review") return `<tr><th scope="row">${date}</th><td colspan="5">Verify the opening records.</td></tr>`;
    const proof = row.proof === "no_issue" ? "No pre-open issue" : proofNames[row.proof];
    const audit = row.privateCheck;
    const checkedAt = !audit ? "" : audit === "review" ? "<br>Recheck private evidence" :
      `<br>Private check · ${text(newYorkDate(audit.checkedAt) === row.session ? "" : newYorkDate(audit.checkedAt) + " ")}${text(shortClock(audit.checkedAt))} ET`;
    const sample = row.sampleCheck;
    const sampleSummary = !sample ? "" : sample === "review" ? "<br>Recheck MarketParquet" :
      `<br>MarketParquet · ${sample.matched.length} of ${row.funds.length}<br>${sample.eligible.length} eligible`;
    const cells = row.funds.map(f => {
      const title = !row.edition ? "No issue" : row.phase === "trading" ? "In session" :
        f.settled ? "Price verified" : "Price pending";
      const verification = !audit || audit === "review" ? "" :
        !audit.verified.includes(f.fund) ? "Private pending" :
          audit.eligible.includes(f.fund) ? "Private verified" : "Private verified · excluded";
      const replay = !sample || sample === "review" ? "" :
        "<span>" + (sample.matched.includes(f.fund) ? "Sample matched" : "Sample differed") +
        (sample.eligible.includes(f.fund) ? "" : " · excluded") + "</span>" +
        (sample.exDates.includes(f.fund) ?
          "<span>" + (sample.adjusted.includes(f.fund) ? "Ex-date verified" : "Ex-date pending") + "</span>" : "");
      const count = f.enrolled ? `${f.admitted} of ${f.enrolled} admitted` : "No entries";
      const detail = !f.enrolled ? "" : `<details><summary>${text(count)}</summary>
        ${row.entries.filter(e => e.fund === f.fund).map(e => {
          const action = e.status === "admitted" ? "Admitted" : e.status === "settling" ? "In review" :
            row.phase === "trading" ? "Awaiting close" : !f.settled ? "Awaiting price" : "Check eligibility";
          return `<p>${text(label(e.family))} · ${e.scope === "MARKET" ? "Market" : text(e.fund)}<br>${action}</p>`;
        }).join("")}</details>`;
      const tone = !row.edition ? "absent" : f.settled ? "vote" : row.phase === "closed" ? "input" : "comparison";
      return `<td class="${tone}"><span class="ticker" aria-hidden="true">${text(f.fund)}</span>
        <strong>${title}</strong>${verification ? `<span>${verification}</span>` : ""}${replay}${detail || "<span>" + text(count) + "</span>"}</td>`;
    }).join("");
    return `<tr data-opening="${date}"><th scope="row">${date}<br><small>${text(proof)}
      ${row.observedAt ? " · " + text(shortClock(row.observedAt)) + " ET" : ""}${checkedAt}${sampleSummary}</small></th>${cells}</tr>`;
  }).join("");
  return title + `<p>The last issue before each opening stays here when a new issue arrives. Open a count to see which tests used the outcome.
    A verified price can settle several comparisons for one ETF. Each test keeps its own eligibility rules.</p>
    ${records.some(r => "privateCheck" in r) ? "<p>Private checks match the open and close against an independent source and check issuer distributions. They cannot settle a published forecast or admit a test. Excluded means the issue’s inputs did not qualify.</p>" : ""}
    ${records.some(r => "sampleCheck" in r) ? "<p>The private MarketParquet sample must agree with Kibot on direction and fall within 0.03% at the open and 0.15% at the close. An ex-date also requires the prior close to agree within half the dividend. Sample results stay outside the published score.</p>" : ""}
    <table class="matrix openings" aria-label="Price and admission records by opening">
      <thead><tr><th scope="col">New York</th>${allFunds.map(f => `<th scope="col">${f}</th>`).join("")}</tr></thead>
      <tbody>${ledger}</tbody></table>`;
}

const sourceLabel=(id:string)=>{
  const fund=/^(mh-session-regular|mh-session-premarket|etf-news-tone|etf-option-profile|etfiq-flow|etf-analyst-range)-(spy|qqq|iwm|dia|tlt)$/i.exec(id);
  if(fund)return fund[2].toUpperCase();
  if(id==="tlt-nasdaq-closing-auctions")return "TLT listing close";
  if(id==="bundesbank-long-government-yields")return "20- and 30-year yields";
  if(id.startsWith("fx-"))return id.slice(3);
  if(id.startsWith("cftc-"))return "Futures positions";
  return ({
    "twse-taiex-return":"Taiwan total return","issuer-price-target-breadth":"Company price targets",
    "pmp-fed-decision":"Rate probabilities","fomc-calendar":"Fed calendar",
    "treasury-daily-savings-issues":"Savings purchases","fred-RRPONTSYD":"Overnight operations",
    "nyfed-overnight-use-per-counterparty":"Use per counterparty","sec-iwm-statutory-income":"IWM earnings",
    "sec-listed-income-breadth":"Listed company earnings","taifex-us-index-institutional-flow":"Taiwan futures",
    "tpex-us-treasury-dealer-flow":"Treasury dealer activity",
  } as Record<string,string>)[id]??"Required source";
};

export function renderSourceBreakdown(gaps:SourceBreakdown,draft:boolean) {
  if(!gaps.excluded)return "";
  const heading=draft?"outside the draft’s date and source checks":"outside this issue’s enrollment";
  const rows=gaps.lines.map(g=>{
    const scopes=[g.funds.join(", "),g.market?"Market × "+g.market:""].filter(Boolean).join(" · ");
    const inputs=g.inputs.length?"Required · "+[...new Set(g.inputs.map(sourceLabel))].join(", "):"";
    return `<li data-comparisons="${g.count}">
      <b>${g.count}</b>
      <div><a href="#qualification-${text(g.family)}">${text(label(g.family))}</a> · ${text(g.provider)}
        <small>${text(scopes)}</small></div>
      <div>${text(gapSteps[g.reason])}${inputs?`<small>${text(inputs)}</small>`:""}</div>
    </li>`;
  }).join("");
  return `<details class="source-gaps" id="${draft?"draft":"opening"}-sources">
    <summary>${gaps.excluded} of ${gaps.comparisons} comparisons ${heading}
      <small>${gaps.readings} missing readings affect ${gaps.missing} comparisons</small></summary>
    <p>Each comparison appears once. A market reading needs all four equity funds. An absent reading can affect both the fund and the market.</p>
    <ul>${rows}</ul></details>`;
}

export function renderOpeningDelivery(board?:DailyRuleBoard){
  const d=board?.delivery;
  if(!board || !d)return "";
  const attention=d.needsAttention?"Review needed":d.timing==="closed"?"After close":
    d.timing==="trading"?"In session":d.timing==="morning"?"Before open":"Upcoming";
  const schedule=d.timing==="trading" || d.timing==="closed"?"The last edition before the open is final.":
    "Verify the final public edition on "+d.target+" before "+shortClock(d.openAt)+" ET.";
  const lines=Object.entries(deliverySteps).map(([step,note])=>{
    const entries=d.rows.filter(r=>r.step===step);
    if(!entries.length)return "";
    const families=FAMILIES.flatMap(({id,label})=>{
      const rows=entries.filter(r=>r.family===id);
      if(!rows.length)return [];
      const covered=(market:boolean)=>rows.filter(r=>(r.scope==="MARKET")===market).map(r=>text(r.instrument)).join(", ");
      const market=covered(true),funds=covered(false);
      const scope=[market&&"Market vs "+market,funds&&"Funds "+funds].filter(Boolean).join(" · ");
      const names=step==="registration"?" · "+[...new Set(rows.map(r=>text(r.rule)))].join(", "):"";
      return [`<li><a href="#qualification-${text(id)}">${text(label)}</a> · ${scope}${names}</li>`];
    });
    return `<div class="opening-next"><strong>${entries.length} · ${text(note)}</strong><ul>${families.join("")}</ul></div>`;
  }).join("");
  const evidence=d.observedAt?newYorkDate(d.observedAt)+" at "+shortClock(d.observedAt)+" ET":"";
  return `<section id="delivery" aria-labelledby="delivery-title">
    <h2 id="delivery-title">${text(d.target)} opening checks</h2>
    <p><strong>${text(attention)}</strong> · ${text(proofNames[d.proof])}${evidence?" · "+text(evidence):""}<br>
      ${text(schedule)} Session ends at ${text(shortClock(d.closeAt))} ET.</p>
    <div class="scope-grid">${[[board.registered,"Registered"],[board.verified,"Source matches"],[board.eligible,"New enough"],
      [board.enrolled,"Enrolled"],[d.accepted,"Admitted"],[d.review,"Review"]]
      .map(([n,title])=>`<div><strong>${n}</strong>${title}</div>`).join("")}</div>
    ${renderSourceBreakdown(board.breakdown,false)}
    ${lines || "<p>No new comparisons in this issue. Check the next source dates under daily voting rules.</p>"}
    <small>Each market reading has four separate ETF comparisons. Only admission after settlement adds evidence to a test.</small>
  </section>`;
}

export function renderRuleProgress(board?:DailyRuleBoard) {
  if(!board)return "";
  const groups=FAMILIES.map(f=>({family:f,rows:board.groups.filter(g=>g.family===f.id)})).filter(g=>g.rows.length);
  const perFamily=groups.map(({family,rows})=>{
    const checks=rows.flatMap(r=>r.checks);
    const registered=checks.filter(c=>c.registeredAt).length;
    const verified=checks.filter(c=>c.native===true).length;
    return `<details id="qualification-${text(family.id)}"><summary>${text(family.label)}
      <small>${registered} of ${checks.length} registered · ${verified} source matches</small></summary>
      ${rows.map(g=>`<section><h3>${text(g.scope)} · ${text(g.provider)}</h3>
      <p>${text(g.method)}${g.sourceDate?" Source date "+text(g.sourceDate)+".":""}</p>
      ${g.checks.map(c=>`<div class="study"><b>${text(c.instrument)}</b><div>
        <strong>${text(gates[c.gate])}</strong><br>${c.registeredAt?"Registered "+text(newYorkDate(c.registeredAt)):"No verified registration"}
        ${c.native===null?"":c.native?"<br>Original matched":"<br>Original unverified"}</div>
        <div>Training <b>${ratio(c.train,300)}</b><br>Validation ${ratio(c.validation,100)} · Test ${ratio(c.test,100)}<br>
        ${text(c.enrolled)} enrolled · ${text(c.confirmed)} confirmed</div>
        <div>${text(c.detail)}${c.blockers.length?"<br>"+c.blockers.map(text).join(" "):""}</div></div>`).join("")}</section>`).join("")}
      </details>`;
  }).join("");
  return `<section id="qualification"><h2>Daily voting rules</h2>
    <p>${board.registered} of ${board.comparisons} comparisons registered. ${board.ready} rules ready for review.
    The market rule in each family needs four separate ETF tests to pass. A fund rule applies only to its own ETF.</p>
    <div class="scope-grid">${[[board.verified,"Originals matched"],[board.predates,"Before registration"],
      [board.eligible,"Eligible by date"],[board.enrolled,"Enrolled this issue"],[board.review,"Verify evidence"],[board.ready,"Ready for review"]]
      .map(([n,name])=>`<div><strong>${n}</strong>${name}</div>`).join("")}</div>
    <p>Target opening · ${text(board.target??"Calendar pending")}. A source can match and still predate registration.
      The same input may support several separate tests. Only settled and eligible outcomes advance the counts.</p>
    ${renderListedReports(board.listedReports)}${renderListedReports(board.iwmReports)}${perFamily}</section>`;
}

type Prelaunch=Awaited<ReturnType<typeof privatePrelaunchStatus>>;
export function renderPrelaunch(rows?:Prelaunch) {
  if(!rows?.length || rows.every(r=>r.status==="missing")) return "";
  return `<h2 id="prelaunch-results">IWM and SPY historical tests</h2>
    <p>We tested whether a second input improved forecasts on earlier dates set aside for testing.
    A lower Brier score means a smaller probability error. Each input needed to beat the control,
    the training rate and a 50% forecast by more than 0.01.</p>
    <div class="checks historical">${rows.map(r=>`<section>
    <small>${text(r.fund)} · ${text(r.label)}</small>
    ${r.status!=="verified"?`<h3>${r.status==="missing"?"No receipt":"Recheck the original"}</h3>`:
    `<h3>${r.researchPass?"Passed the historical test":"Failed the historical test"}</h3>
      <p>Control ${r.control.toFixed(6)} · With input ${r.candidate.toFixed(6)}</p>
      ${"trainingBase" in r ? `<p>Training rate ${r.trainingBase.toFixed(6)} · Even odds ${r.coin.toFixed(6)}</p>` : ""}
      <p>${r.samples.toLocaleString("en-US")} sessions · ${r.train} training · ${r.validation} validation · ${r.test} test</p>`}</section>`).join("")}</div>
    <p>For IWM, we tested whether euro rates added to US overnight lending, hires added to vacancies, and money funds added to deposits. For SPY, we tested SKEW alongside VIX. These tests use dates before the first public edition and do not count toward live qualification.</p>`;
}

type Delta=Awaited<ReturnType<typeof privateDeltaStatus>>;
export function renderDeltaTest(rows:Delta) {
  if(!rows)return "";
  const title='<h2 id="option-delta">Did option delta improve the forecast?</h2>';
  if(rows==="review")return title+"<p>Recheck the original five-fund comparison. Scores are withheld.</p>";
  const passed=rows.filter(r=>r.passed).length;
  return title+`<p><strong>${passed} of ${rows.length} passed.</strong> We tested whether the sensitivity of options to the ETF’s price
    added information beyond the share of open contracts that were calls. Lower Brier scores mean smaller forecast errors.
    Each model needed to improve on three benchmarks by more than 0.01.</p>
    <table class="delta" aria-label="Option delta and forecast error by fund"><thead>
    <tr><th scope="col">ETF</th><th scope="col">Test days</th><th scope="col">Calls only</th><th scope="col">With delta</th></tr></thead>
    <tbody>${rows.map(r=>`<tr><th scope="row">${text(r.fund)}</th><td>${r.test}</td>
      <td>${r.control.toFixed(6)}</td><td>${r.combined.toFixed(6)}</td></tr>`).join("")}</tbody></table>
    <details><summary>Training, validation and the other benchmarks</summary>
    <p>Both archived histories matched on 224 dates per ETF. We ranked each reading against its previous 20 sessions,
    then tested the session five trading days later. A missing January 30 observation shortened SPY’s sample.
    Each test used the same dates for both models, the training frequency and even odds.
    These prelaunch dates overlap earlier studies. They cannot advance a live vote.</p>
    <ul>${rows.map(r=>`<li>${text(r.fund)} · ${r.train} training and ${r.validation} validation days.
      Training frequency error ${r.trainingBase.toFixed(6)} · Even odds ${r.coin.toFixed(6)}</li>`).join("")}</ul></details>`;
}

type Japan=Awaited<ReturnType<typeof privateJapanStatus>>;
export function renderJapanTest(row:Japan) {
  if(!row)return "";
  const title='<h2 id="japan-test">Did Japanese yields improve the TLT forecast?</h2>';
  if(row==="review")return title+"<p>Recheck the original bond comparison before using the result.</p>";
  return title+`<p><strong>${row.researchPass?"Passed the research test.":"Did not pass the research test."}</strong>
    We compared the previous TLT session alone with the same information plus the change in Japan’s 20- and 30-year yields.
    We used the scheduled publication time and a later copy of the yield history. Earlier revisions may be missing.</p>
    <table class="research" aria-label="TLT forecast errors"><thead>
    <tr><th scope="col">ETF</th><th scope="col">Control</th><th scope="col">With yields</th><th scope="col">Gain</th></tr></thead>
    <tbody><tr><th scope="row">TLT</th><td>${row.control.toFixed(6)}</td><td>${row.international.toFixed(6)}</td>
    <td>${row.improvement.toFixed(6)}</td></tr></tbody></table>
    <p>${row.samples.toLocaleString("en-US")} sessions through November 2, 2026 included ${row.train} for training, ${row.validation}
    for validation and ${row.test} for testing. A gain above 0.01 in Brier score against every baseline is required.
    We used only dates before launch. A negative gain indicates a worse forecast.</p>`;
}

type Filings=Awaited<ReturnType<typeof privateFilingStatus>>;
export function renderFilingTest(rows:Filings) {
  if (!rows) return "";
  const title='<h2 id="filing-test">Did more company filings help?</h2>';
  if (rows==="review") return title+"<p>The filing comparison needs verification. Scores are withheld.</p>";
  const passed=rows.filter(r=>r.researchPass).length;
  return title+`<p><strong>${passed} of 4 cleared the research threshold.</strong> We tested whether a change in the number of
    companies filing an 8-K helped predict the next trading session. We excluded companies that filed a quarterly
    or annual report on the same day. The control uses only the usual reporting calendar.</p>
    <table class="research" aria-label="Effect of current reports on forecast errors"><thead>
    <tr><th scope="col">ETF</th><th scope="col">Control</th><th scope="col">With 8-Ks</th><th scope="col">Gain</th></tr></thead>
    <tbody>${rows.map(r=>`<tr><th scope="row">${text(r.fund)}</th><td>${r.control.toFixed(6)}</td><td>${r.currentReports.toFixed(6)}</td>
      <td>${r.improvement>0?"+":""}${r.improvement.toFixed(6)}</td></tr>`).join("")}</tbody></table>
    <p>Each fund had 405 training, 135 validation and 136 test sessions. The four funds shared those test dates from June 5 to December 31, 2025.
    A negative gain means the extra input increased forecast error. The required Brier improvement is more than 0.01 against each baseline.
    These dates also appear in earlier studies. No result changes a live vote.</p>`;
}

type International = Awaited<ReturnType<typeof privateInternationalStatus>>;
export function renderInternationalTest(rows: International) {
  if (!rows) return "";
  const title = '<h2 id="international-test">Did international funds help?</h2>';
  if (rows === "review") return title + "<p>The original comparison needs verification. Scores are withheld.</p>";
  const passed = rows.filter(row => row.researchPass).length;
  return title + `<p><strong>${passed} of 5 cleared the research threshold.</strong> We added the prior U.S. session’s broad ex-US return and
    regional breadth to each ETF’s own previous move. Lower Brier scores mean smaller probability errors. A positive gain means the extra inputs helped.</p>
    <table class="research" aria-label="Impact of international equity inputs on forecast errors"><thead>
    <tr><th scope="col">ETF</th><th scope="col">Control</th><th scope="col">With funds</th><th scope="col">Gain</th></tr></thead>
    <tbody>${rows.map(r => `<tr><th scope="row">${text(r.fund)}</th><td>${r.control.toFixed(6)}</td><td>${r.international.toFixed(6)}</td>
      <td>${r.improvement > 0 ? "+" : ""}${r.improvement.toFixed(6)}</td></tr>`).join("")}</tbody></table>
    <p>Per ETF we used 716 training, 239 validation and 239 test sessions. The test ran from November 13, 2025 through November 2, 2026.
    A pass requires over 0.01 less error than each of the control, a fixed 50% forecast and the training frequency.
    This historical comparison leaves all live forecasts and reserved outcomes unchanged.</p>`;
}

type ArchivePrices=Awaited<ReturnType<typeof privateArchivePriceStatus>>|"review";
export function renderDistributions(review: IssuerCheck) {
  if (!review) return "";
  const title = "<h3>Dividend checks for the fourth quarter of 2026</h3>";
  if (review === "review") return title + "<p>Verify all five post-close issuer files, ex-dates and cash totals against the distribution calendars.</p>";
  const { histories, verified, events } = review;
  const links = Object.entries(issuerSchedules).map(([name, url]) =>
    `<a href="${text(url)}" target="_blank" rel="noopener noreferrer">${text(name)}</a>`).join(" · ");
  const day = (s: string) => text(new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric",
    ...(s.startsWith("2027") ? { year: "numeric" as const } : {}) }).format(new Date(s + "T00:00:00Z")));
  return `<section id="ex-dates">${title}
    <p>All ${histories} issuer files through ${text(review.through)} · ${verified} distributions checked in 2026.
    A forecast earns a distribution only when it starts before the ex-date and covers that session.
    The pay date does not earn a second payment.</p>
    <table class="delta" aria-label="Issuer ex-dates and unresolved forecasts crossing each date">
    <thead><tr><th scope="col">Fund</th><th scope="col">Ex-date</th>
    <th scope="col">Pay date</th><th scope="col">Overdue</th><th scope="col">Open</th></tr></thead>
    <tbody>${events.map(e => `<tr><th scope="row">${text(e.fund)}<small>${e.posted ? "Reported" : e.optional ? "Possible" : "Planned"}</small></th>
      <td>${day(e.ex)}</td><td>${day(e.pay)}</td><td>${e.overdue}</td><td>${e.open}</td></tr>`).join("")}</tbody></table>
    <p>One forecast can cross several dates. Planned or possible dates only flag upcoming checks.
    Settlement requires an issuer amount, independent action evidence and complete prices.</p>
    <p>${links}</p></section>`;
}

type PriceQueue = (PrivatePriceQueue & { controls?: ReferenceReadiness; windows?: PriceWindowReview }) | "review" | null;

export function renderPriceQueue(queue: PriceQueue) {
  if (!queue) return "";
  const title = "<h2>Which price checks can clear the backlog?</h2>";
  if (queue === "review") return '<section id="price-queue">' + title +
    "<p>Recheck the edition, evaluation and registered price sources before using the queue.</p></section>";
  const { targets, settled, due, future, calendar, counts, jobs, summary } = queue;
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" });
  const asOf = (iso: string) => text(fmt.format(new Date(iso)));
  const choice = queue.dailyChoice;
  const selected = choice.selected ? "Kibot selected" : "Default price sources";
  const timing = choice.nextOpening ? "Next ordinary session · " + text(choice.nextOpening) : "Check the exchange calendar";
  const reasons = [
    ["archive", "Daily archive", "Compare licensed MarketParquet prices against independent full-session trades."],
    ["short", "Early close", "Verify executed opening and closing auctions, final corrections and the share basis for every affected fund."],
    ["longer", "Weekly or monthly", "Reconcile the whole holding period, including splits and issuer distributions."],
    ["prior", "No prior selection", "Use an eligible original source. A later daily registration cannot cover these dates."],
    ["subscriber", "Subscriber", "Use the Kibot account selected before these trades opened and verify each independent control."],
  ] as const;
  const controls = queue.controls;
  const detail = { verified: "Verified", missing: "No receipt", catalogue: "Not posted",
    calendar: "Review issuer calendar", issuer: "Check issuers", review: "Review", deferred: "Queued" } as const;
  const ready = controls ? `<p><strong>Independent checks · ${controls.verified} of ${jobs.length}</strong> · ${controls.coveredTargets} of ${counts.archive}
    overdue forecasts have a verified reference. Each still needs a separate licensed price match.</p>` : "";
  const comparisons = jobs.length ? `${ready}<table class="delta" aria-label="Daily comparisons in newest first order">
    <thead><tr><th scope="col">Fund</th><th scope="col">Session</th><th scope="col">Editions</th>${controls ? '<th scope="col">Reference</th>' : ""}</tr></thead>
    <tbody>${jobs.map(job => {
      const check = controls?.jobs.find(j => j.day === job.day && j.symbol === job.symbol);
      return `<tr><th scope="row">${text(job.symbol)}</th><td>${text(job.day)}</td><td>${job.editions}</td>${controls ? `<td>${check ? detail[check.state] : "Review"}</td>` : ""}</tr>`;
    }).join("")}</tbody></table>
    <p>The collector checks up to two dates per fund per pass, starting with the latest. Each comparison requires archive access,
    matching controls and an approved record before it can settle any forecasts.</p>` : "";
  return `<section id="price-queue">${title}<p>Checked ${asOf(queue.asOf)} ET · Evaluated ${asOf(queue.evaluatedAt)} ET</p>
    <p><strong>${settled} settled</strong> · <b>${due + queue.atBell} overdue</b> · ${future - queue.atBell} awaiting their close${calendar ? " · " + calendar + " awaiting calendar review" : ""} · ${targets} total</p>
    ${queue.atBell ? `<p>${queue.atBell} reached the bell. Independent price checks start after the close.</p>` : ""}
    ${renderPricePlan(queue.windows ?? null, text)}
    ${due ? `<p>Each overdue forecast appears once. An early close takes priority over a longer holding period.</p>
    <div class="checks">${reasons.filter(([key]) => counts[key]).map(([key, label, action]) =>
      `<section><small>${label}</small><h3>${counts[key]} ${counts[key] === 1 ? "forecast" : "forecasts"}</h3>
      <b>${summary.filter(r => r[key]).map(r => text(r.symbol) + " " + r[key]).join(" · ")}</b><p>${action}</p></section>`).join("")}</div>` : ""}
    <details id="ordinary-prices"><summary>${selected} · ${timing}</summary>
    <p>${choice.decisionAt ? "Last selection on "+asOf(choice.decisionAt)+" ET. " : ""}
    This checks the saved choice only. It makes no provider requests.</p>
    <p>${choice.selected ? "The weekday reader checks the paid package, both price bases, a second provider and the issuer after the close. To restore the default for future opens, run <code>npm run consensus:kibot-eod -- --resume-default</code>. Subscription billing is separate." :
    'For an existing <a href="https://www.kibot.com/subscribe.html#eod" rel="noreferrer">Kibot EOD subscription</a>, open Terminal in web and run <code>npm run consensus:connect-kibot</code>. The Mac checks access to all five ETFs and saves the login in Keychain. This action cannot buy a plan.'}</p>
    <p>A change covers future full trading days only. Earlier outcomes, early closes, weekly and monthly comparisons keep their original rules.</p></details>
    ${jobs.length ? `<h3>${jobs.length} daily ${jobs.length === 1 ? "comparison" : "comparisons"} for ${counts.archive} overdue ${counts.archive === 1 ? "forecast" : "forecasts"}</h3>` : ""}
    ${comparisons}</section>`;
}

function renderArchivePrices(report:ArchivePrices) {
  if (!report) return "";
  const heading='<h2 id="archive-checks">What is holding up the outcomes?</h2>';
  if (report==="review") return heading+"<p>Verify the historical comparison and its independent check before using these counts.</p>";
  const {totals:t,cells}=report;
  return heading+`<p>First ${report.editions} editions · Prices through ${text(report.through)}.
    ${t.settled} of ${t.elapsed} elapsed forecasts had approved results at this check.
    The other ${t.open} forecasts had yet to reach their close.</p>
    <p>Market History and the Kibot evaluation files agreed on direction for ${t.agree} of ${t.elapsed} elapsed forecasts.
    ${t.within} also passed the price, share and dividend checks. Repeated editions cover ${t.distinct} distinct fund, horizon and entry combinations. ${t.distinctWithin} of those passed.</p>
    <table aria-label="Price evidence in the archived forecast windows">
    <thead><tr><th scope="col">ETF</th><th scope="col">Horizon</th><th scope="col">Approved / elapsed</th>
    <th scope="col">Checked / pending</th><th scope="col">Short day pending</th></tr></thead>
    <tbody>${cells.map(r=>`<tr><th scope="row">${text(r.fund)}</th><td>${text(r.horizon)}</td>
    <td>${ratio(r.approved,r.elapsed)}</td><td>${ratio(r.unresolvedWithin,r.unresolved)}</td><td>${r.auction}</td></tr>`).join("")}</tbody></table>
    <p>Of the ${t.elapsed-t.settled} pending forecasts, ${t.unresolvedWithin} passed this comparison.
    ${t.unresolvedAuction} span the early close on November 27. These groups overlap.
    A full approval needs authorized independent prices and listing checks, including executed auctions for the short session.
    This private comparison creates no outcomes or training data.</p>`;
}

type ContractRows = Awaited<ReturnType<typeof compareBankCloses>> | "review";
export function renderContracts(rows: ContractRows) {
  if (!rows) return "";
  const title = '<h2 id="tlt-filings">TLT closing prices in SEC filings</h2>';
  if (rows === "review") return title + "<p>Recheck the source filings, strike dates and closing trades.</p>";
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone:"UTC", month:"short", day:"numeric" });
  return title + `<p>Five contracts covered four trading days in 2026. The November 27 contracts used a November 24 price.
    The filing dates came later.</p>
    <table aria-label="TLT settlement references"><thead><tr>
      <th scope="col">Date</th><th scope="col">Notes</th><th scope="col">Nasdaq</th><th scope="col">Regular</th>
    </tr></thead><tbody>${rows.map(r => `<tr><th scope="row">${text(fmt.format(new Date(r.session)))}</th>
      <td>${r.contracts}</td><td>${r.executionAgrees?"Exact":"Check"}</td><td>${r.regularWithin15bp?"Within":"Check"}</td></tr>`).join("")}</tbody></table>
    <p>Nasdaq uses the closing execution. The regular session allows a difference of 15 basis points.
      Banks may use fallback prices. These filings cannot confirm an opening trade or subsequent corrections.</p>`;
}

export function renderDatedDelivery(r: DatedDelivery) {
  const overlap = r.overlap==="review" ? "Check the previous table before comparing revisions." :
    !r.overlap ? "No previous table is on file." : r.overlap.changes.length ?
      `Review ${r.overlap.changes.length} changes across ${r.overlap.compared} overlapping fund dates. ${r.overlap.changes.map(c =>
        text(c.fund+" "+c.session+" "+(c.open && c.close ? "both" : c.open ? "open" : "close"))).join(", ")}.` :
      `All ${r.overlap.compared} overlapping fund dates matched the last download.`;
  const match=(same:boolean,within:boolean)=>same?"Exact":within?"In range":"Check";
  const checks = !r.native ? "<p>No private closing study was recorded for this date.</p>" :
    r.native==="review" ? "<p>Check the original closing inputs and the pre-open record.</p>" :
    `<table aria-label="Private closing comparison"><caption>${text(r.through)} · Kibot comparison</caption>
    <thead><tr><th scope="col">ETF</th><th scope="col">Open</th><th scope="col">Close</th><th scope="col">Direction</th></tr></thead>
    <tbody>${r.native.funds.map(f=>`<tr><th scope="row">${text(f.fund)}</th><td>${match(f.openEqual,f.openOK)}</td><td>${match(f.closeEqual,f.closeOK)}</td><td>${f.sameDirection?"Agrees":"Check"}</td></tr>`).join("")}</tbody></table>
    <p>In range means within 3 basis points at the open or 15 at the close. The issuer and both price bases passed the source check. A position opened on the ex-date receives no payment for that day.</p>`;
  return `<section id="price-delivery"><p>Trading-Commodity.com delivered ${r.sessions} sessions per fund from ${text(r.from)} through ${text(r.through)}. ${overlap}</p>${checks}
    <p>Market History’s full comparison remains open. These private checks leave published outcomes unchanged.</p></section>`;
}

type DownloadCheck = Awaited<ReturnType<typeof checkTradingCommodity>> | DatedDelivery | "review" | "timeout" | null;
export function renderDownloadCheck(report: DownloadCheck) {
  if (!report) return "";
  const title = '<h2 id="etf-history">Daily ETF cross-check</h2>';
  if (report==="timeout") return title+'<p>Local verification timed out. Retry the saved 15-session check before using the comparison.</p>';
  if (report==="review") return title+'<p>Waiting for a complete 15-session history and current regular prices for every ETF.</p>';
  if (!("byFund" in report)) return title+renderDatedDelivery(report);
  const {byFund, sessions} = report;
  const total = byFund.length*sessions;
  const same = byFund.reduce((n,r) => n+r.sameDirection,0);
  const exceptions = byFund.flatMap(r => r.exceptions.map(e => r.fund+" "+e.day));
  const short = byFund.filter(r=>r.shortenedCloseEqual!==null);
  const arca = byFund.flatMap(r=>r.arca?[r.arca]:[]);
  const listed = byFund.map(r=>r.arca??r);
  const closes = listed.reduce((n,r)=>n+r.listingMatches,0);
  const checked = listed.reduce((n,r)=>n+r.listingChecked,0);
  const missed = arca.flatMap(r=>r.opensMissed.map(d=>r.fund+" "+d));
  const badCloses = listed.flatMap(r=>r.listingDifferences.map(d=>r.fund+" "+d));
  return title+`<p>${text(report.from)} to ${text(report.through)} · Trading-Commodity.com and Market History agreed on ${same} of ${total} daily directions.
    Exact opening prices can differ when one source starts with the first trade across venues and another uses the listing auction.</p>
    <table aria-label="Daily ETF source agreement"><thead><tr><th scope="col">ETF</th><th scope="col">Same open</th><th scope="col">Same close</th><th scope="col">Within limits</th></tr></thead>
    <tbody>${byFund.map(r=>`<tr><th scope="row">${text(r.fund)}</th><td>${ratio(r.opensEqual,sessions)}</td><td>${ratio(r.closesEqual,sessions)}</td><td>${ratio(r.regularWithinLimits,sessions)}</td></tr>`).join("")}</tbody></table>
    <p>Limits allow 3 basis points at the open and 15 at the close, with the same direction. ${exceptions.length?"Review "+text(exceptions.join(", "))+".":""}
    ${short.length?`November 27 early close matched ${short.filter(r=>r.shortenedCloseEqual).length} of ${short.length} listing checks.`:""}
    </p>
    ${checked?`<p>Listing markets · ${closes} of ${checked} checked closes matched exactly. ${badCloses.length?"Check "+text(badCloses.join(", "))+".":""}
      ${arca.length?`${arca.length*sessions-missed.length} of ${arca.length*sessions} Arca opens fell within the limit. ${missed.length?"Review "+text(missed.join(", "))+".":""}`:""}
      Nasdaq opening executions and the vendor’s source definitions still need verification.</p>`:""}
    <p>No outcomes or votes were added.</p>`;
}

type Prices = Awaited<ReturnType<typeof privatePriceStatus>>|"review";
export function renderPriceComparison(report:Prices) {
  if (!report) return "";
  const heading = '<h2 id="price-checks">Price source comparison</h2>';
  if (report==="review") return heading+'<p>Verify the private price receipts before using this comparison.</p>';
  const {rows}=report;
  const opens=rows.reduce((n,r)=>n+r.opens,0), closes=rows.reduce((n,r)=>n+r.closes,0);
  const listing=rows.reduce((n,r)=>n+(r.listing??0),0);
  const payments=rows.flatMap(r=>r.payments.map(day=>r.fund+" "+day));
  const exceptions=rows.flatMap(r=>r.exceptions.map(day=>r.fund+" "+day));
  return heading+`<p>${text(report.from)} to ${text(report.through)} · SentiSense and Plover agreed on ${opens} of 105 opens and ${closes} of 105 closes.
    The table counts windows that also passed the Market History price limits, share checks and any applicable dividend adjustments.</p>
    <table aria-label="Historical price checks by ETF"><thead><tr><th scope="col">ETF</th><th scope="col">1 day</th><th scope="col">5 days</th><th scope="col">21 days</th></tr></thead>
    <tbody>${rows.map(r=>`<tr><th scope="row">${text(r.fund)}</th><td>${ratio(r.daily,21)}</td><td>${ratio(r.weekly,17)}</td><td>${ratio(r.monthly,1)}</td></tr>`).join("")}</tbody></table>
    ${exceptions.length?`<p>Failed session checks affect every window containing ${text(exceptions.join(", "))}.</p>`:""}
    ${payments.length?`<p>Verified issuer ex-dates include ${text(payments.join(", "))}.</p>`:""}
    <p>${listing} of 32 Nasdaq closing executions matched for QQQ and TLT. Neither November 27 opening auction price is verified here.
    These checks measure agreement between sources. They grant no forecast or training credit.</p>`;
}

export function renderWsbCoverage(report:Awaited<ReturnType<typeof socialStatus>>["wsbCoverage"]) {
  if(!report)return "";
  const fmt=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",dateStyle:"medium",timeStyle:"short"});
  return `<h3 id="wsb-coverage">WallStreetBets · Report availability</h3>
    <p>${report.matched} of 15 trading days through ${text(report.day)} have both a premarket and a post-close report.
    ${report.complete ? "The latest pair passed the timing checks." : "The latest pair is missing or failed a check."}</p>
    <p>These reports cover the whole forum. They lack the distinct author count for a fund to qualify. No sentiment or vote is inferred.</p>
    <p><a href="${wsbHistory}">MarketGrep (marketgrep.com)</a> · <a href="${wsbTerms}">Usage terms</a>.
    Checked ${text(fmt.format(new Date(report.checkedAt)))} ET. Expires ${text(fmt.format(new Date(report.expiresAt)))} ET.</p>`;
}

export function renderFundDelivery(report: Awaited<ReturnType<typeof socialStatus>>["bluesky"]) {
  if (!report) return "";
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" });
  const fields = [["delivered", "Page returned"], ["authors", "10 authors"], ["clear", "10 clear views"]] as const;
  const headings = fields.map(([, label]) => `<th scope="col">${label}</th>`).join("");
  const rows = report.rows.map(row => `<tr><th scope="row">${text(row.fund)}</th>${fields.map(([key,label]) => {
    const state = key === "delivered" ? row.delivered ? "Yes" : "Empty" : !row.delivered ? "Unavailable" : row[key] ? "Yes" : "Below minimum";
    return `<td><span aria-hidden="true" class="ticker">${label}</span>${state}</td>`;
  }).join("")}</tr>`).join("");
  return `<section id="bluesky-delivery" aria-labelledby="bluesky-delivery-title">
    <h3 id="bluesky-delivery-title">Bluesky · ${report.rows.filter(r=>r.delivered).length} of 5 ETF feeds returned posts</h3>
    <p>First page of each feed. Only original posts about that ETF from the day ending ${text(fmt.format(new Date(report.endedAt)))} ET count.
      Each author contributes one view. Empty pages leave the five-fund sample incomplete.</p>
    <table class="matrix stocktwits" aria-label="Bluesky feed checks by ETF">
      <thead><tr><th scope="col">ETF</th>${headings}</tr></thead><tbody>${rows}</tbody>
    </table>
    <p>Delivery check only. Expires ${text(fmt.format(new Date(report.expiresAt)))} ET.</p>
  </section>`;
}

export function renderFixedCoverage(report: Awaited<ReturnType<typeof socialStatus>>["fixed"]) {
  if (!report) return "";
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" });
  const fields = [["limit", "Boundary"], ["sample", "Authors"], ["tags", "Self-tags"],
    ["financial", "Texts scored"], ["paired", "Paired authors"]] as const;
  const headings = fields.map(([, label]) => `<th scope="col">${label}</th>`).join("");
  const rows = report.rows.map(row => `<tr><th scope="row">${text(row.fund)}</th>${fields.map(([key,label]) =>
    `<td><span aria-hidden="true" class="ticker">${label}</span>${text(row[key])}</td>`).join("")}</tr>`).join("");
  return `<section id="discussion-sample" aria-labelledby="discussion-sample-title">
    <h3 id="discussion-sample-title">Same message limit for each ETF</h3>
    <p>Checked ${text(fmt.format(new Date(report.cutoff)))} ET. Expires ${text(fmt.format(new Date(report.expiresAt)))} ET.
      Each feed stops at 480 messages, seven days or the end of the feed, whichever comes first.</p>
    <table class="matrix stocktwits" aria-label="Recent messages by ETF">
      <thead><tr><th scope="col">ETF</th>${headings}</tr></thead><tbody>${rows}</tbody></table>
    <p>Each column needs ten distinct contributors. Busy feeds may cover just a few hours.
      A paired author supplied a tag and text the financial dictionary could classify.</p>
    <p>Run <code>npm run --silent editorial:digest -- --table</code> from web to compare language with author tags
      and the majority baseline while the sample is current.</p>
  </section>`;
}

export function renderDiscussionCoverage(report: Awaited<ReturnType<typeof socialStatus>>["discussion"]) {
  if (!report) return "";
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" });
  const fields = [["hour", "1 hour"], ["day", "24 hours"], ["recent", "Recent posts"]] as const;
  const headings = fields.map(([, label]) => `<th scope="col">${label}</th>`).join("");
  const rows = report.rows.map(row => `<tr><th scope="row">${text(row.fund)}</th>${fields.map(([key,label]) =>
    `<td><span aria-hidden="true" class="ticker">${label}</span>${text(row[key])}</td>`).join("")}</tr>`).join("");
  return `<section id="discussion-windows" aria-labelledby="discussion-title">
    <h3 id="discussion-title">Stocktwits sample coverage</h3>
    <p>Windows end ${text(fmt.format(new Date(report.cutoff)))} ET. The private readings expire
      ${text(fmt.format(new Date(report.expiresAt)))} ET.</p>
    <table class="matrix stocktwits" aria-label="Discussion coverage by window">
      <thead><tr><th scope="col">ETF</th>${headings}</tr></thead><tbody>${rows}</tbody></table>
    <p>The recent sample covers up to 120 messages per fund over seven days. Each window needs ten distinct authors.
      Tags require ten authors who chose a label. Incomplete means the stream stopped before the boundary could be verified.</p>
    <p>Run <code>npm run editorial:digest</code> from web to read the unexpired private results.
      A discussion can describe a move that already happened. These readings carry no vote.</p>
  </section>`;
}

export function renderXToneDelivery(report:Awaited<ReturnType<typeof socialStatus>>["xTone"]){
  if(!report)return "";
  const {from,through,rows,trading}=report;
  const hour=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",hour:"numeric",minute:"2-digit"});
  const label=(state:string,ready:boolean)=>state==="checked" ? (ready?"Sample available":"Below minimum") :
    state==="limited"?"Capped":state==="invalid"?"Failed verification":"Unavailable";
  const fmt=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",dateStyle:"medium",timeStyle:"short"});
  return `<h3 id="x-tone">X · ETF sentiment via SentiSense</h3>
    <p>${rows.filter(s=>s.daily).length} of 5 funds on ${text(through)}. ${report.completedDaysOnly
      ? "The free request budget covered the completed dates only. The 14-day and multi-fund checks were skipped."
      : `${rows.filter(s=>s.fortnight).length} of 5 from ${text(from)} through ${text(through)}. Both windows use New York dates.`}</p>
    <table aria-label="X sentiment availability"><thead><tr><th>ETF</th><th>Daily</th><th>14 days</th></tr></thead>
    <tbody>${rows.map(r=>`<tr><th scope="row">${text(r.fund)}</th><td>${label(r.state,r.daily)}</td><td>${report.completedDaysOnly?"Skipped":label(r.state,r.fortnight)}</td></tr>`).join("")}</tbody></table>
    ${trading ? `<section id="x-trading-date" aria-label="Last trading date on X">
    <p>Last complete trading date · ${text(trading.day)}. Regular hours ran from ${text(hour.format(new Date(trading.openAt)))}
    to ${text(hour.format(new Date(trading.closeAt)))} ET. Each column applies the contributor minimum separately.</p>
    <table aria-label="X samples on the last trading date"><thead><tr><th>ETF</th><th>Full date</th><th>Regular hours</th></tr></thead>
    <tbody>${trading.rows.map((r,i)=>`<tr><th scope="row">${text(r.fund)}</th><td>${label(rows[i].state,r.allDay)}</td><td>${label(rows[i].state,r.regular)}</td></tr>`).join("")}</tbody>
    </table></section>` : ""}
    ${report.multiple ? `<section id="x-multiple" aria-label="Posts mentioning several funds">
    <h4>Posts about more than one ETF</h4>
    <p>Every named fund must return the same set of ETF labels. For each fund, this group excludes the handles already counted in its single-fund sample.</p>
    <table aria-label="X posts mentioning multiple ETFs"><thead><tr><th>ETF</th><th>Daily</th><th>14 days</th><th>Trading date</th><th>Regular</th></tr></thead>
    <tbody>${report.multiple.map(r=>`<tr><th scope="row">${text(r.fund)}</th>${[r.daily,r.fortnight,r.allDay,r.regular].map(active=>
      `<td>${active?"Ready":"Below 10"}</td>`).join("")}</tr>`).join("")}</tbody></table>
    </section>` : ""}

    <p>One latest assessment per attributed handle. At least ten handles are required for each sample. Handles can change.
    This source supplies fund sentiment labels. It cannot verify authors, reproduce post text or establish a forecast.
    Run <code>npm run consensus:check-x-tone</code> for unexpired readings.</p>
    <p>Checked ${text(fmt.format(new Date(report.checkedAt)))} ET. Expires ${text(fmt.format(new Date(report.expiresAt)))} ET.</p>`;
}

export function renderSocialContinuity(report:Awaited<ReturnType<typeof socialStatus>>["continuity"]){
  if(!report)return "";
  const {prior,recent,through,rows}=report;
  const count=rows.filter(r=>r.both.length>0).length;
  const fmt=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",dateStyle:"medium",timeStyle:"short"});
  return `<h3 id="social-continuity">Repeated social coverage · ${count} of 5 ETFs</h3>
    <p>Two consecutive 14-day windows starting ${text(prior)} and ${text(recent)}, through ${text(through)} in New York.
    SentiSense supplies a weighted reading only for sources with at least ten mentions. The number of authors is unknown.</p>
    <table aria-label="Two-week social source continuity"><thead><tr><th>ETF</th><th>Latest window</th><th>Both windows</th></tr></thead>
    <tbody>${rows.map(row=>{
      const label=row.status==="checked"||row.status==="no_social_pair"?"—":"Check failed";
      return `<tr><th scope="row">${text(row.fund)}</th><td>${text(row.recent.join(", ")||label)}</td><td>${text(row.both.join(", ")||label)}</td></tr>`;
    }).join("")}</tbody></table>
    <p>Checked ${text(fmt.format(new Date(report.checkedAt)))} ET. Expires ${text(fmt.format(new Date(report.expiresAt)))} ET.
    This checks delivery. It gives no account access, author count or vote.</p>`;
}

export function renderPlatformCoverage(p:Awaited<ReturnType<typeof socialStatus>>["platforms"],session=false){
  if(!p) return session?"":`<p>No current SentiSense check. The weekday collector needs a configured free API key.</p>`;
  const status={checked:"Matched", no_activity:"No daily reading",no_social_pair:"No paired sources", unavailable:"Delivery failed", invalid:"Unverified",
    access:"Check access",rate_limit:"Rate limit",skipped:"Skipped",timeout:"Timed out"};
  const fmt=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",dateStyle:"medium",timeStyle:"short"});
  const count=p.rows.filter(r=>r.status==="checked").length;
  const check={mentions:"mention total",day:"observation date",share:"source share",mean:"sentiment average"};
  const caption=session?"Trading date source delivery":"Daily social sources";
  const label=session?"Last trading date":"Social sources";
  const note=session?"This checks delivery for that entire trading date. It supplies no current sentiment or vote.":
    "News is excluded. The feed does not verify distinct authors, so these readings stay outside the vote.";
  return `<h3 id="${session?"trading-date-coverage":"platform-coverage"}">${label} · ${count} of 5 ETFs</h3>
    <p>SentiSense · ${text(p.day)} in New York. Each named platform returned a share of mentions and a sentiment reading for the same day. ${note}</p>
    <table aria-label="${caption}"><thead><tr><th>ETF</th><th>Sources with both readings</th><th>Check</th></tr></thead>
    <tbody>${p.rows.map(row=>`<tr><th scope="row">${text(row.fund)}</th><td>${text(row.sources.join(", ")||"—")}</td><td>${text(status[row.status])}${row.failedCheck?" · "+text(check[row.failedCheck]):""}</td></tr>`).join("")}</tbody></table>
    <p>Checked ${text(fmt.format(new Date(p.checkedAt)))} ET. Expires ${text(fmt.format(new Date(p.expiresAt)))} ET.</p>`;
}

const stageName = { vote:"Vote", comparison:"Comparison", input:"Input only", absent:"No input", "current-only":"Temporary" };

export function renderPendingRules(check?:PendingRuleCheck) {
  if(!check)return "";
  const deadline=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",dateStyle:"medium",timeStyle:"short"})
    .format(new Date(check.deadline));
  if(check.status==="expired")return "<p>The opening or four-hour review window has passed. Collect again before release.</p>";
  const scopes=["MARKET","SPY","QQQ","IWM","DIA","TLT"];
  const cells=scopes.map(scope=>{
    const rows=check.rows.filter(r=>r.scope===scope);
    const verified=rows.filter(r=>r.state==="verified").length;
    return `<div><strong>${text(scope)}</strong>${verified} of ${rows.length} readings
      <meter aria-label="${text(scope)} draft readings with originals" value="${verified}" min="0" max="${rows.length}"></meter></div>`;
  }).join("");
  const compare=check.sameTarget?check.gained+" gained and "+check.lost+" lost a source match for the same opening.":
    "The opening has changed. Counts from different sessions are separate.";
  const problems=check.rows.filter(r=>r.state!=="verified" || r.change==="gained")
    .sort((a,b)=>Number(b.change==="lost")-Number(a.change==="lost") ||
          Number(b.state==="original_failed")-Number(a.state==="original_failed"));
  return `<section id="pending-rules"><h3>Proposed readings for ${text(check.target)}</h3>
    <p>Check before the opening bell and by ${text(deadline)} ET. Each reading below needs a dated original.</p>
    <div class="scope-grid">${cells}</div>
    <p>Of ${check.comparisons} comparisons, ${check.verified} matched originals and ${check.postRegistration} also followed registration.
    ${text(compare)} One market reading supplies four comparisons. These drafts have no study credit.</p>
    ${renderSourceBreakdown(check.breakdown,true)}
    ${check.originalFailed?`<p><strong>${check.originalFailed} checks need the original records verified.</strong></p>`:""}
    ${problems.length?`<details><summary>Changes and missing readings · ${problems.length}</summary>
    <ul>${problems.map(r=>`<li><b>${text(r.scope)} · ${text(label(r.family))}</b>
      (${text(r.provider)}) · ${r.change==="lost"?"Lost. ":r.change==="gained"?"Added. ":""}${text(r.reason)}</li>`).join("")}</ul>
    </details>`:""}</section>`;
}

function renderCollection(c: PendingCollection) {
  if (!c) return "";
  if (c.status==="unverified") return "<p>Could not verify the private collection against the current edition. Its input counts are withheld.</p>";
  const checked=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",dateStyle:"medium",timeStyle:"short"}).format(new Date(c.cutoff));
  return `<section aria-label="Unpublished collection">
    <h2>Awaiting review</h2>
    <p>Collection cutoff · ${text(checked)} ET. <strong>${c.available} of ${c.total} inputs current</strong> across all scopes.
    Compared with the published edition, ${c.advanced} have newer observations, ${c.added} became available and ${c.lost} lost coverage.</p>
    ${c.losses.length ? `<h3>Inputs to check</h3>
      <ul class="lost-inputs">${c.losses.map(row=>`<li>${text(label(row.family))} · <code>${text(row.id)}</code> · ${text(row.state)}</li>`).join("")}</ul>` : ""}
    ${c.older.length ? `<h3>Older observations</h3>
      <p>Check these dates before publication. A later download supplied an earlier observation.</p>
      <ul class="lost-inputs">${c.older.map(row=>`<li>${text(label(row.family))} · <code>${text(row.id)}</code></li>`).join("")}</ul>` : ""}
    ${renderPendingRules(c.rules)}
    <details class="collection"><summary>Compare inputs by family</summary>
      <p>Each input counts once, even when it covers several ETFs. A new download of an unchanged observation earns no update. These counts cannot enroll studies or change the score.</p>
      <table aria-label="Unpublished inputs compared with the issued edition"><thead><tr><th scope="col">Family</th>
        <th scope="col">Current</th><th scope="col">Newer</th><th scope="col">Added</th><th scope="col">Lost</th></tr></thead>
      <tbody>${c.rows.map(r=>`<tr><th scope="row">${text(label(r.family))}</th>
        <td>${ratio(r.available,r.total)}</td><td>${r.advanced}</td><td>${r.added}</td><td>${r.lost}</td></tr>`).join("")}</tbody></table>
    </details></section>`;
}

type RevenueProgress = Pick<Awaited<ReturnType<typeof revenueReleaseStatus>>, "verified"|"rows"|"sealed"> | "review";
export function renderUpcomingReleases(result?:RevenueProgress){
  if(!result)return "";
  const heading='<h2 id="next-earnings">Revenue expectations</h2>';
  if(result==="review" || !result.sealed)
    return heading+"<p>Check the four original estimates and the SEC holdings. No replacement estimates will be used.</p>";
  return heading+`<p><strong>${result.verified} of ${result.rows.length} estimates saved before the announcements.</strong>
    The four companies represent six holdings reported to the SEC. SPY, QQQ and IWM reported positions on September 30 and DIA on July 31.
    We check the original revenue estimate against the same fiscal quarter in each company’s filing. These checks carry no vote.</p>
    <div class="checks">${result.rows.map(row=>`<section><small>${text(row.funds.join(" · "))}</small>
      <h3>${text(row.ticker)} · ${text(row.period)}</h3><a href="${text(row.notice)}" rel="noreferrer">${text(row.event)} · ${text(row.kind)}</a>
      <p>${row.status==="captured"?text(filingLabels[row.filing.state]):"Estimate excluded · Check the original"}</p>
      ${"basis" in row.filing?`<small>${row.filing.basis==="exact"?"Exact filing match":"Overlapping rounding intervals"}</small>`:""}</section>`).join("")}</div>`;
}

export function renderOptionRevisions(check:OptionRevisionCheck) {
  if (!check) return "";
  const header='<section id="option-revisions"><h2>Did the options history change?</h2>';
  if (check==="review") return header+"<p>The original records could not be verified. Check the saved deliveries.</p></section>";
  const {checked,fullWindows,referenceSessions,unavailable,changes,latestBandChanges,latestSideChanges,marketSideChanged}=check;
  const count=changes.filter(c=>c.fields.length>0).length;
  const detail=changes.map(c=>{
    const fields=c.fields.length;
    const outcome=c.bandsChanged===null ? "Earlier rank unavailable"
      : c.bandsChanged.length ? "Changed bands · "+c.bandsChanged.join(", ")+" · "+(c.turnoverSideChanged?"direction changed":"same direction")
      : "Same bands and direction";
    return `<li><b>${text(c.fund)} · ${text(c.date)}</b> · ${fields} of 10 fields revised · ${text(outcome)}
      <br><small>${c.basis==="original window"?"Compared both complete histories":c.basis==="later benchmark"?"Compared both readings against the later history":"Earlier comparison incomplete"} · ${c.reference?"In the latest benchmark":"Outside the latest benchmark"}</small></li>`;
  }).join("");
  const latest=latestBandChanges.length ? `Bands changed for ${text(latestBandChanges.map(x=>x.fund).join(", "))}. ${latestSideChanges.length? "Direction changed for "+text(latestSideChanges.join(", "))+".":"All five ETF directions held."} The market direction ${marketSideChanged?"changed":"held"}.` :
    "All five ETFs kept the same bands and the market direction held.";
  return header+`<p>SentiSense · ${text(check.reportDate)} · ${checked/5} of 64 earlier sessions on file.</p>
    ${!checked?"<p>No earlier captures overlap this window yet.</p>":`<p>${count} of ${checked} ETF readings revised.
    ${fullWindows} have a complete earlier history. ${unavailable?text(unavailable)+" earlier comparisons lack enough history.":""}</p>
    ${detail?`<ul>${detail}</ul>`:""}
    <p>${referenceSessions?`Restoring the first readings for ${referenceSessions} of the 60 benchmark sessions · ${latest}`:
    "No first readings overlap the 60 benchmark sessions."}</p>`}
    <p>Only turnover determines the study direction. The market combines the four equity funds. This check leaves every issued reading intact.</p></section>`;
}

type PairedIndexCheck=Awaited<ReturnType<typeof readVolatilityPairs>>|"review";

export function renderIndexCheck(input:PairedIndexCheck) {
  if(!input)return "";
  const head='<section id="index-pairs"><h2>S&P 500 volatility checks</h2>';
  if(input==="review")return head+'<p>Could not verify the saved provider files. Check the original downloads.</p></section>';
  const key={match:"Both agree",first:"FirstRate only",history:"Market History only",missing:"Neither",review:"Disagreement"};
  const blocks=input.rows.map(row=>{
    const display=row.index==="VIX"?"30 days":row.index==="VIX9D"?"9 days":"3 months";
    const groups:{start:string;end:string;state:keyof typeof key;count:number}[]=[];
    const bars=row.states.map((state,i)=>{
      const day=input.dates[i],last=groups.at(-1);
      if(last?.state===state){last.end=day;last.count++;}
      else groups.push({start:day,end:day,state,count:1});
      return `<i class="vp-${text(state)}" title="${text(day)} · ${text(key[state])}"></i>`;
    }).join("");
    return `<details><summary>${text(row.index)} · ${display}<strong>${row.paired} / 61</strong></summary>
      <ul>${groups.map(g=>`<li>${text(g.start)}${g.count===1?"":" to "+text(g.end)} · ${text(key[g.state])} (${g.count})</li>`).join("")}</ul>
      </details><div class="vp-band" aria-hidden="true">${bars}</div>`;
  }).join("");
  return head+`<p><b>${input.joint} of 61 sessions</b> match across all three periods. ${input.matched} of 183 closing values match.
    ${input.through?"Latest full match on "+text(input.through)+".":"No date has all three matches yet."}
    ${input.status==="conflict"?"A revised or conflicting close needs review.":""}</p>
    <div class="vp-key">${Object.entries(key).map(([id,name])=>`<span><i class="vp-${id}"></i>${name}</span>`).join("")}</div>
    ${blocks}<div class="vp-dates"><small>${text(input.dates[0])}</small><small>${text(input.target)}</small></div>
    <p>Each mark represents one completed US trading day. Expand a row for dates. This independent check uses
    <a href="https://firstratedata.com/it/index">FirstRate</a> and <a href="https://getmarkethistory.com/docs/guides/vix-historical-data/">Market History</a>.
    The original SPY study keeps its own source requirements.</p></section>`;
}

type ExtraStudies = {openingBalance?:BalanceView; shortDay?:ShortReview; weeklyCash?:WeeklyAdjustments; indexPairs?:PairedIndexCheck; cross?:CrossReview; closingAt?:string|null; fedReview?:FedReview; treasuryRisk?:RateReview; iex?:IexReport; auctionExits?:PrivateExits; filingItems?:PrivateFilings; optionMove?:OptionMoveReview; inputBook?:InputReceipts; optionRevisions?:OptionRevisionCheck; holders:HolderCheck; attention:AttentionCheck; xArchive?:ArchiveCoverage; shared?:SharedProgress; pairs?:PairProgress; month?:ReturnReview; technical?:TechnicalReview; txo?:TxoCheck; bills?:BillReview; profits?:ProfitCheck; growth?:GrowthCheck};
const noExtraStudies:ExtraStudies={holders:null,attention:null};
function renderMonitor(progress: Progress, replay: Replay, intake: Intake, collection: PendingCollection, prices: Prices, international: International, filings: Filings, japan: Japan, archive: ArchivePrices, rules?:TrackedRules, releases?:RevenueProgress, prelaunch?:Prelaunch, delta:Delta=null, confluence:PrivateConfluence=null, futures:PrivateFutures=null, fifteen:PrivateFifteen=null, hedges:PrivateHedges=null, hasProvider=false, hasOverseas=false, hasSocial=false, hasAdditions=false, morning:MorningReport=null, revisions:RevisionReport=null, hasTurnover=false, hasPriceQueue=false, hasFlows=false, hasSensitivity=false, hasSettlement=false, extra:ExtraStudies=noExtraStudies, fixed?:Awaited<ReturnType<typeof socialStatus>>["fixed"]) {
  const clearing = { before_cutoff:"All five reports arrived before this edition’s cutoff.",
    after_cutoff:"All five reports arrived after the cutoff. They need a later edition to qualify by time.",
    missing:"No complete report is saved.", review:"Check the private receipt." };
  const { edition, scopes, rows } = replay.monitor;
  const gap = rules ? openingGap(rules.target, replay.asOf) : null;
  if (edition !== replay.edition) throw Error("Study board edition mismatch");
  const market = scopes.find(s => s.instrument === "MARKET")!;
  const tracked = new Set<string>(progress.rows.map(r => r.family));
  const grid = rows.map(({ family, cells }) => {
    const target = family === "social" ? "social" : rules?.groups.some(g=>g.family===family) ?
      "qualification-"+family : tracked.has(family) ? "study-" + family : "scores";
    const title = `<a href="#${text(target)}">${text(label(family))}</a>`;
    const content = cells.map(c => {
      const { stage, instrument, available, expected, replay:count } = c;
      const sources = stage === "current-only" ? "" : `<span>${available}/${expected} inputs</span>`;
      const pairs = count && stage !== "current-only"
        ? `<span>${count.paired} paired</span><span>${count.directional ? ratio(count.correct, count.directional) + " right" : "No calls"}</span>` : "";
      return `<td class="${stage}"><span class="ticker" aria-hidden="true">${text(instrument)}</span>
        <strong>${stageName[stage]}</strong>${sources}${c.matchedOptionPair ? "<span>+ OPRA pair</span>" : ""}${pairs}</td>`;
    }).join("");
    return `<tr data-family="${text(family)}"><th scope="row">${title}</th>${content}</tr>`;
  }).join("");
  const issued = new Intl.DateTimeFormat("en-US", { timeZone:"America/New_York", dateStyle:"medium", timeStyle:"short" }).format(new Date(replay.monitor.issuedAt));
  return `<h1>${market.voting} of ${rows.length} daily market votes</h1>
    <p>Published ${text(issued)} ET · ${market.measured} families have a market reading, including the ${market.voting} voting rules.
    Open a family to see its next requirement. Each ETF has its own inputs and eligible outcomes.</p>
    ${gap ? `<aside id="publication-gap" data-status="${gap.status}"><strong>${text(gap.session)} · New York opening</strong> ${text(gap.action)}</aside>` : ""}
    <nav>${rules?'<a href="#vote-progress">Vote progress</a>':""}${hasSocial?'<a href="#input-delivery">ETF inputs</a>':""}<a href="#family-grid">All families</a>${rules?.priceImpact?'<a href="#trial-prices">Prices for tests</a>':""}${extra.filingItems?'<a href="#filing-events">Company news</a>':""}${morning?'<a href="#morning-hour">Early trading</a>':""}${revisions?'<a href="#target-revisions">Analyst targets</a>':""}${fifteen&&fifteen!=="review"&&fifteen.calendars?'<a href="#fund-dates">Tests by fund</a>':""}${fifteen&&fifteen!=="review"&&fifteen.walk?'<a href="#walk-forward">Replay 15 calls</a>':""}${fifteen?'<a href="#fifteen">15-input test</a>':""}${extra.cross?'<a href="#closing-cross">Closing auction</a>':""}${extra.fedReview?'<a href="#fed-expectations">Fed expectations</a>':""}${extra.treasuryRisk&&(extra.treasuryRisk.current||extra.treasuryRisk.study)?'<a href="#treasury-risk">Treasury risk</a>':""}${hasAdditions?'<a href="#family-additions">Added inputs</a>':""}${hasSettlement?'<a href="#settlement-check">Settlement</a>':""}${extra.holders?'<a href="#holder-check">ETF holders</a>':""}${extra.bills?'<a href="#retail-bills">Treasury bills</a>':""}${extra.txo?'<a href="#txo-turnover">Taiwan options</a>':""}${extra.attention?'<a href="#page-attention">Wikipedia views</a>':""}${hasSensitivity?'<a href="#price-sensitivity">Price source test</a>':""}${confluence?'<a href="#confluence">12-input test</a>':""}${futures?'<a href="#futures-test">CFTC test</a>':""}${hedges?'<a href="#hedge-test">Volatility test</a>':""}${extra.optionMove?'<a href="#option-move">Options test</a>':""}${rules?.delivery?'<a href="#delivery">Opening checks</a>':""}${rules?.recentOpenings?.length?'<a href="#opening-history">Recent openings</a>':""}${rules?'<a href="#qualification">Daily voting rules</a>':""}${hasPriceQueue?'<a href="#price-queue">Price queue</a>':""}${extra.technical?.today||extra.technical?.study?'<a href="#etf-technicals">Technicals</a>':""}${extra.weeklyCash&&extra.weeklyCash!=="review"?'<a href="#weekly-adjustments">Dividend timing</a>':""}${extra.month?'<a href="#month-review">Dividend comparison</a>':""}${hasFlows?'<a href="#sec-flows">ETF flows</a>':""}${extra.pairs?'<a href="#pair-flows">Opposite funds</a>':""}${archive?'<a href="#archive-checks">Pending outcomes</a>':""}${prices?'<a href="#price-checks">Price checks</a>':""}${international?'<a href="#international-test">International test</a>':""}${filings?'<a href="#filing-test">News test</a>':""}${extra.indexPairs?'<a href="#index-pairs">Volatility checks</a>':""}${extra.optionRevisions?'<a href="#option-revisions">Options revisions</a>':""}${hasTurnover?'<a href="#turnover">Put trading</a>':""}${delta?'<a href="#option-delta">Option delta</a>':""}${japan?'<a href="#japan-test">TLT test</a>':""}${releases?'<a href="#next-earnings">Revenue checks</a>':""}${extra.profits?'<a href="#profit-comparison">Profit check</a>':""}${extra.growth?'<a href="#earnings-growth">Sales growth</a>':""}${prelaunch?.some(r=>r.status!=="missing")?'<a href="#prelaunch-results">Historical tests</a>':""}${hasProvider?'<a href="#provider-usage">SentiSense usage</a>':""}${hasOverseas?'<a href="#overseas">Overseas comparison</a>':""}${hasSocial?'<a href="#social-connections">Social connections</a>':""}${extra.xArchive?'<a href="#x-overlap">X archive</a>':""}${extra.shared?'<a href="#x-shared">X test</a>':""}<a href="#scores">Daily replay</a><a href="#family-impact">Family impact</a><a href="#studies">Next open</a></nav>
    <div class="scope-grid">${scopes.map(({ instrument, voting, measured }) =>
      `<div><b>${text(instrument)}</b><strong>${voting}/${rows.length} votes</strong>${measured} readings</div>`).join("")}</div>
    ${hasSocial ? renderInputDelivery(checkInputDelivery(replay.monitor,fixed??null,replay.asOf),extra.inputBook) : ""}
    ${rules?renderVoteProgress(replay.monitor,rules):""}
    ${renderOpeningDelivery(rules)}
    ${renderOpeningBalance(extra.openingBalance)}
    ${renderTrialPrices(rules?.priceImpact)}
    ${renderOpeningHistory(rules?.recentOpenings)}
    ${extra.closingAt?'<p><a href="closing-cards-v1/index.html">Compare the morning readings with each close →</a> <small>Saved '+text(new Date(extra.closingAt).toLocaleString("en-US",{timeZone:"America/New_York",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}))+' ET</small></p>':""}
    ${renderMorningHour(morning)}
    ${renderRevisions(revisions)}
    ${renderCollection(collection)}
    <h2 id="family-grid">Daily connections</h2>
    <p>Votes enter the published score, including neutral votes. Comparisons are research readings. An input alone provides context.
    The counts under each ETF show eligible historical pairs, then correct calls out of nonzero readings. Neither count advances a forward study.</p>
    <table class="matrix" aria-label="Connections and eligible training comparisons by ETF"><thead><tr><th scope="col">Family</th>
      ${scopes.map(s => `<th scope="col">${text(s.instrument)}</th>`).join("")}</tr></thead><tbody>${grid}</tbody></table>
    ${intake ? `<p><b>OCC customer volume · ${text(intake.day)}</b> · ${clearing[intake.status]}
      This private check covers all contracts. It cannot replace a missing matched OPRA pair or add a vote.</p>` : ""}
    <p id="social"><b>Social pulse</b> · The live aggregate expires. No posts or author counts enter this archive.
    Directional testing requires a permitted sample, independent labels and a passing benchmark.</p>`;
}

// Local, self-contained and aggregate only. Never embed receipts, prices, identifiers
// for individual observations, test labels, participant counts or model parameters.
type Receipts=Awaited<ReturnType<typeof readStudyIntakeReceipts>>;
const receiptLabel={
  missing:"Awaiting first check",unverified:"Receipt needs review",empty:"No eligible inputs",
  complete:"Verified",partial:"Check failed inputs",
};
const issueLabel:Record<string,string>={
  no_source:"No current source", not_registered:"Registration missing", outside_scope:"Outside the registered scope",
  no_enrollment:"No matching enrollment", superseded:"A later edition replaced this one",
  ineligible_source:"Source outside the study", verification_failed:"Could not verify the evidence",
  capture_failed:"Source capture failed", proof_missing:"Missing original receipt", proof_mismatch:"Receipt mismatch",
  enrollment_failed:"Enrollment failed", witness_missing:"No verified morning witness",
  admission_failed:"Admission failed", stage_failed:"Settlement staging failed",
  intake_failed:"Intake failed", intake_window_closed:"First settlement window closed",
};
export function intakeProblems(receipts:Receipts) {
  return [receipts.preopen,receipts.settlement].reduce((n,s)=>n+s.failures+(s.status==="unverified"?1:0),0);
}

export function renderIntakeReceipts(receipts:Receipts) {
  const format=(iso:string)=>new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",dateStyle:"medium",timeStyle:"short"}).format(new Date(iso))+" ET";
  function lane(name:string,s:StudyIntakeSummary) {
    const title=receiptLabel[s.status];
    const info=s.status==="missing"?"No recorded attempt since receipt tracking started.":
      s.status==="unverified"?"Check the saved evidence before relying on these counts.":
      `${s.accepted} accepted · ${s.unavailable} excluded · ${s.failures} failed`;
    const last=s.lastPartialAt && s.lastPartialAt!==s.recordedAt ?
      `<small>Previous failure · ${text(format(s.lastPartialAt))}</small>`:"";
    const details=s.issues.length?`<details><summary>Reasons by study</summary><ul>${s.issues.map(i=>
      `<li>${text(label(i.study))} · ${text(issueLabel[i.reason]??"Check input")} (${i.count})</li>`).join("")}</ul></details>`:"";
    return `<section><small>${name}</small><h3>${title}</h3>${s.recordedAt?`<small>${text(format(s.recordedAt))}</small>`:""}
      <p>${text(info)}</p>${s.session?`<p>Session ${text(s.session)}<br>Edition ${text(s.edition)}</p>`:""}${last}${details}</section>`;
  }
  return `<h2 id="intake-checks">Did the evidence reach the studies?</h2>
    <p>Each check covers one attempt. The morning check records entries before the open.
    The settlement check records newly admitted outcomes. An excluded input can be expected.
    A failed check needs review even if the public edition succeeded.</p>
    <div class="checks">${lane("Before the open",receipts.preopen)}${lane("First settlement",receipts.settlement)}</div>`;
}

export function renderOmission(report:Replay["omission"]){
  const extent=Math.max(...report.rows.map(r=>Math.abs(r.reduction??0)));
  const bound=Math.max(1,Math.ceil(10*extent))/10;
  const rows=report.rows.map(r=>{
    const name=text(label(r.family));
    if(!r.sessions || r.reduction===null || r.withoutFamily===null || r.withFamily===null)
      return `<div class="omission empty"><b>${name}</b><span>${r.family==="social"?"Current sample only":"No paired dates"}</span></div>`;
    const width=50*Math.abs(r.reduction)/bound;
    const improved=r.reduction>=0;
    const sign=improved?"+":"−";
    const display=Math.abs(r.reduction)<1e-12?"0":sign+Math.abs(r.reduction).toFixed(4);
    return `<div class="omission"><b>${name}<span>${r.sessions} ${r.sessions===1?"date":"dates"} · ${r.pairs} fund results</span></b>
      <div class="impact" aria-hidden="true"><i class="${improved?"lower":"higher"}" style="width:${width.toFixed(4)}%"></i></div>
      <strong class="${improved?"lower":"higher"}">${display}</strong>
      <div class="errors">${r.withoutFamily.toFixed(4)} → ${r.withFamily.toFixed(4)}
        <span>${r.lower} lower · ${r.equal} tied · ${r.higher} higher</span></div></div>`;
  }).join("");
  return `<section id="family-impact"><h2>What each family added</h2>
    <p>${report.eligibleFundSessions} ETF outcomes across ${report.eligibleSessions} trading dates. For each family, compare the same readings without it and then with it. A positive change means less error. Each date counts once.</p>
    <div class="omission scale" aria-hidden="true"><b>Family</b><div><span>−${bound}</span><span>0</span><span>+${bound}</span></div>
      <b>Change</b><b>Error without → with</b></div>
    ${rows}
    <p>Each reading counts as +1, 0 or −1. We average those readings and measure the squared distance from the actual direction. Missing readings stay out. Each row needs a reading from at least one other family. The samples differ across rows.</p>
    <small>This retrospective comparison uses only earlier training data. It cannot approve a new vote or change a model weight.</small></section>`;
}

const stockFields=[["delivery","Stocktwits"],["outlook","Short views"],["claims","Calls with reasons"],
  ["tags","Self-tags"],["tone","Tone vs. tags"]] as const;
export function renderStudyBoard(progress: Progress, replay: Replay, preview?: InputPreview, intake: Intake = null,
  social?: Awaited<ReturnType<typeof socialStatus>>, collection: PendingCollection = null, prices:Prices = null, international:International = null, filings:Filings = null, japan:Japan = null, archive:ArchivePrices = null, receipts?:Receipts, prelaunch?:Prelaunch, rules?:TrackedRules, releases?:RevenueProgress, delta:Delta=null, confluence:PrivateConfluence=null, futures:PrivateFutures=null, fifteen:PrivateFifteen=null, hedges:PrivateHedges=null, provider?:ProviderUsage, overseas:PrivateOverseas=null, additions:PrivateAdditions=null, morning:MorningReport=null, revisions:RevisionReport=null, turnover:TurnoverBoard=null, priceQueue:PriceQueue=null, distributions:IssuerCheck=null, flows:PrivateFlowReview=null, extraPrices:DownloadCheck=null, sensitivity:SourceSensitivity=null, contracts:ContractRows=null, settlement:SettlementReview=null, extra:ExtraStudies=noExtraStudies) {
  if (priceQueue && priceQueue !== "review" && (priceQueue.edition !== replay.edition || priceQueue.asOf !== replay.asOf))
    throw Error("Price queue belongs to another edition");
  if (revisions && revisions !== "review" && (revisions.edition !== replay.edition || revisions.asOf !== replay.asOf))
    throw Error("Analyst comparison belongs to another edition");
  if (morning && morning !== "review" && (morning.edition !== replay.edition || morning.asOf !== replay.asOf))
    throw Error("Early trading belongs to another edition");
  if(rules && (rules.edition!==replay.edition || rules.asOf!==replay.asOf))throw Error("Daily rule board belongs to another edition");
  const when = new Intl.DateTimeFormat("en-US", {timeZone:"America/New_York", dateStyle:"medium",timeStyle:"short"}).format(new Date(replay.asOf));
  const n = replay.combined.reduce((v,r) => v+r.directional,0);
  const correct = replay.combined.reduce((v,r) => v+r.correct,0);
  const baseline = replay.combined.reduce((v,r) => v+Math.round((r.alwaysUpAccuracy ?? 0)*r.directional),0);
  const stages: Record<string,string> = {
    collecting_train:"Collecting training data", collecting_validation:"Collecting validation data",
    collecting_test:"Collecting test data", private_evidence_needs_review:"Check evidence",
    not_registered:"Registration missing", failed_gates:"Did not qualify", ready_for_review:"Ready for review",
  };
  const scores = replay.combined.map(r => `<tr><th scope="row">${text(r.instrument)}</th><td>${r.paired}</td><td>${r.neutral}</td>
    <td>${ratio(r.correct,r.directional)}</td><td>${ratio(Math.round((r.alwaysUpAccuracy ?? 0)*r.directional),r.directional)}</td></tr>`).join("");
  if (preview && (preview.edition !== replay.edition || preview.asOf !== replay.asOf)) throw Error("Study board input date mismatch");
  const inputs = new Map(preview?.rows.map(r => [r.family + "/" + r.instrument, r]));
  const states = { matched:"Source checked", calendar:"Release window", missing:"Missing input", review:"Verify source" };
  const diagnostic = (key: string) => {
    const p = inputs.get(key);
    return p ? `<div class="input ${p.state}"><strong>${states[p.state]}</strong> ${text(p.detail)}</div>` : "";
  };
  const groups = [...new Set(progress.rows.map(r => r.family))].map(family => {
    const rows = progress.rows.filter(r => r.family === family);
    const rule=family==="options" ? "<p>SPY compares short and long volatility against the VIX rank. The other four funds test option turnover against the relative put volatility premium. Each test has its own eligible sessions.</p>" : "";
    return `<details open id="study-${text(family)}"><summary>${text(label(family))}</summary>${rule}${rows.map(r => `<div class="study"><b>${text(r.instrument)}</b>
      <div><strong>${text(stages[r.stage] ?? r.stage)}</strong><br>${text(r.confirmed)} confirmed · ${text(r.enrolled)} enrolled</div>
      <div>Training <b>${ratio(r.train,300)}</b><br>Validation ${ratio(r.validation,100)} · Test ${ratio(r.test,100)}</div>
      <div>${r.blockers.map(text).join(" ") || "Review the verified inputs and frozen decision before any release."}</div>
      ${diagnostic(r.family + "/" + r.instrument)}
      </div>`).join("")}</details>`;
  }).join("");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
    <title>Study progress · The Daily Consensus</title><style>
    *{box-sizing:border-box}body{margin:auto;padding:clamp(16px,4vw,48px);max-width:1160px;background:#0d1214;color:#f0f3ed;font:15px/1.55 system-ui;font-variant-numeric:tabular-nums}
    small,strong,summary{color:#a2d5bb}h1,h2,summary{letter-spacing:-.025em;line-height:1.12}h1{font-size:clamp(28px,5vw,46px);margin:14px 0}h2{margin:36px 0 12px}
    p,.study{color:#becac9}p{max-width:78ch}table{width:100%;border-collapse:collapse;text-align:right}th,td{padding:10px 3px;border-bottom:1px solid #2b3a3f}
    th:first-child{text-align:left}summary{cursor:pointer;font-size:18px;font-weight:600;padding:16px 0}details{border-top:1px solid #2b3a3f}
    .study{display:grid;grid-template-columns:60px 1fr 1.25fr 1.65fr;gap:14px;padding:14px;background:#141d20;margin-bottom:5px;font-size:14px}b{color:#f0f3ed}
    .study .input{grid-column:1/-1;padding-top:10px;border-top:1px solid #2b3a3f}.study .input strong{display:inline-block;margin-right:9px}
    .study .missing strong,.study .review strong{color:#f3bd85}.calendar strong{color:#abc6df}
    a{color:#c9e6ff;text-underline-offset:4px}a:hover,a:focus-visible{color:white}
    nav{display:flex;gap:16px;flex-wrap:wrap;margin:18px 0}
    .scope-grid{display:grid;grid-template-columns:repeat(6,1fr);gap:4px;color:#becac9;font-size:13px}
    #publication-gap{color:#e2d8bc;margin-block:16px;padding:10px 14px;border-inline-start:2px solid;line-height:1.5}
    #publication-gap strong{display:block}
    #delivery{margin:24px 0;padding:16px 0;border-block:1px solid #2b3a3f;overflow-wrap:anywhere}
    #delivery h2{margin-top:0}#delivery .scope-grid div{min-width:0}
    .opening-next{margin:16px 0}.opening-next ul{margin:5px 0;padding-left:18px}
    .source-gaps{margin:18px 0 8px}.source-gaps small{display:block;line-height:1.45;color:#becac9;margin-top:4px;font-weight:400;letter-spacing:0}
    .source-gaps ul{list-style:none;margin:8px 0 20px;padding:0}
    .source-gaps li{display:grid;grid-template-columns:2ch 1fr 1fr;gap:14px;padding:10px 0;border-top:1px solid #2b3a3f;overflow-wrap:anywhere}
    .source-gaps li b{text-align:right}
    @media(max-width:640px){.source-gaps li{grid-template-columns:2ch minmax(0,1fr);gap:5px 12px}.source-gaps li div{grid-column:2}}
    #pending-rules meter{display:block;width:100%;max-width:100%;height:14px;margin-top:5px}
    .lost-inputs{padding-inline-start:1.25rem}
    .lost-inputs li,#pending-rules li{margin-block:10px;overflow-wrap:anywhere}
    #pending-rules .scope-grid div{min-width:0;overflow-wrap:anywhere}
    .scope-grid div{background:#182325;padding:12px}.scope-grid strong{display:block;font-size:16px}
    .omission{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) 75px minmax(0,1fr);align-items:center;
      border-bottom:1px solid #2b3a3f;padding:10px 0;gap:14px;font-size:14px;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
    .omission b span,.omission .errors span,.omission.scale,.omission.empty{color:#a8baba;font-size:13px;font-weight:400}
    .omission b span,.omission .errors span{display:block}
    .omission.empty span{grid-column:2/-1}.omission.scale div{display:flex;justify-content:space-between}
    .omission .impact{background:#182325;height:14px;position:relative}.impact:after{position:absolute;content:"";left:50%;width:1px;height:100%;background:#829a99}
    .impact i{display:block;position:absolute;background:currentColor;height:100%}
    .omission .higher{color:#eab17a}.omission .lower{color:#a2d5bb}.impact .higher{right:50%}.impact .lower{left:50%}
    .omission>strong,.omission.scale b:nth-child(3){text-align:right}
    @media(max-width:745px){
      .omission{grid-template-columns:minmax(0,1fr) 72px;gap:7px}
      .omission>b:first-child,.omission .errors,.omission.empty span{grid-column:1/-1}
      .omission.scale>b:first-child,.omission.scale>b:last-child{display:none}
      .omission .errors{font-size:13px}.omission .errors:before{content:"Error without → with  "}
    }
    .matrix{table-layout:fixed}.matrix th:first-child{width:18%}.matrix th,.matrix td{text-align:left;vertical-align:top;overflow-wrap:anywhere}
    .matrix td{font-size:13px;color:#becac9}.matrix span{display:block}.matrix .ticker{display:none}
    .openings details{border:0}.openings summary{font-size:13px;color:#c6d9dc;padding:8px 0;line-height:1.4}
    .openings summary:focus-visible{outline:2px solid currentColor;outline-offset:2px}
    .openings details p{font-size:13px;margin:5px 0 10px;line-height:1.45}
    .openings tbody th{font-variant-numeric:tabular-nums}.openings small{color:#becac9;font-weight:400}
    .stocktwits th:first-child{width:10%}
    .comparison strong{color:#aecff3}.matrix .input strong,.current-only strong{color:#e2d8bc}.absent strong{color:#f3bd85}
    :target{scroll-margin-top:16px}:target summary,p:target{background:#1d302a}
    @media(max-width:920px){
      .scope-grid{grid-template-columns:repeat(3,1fr)}
      .matrix,.matrix tbody,.matrix th,.matrix td{display:block}.matrix th:first-child{width:auto}
      .matrix thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
      .matrix tr{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:18px}
      .matrix th[scope=row]{grid-column:1/-1;font-size:16px}.matrix .ticker{display:block;color:#f0f3ed;font-weight:600}
    }
    #qualification summary small{display:block;font-size:13px;font-weight:400;margin-top:6px;letter-spacing:0;color:#becac9}
    #qualification details:target>summary{background:#1d302a}
    #qualification .study{overflow-wrap:anywhere}
    .checks{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,19rem),1fr));gap:12px}
    #turnover caption{color:#e2d8bc;text-align:left;padding:0 0 10px;font-size:14px}
    ${riskStyles}
    @media(max-width:460px){#iex-results table{font-size:12px}#iex-results th,#iex-results td{padding:8px 2px}}
    #exit-review th small{display:block;font-weight:500}
    #exit-review td,#exit-review th{vertical-align:top}
    @media(max-width:460px){#exit-review table{font-size:12px}#exit-review th,#exit-review td{padding:8px 2px}}
    #ex-dates small{display:block;font-weight:500;color:#b6c5c3}
    #ex-dates td,#ex-dates th{vertical-align:top}
    @media(max-width:460px){#ex-dates table{font-size:12px}#ex-dates th,#ex-dates td{padding:8px 2px}}
    #sec-flows small{display:block}#sec-flows td:first-of-type{white-space:normal}
    @media(max-width:410px){#sec-flows .delta{font-size:11px}#sec-flows th,#sec-flows td{padding-inline:2px;overflow-wrap:anywhere}}
    .cross-check .change{display:grid;grid-template-columns:minmax(0,200px) 3.5ch;align-items:center;justify-content:end;gap:4px;margin-left:auto}
    .cross-check .change>span{position:relative;height:14px;background:linear-gradient(90deg,transparent calc(50% - .5px),#8baaaf 50%,transparent calc(50% + 1px))}
    .cross-check .change>span i{display:block;position:absolute;top:3px;height:8px;border-radius:1px}
    .cross-check .delta td:nth-child(4){width:37%}
    .cross-check details .delta td:nth-child(4){width:auto}
    @media(max-width:400px){.cross-check details .delta{font-size:clamp(10px,3.1vw,12px)}}
    #turnover .delta{margin-bottom:16px}
    .holder-check a,.page-attention a{color:#a2d5bb}.holder-check td{white-space:nowrap}
    @media(max-width:460px){.holder-check table{font-size:12px}}
    #turnover .delta th{line-height:1.25;vertical-align:bottom}
    #turnover .delta td{white-space:nowrap}
    @media(max-width:360px){#turnover .delta{font-size:11px}}
    .delta{font-variant-numeric:tabular-nums}.delta+details{color:#becac9;margin-top:14px}
    .delta+details summary{cursor:pointer;color:#aecff3}
    @media(max-width:460px){.delta{font-size:12px}.delta th,.delta td{padding-inline:1px}}
    @media(min-width:760px){.checks.historical{grid-template-columns:repeat(2,minmax(0,1fr))}}
    ${confluenceStyles}
    .two-feeds{margin-top:24px}.provider-fund{max-width:48rem}
    .provider-fund th{font-weight:500}.provider-fund thead th{color:#a2d5bb;vertical-align:bottom}
    .provider-fund tbody tr:first-child,.provider-fund tbody tr:last-child{background:#141d20}
    .provider-fund th:first-child{width:40%}.provider-fund td{width:20%}
    @media(max-width:460px){.provider-fund table{font-size:12px;line-height:1.3}
      .provider-fund th,.provider-fund td{padding:9px 3px}.provider-fund summary{font-size:16px}}
    .trial-prices{font-variant-numeric:tabular-nums}
    .trial-ranks{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,21rem),1fr));gap:4px 18px;align-items:start}
    .trial-ranks details{min-width:0;margin:0;background:#141d20;padding:0 14px}
    .trial-ranks summary{display:grid;align-items:center;grid-template-columns:auto 3.1em max-content minmax(12px,1fr) 4.2em;gap:10px;cursor:pointer;padding:16px 0;font-size:15px;letter-spacing:0}
    .trial-ranks summary::before{content:"+";color:#9bdbbc}
    .trial-ranks [open] summary::before{content:"−"}
    .trial-ranks time{color:#b3c4c3;font-weight:400}
    .trial-ranks summary>i,.trial-ranks summary i i{height:5px;display:block;background:#354349;border-radius:4px}
    .trial-ranks summary i i{background:#9bdbbc}
    .trial-ranks summary b{font-size:14px;text-align:right}
    .trial-ranks details p{margin:0 0 12px}
    .trial-ranks details>small{display:block;padding-bottom:16px}
    @media(max-width:480px){.trial-ranks summary{gap:6px;font-size:13px}.trial-ranks details{padding:0 9px}
      .trial-ranks summary b{font-size:12px}}
    ${pricePlanStyles}
    ${deliveryStyles}
    ${xArchiveStyles}
    ${sharedStyles}
    ${pairStyles}
    ${technicalStyles}
    ${returnStyles}
    ${fifteenStyles}
    ${futuresStyles}
    [aria-labelledby="option-move"] .weekly-track::after{display:none}
    ${progressStyles}
    #instagram code{overflow-wrap:anywhere}
    ${providerStyles}
    ${overseasStyles}
    ${additionStyles}
    .checks section{background:#141d20;overflow-wrap:anywhere;padding:18px}.checks h3{margin:7px 0}
    .hour-table{font-variant-numeric:tabular-nums}.hour-table caption,.hour-table :is(th,td):nth-child(2){text-align:left}
    #target-revisions td small{display:block;margin-top:4px;color:#becac9;font-size:13px;line-height:1.55;white-space:normal}
    .hour-table caption{font-size:14px;color:#becac9}.hour-table td:not(:nth-child(2)){white-space:nowrap}
    @media(max-width:600px){
      .hour-table thead{position:absolute;clip-path:inset(100%);width:1px;height:1px;overflow:hidden}
      .hour-table tbody{display:block}.hour-table tbody tr{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));padding:12px 0;border-bottom:1px solid #2b3a3f}
      .hour-table tbody :is(td,th){border:0;text-align:left;padding:4px 0}.hour-table td:nth-child(2){grid-column:span 2}
      .hour-table td:nth-child(n+3):before{display:block;color:#becac9}
      .hour-table td:nth-child(3):before{content:"Training"}.hour-table td:nth-child(4):before{content:"Validation"}.hour-table td:nth-child(5):before{content:"Test"}
      .early-delivery-table td:nth-child(3):before{content:"Minutes"}.early-delivery-table td:nth-child(4):before{content:"Quarters"}.early-delivery-table td:nth-child(5):before{content:"6–7 a.m."}
    }
    #index-pairs summary {font-size:15px;padding-block:12px 8px}
    #index-pairs summary strong{float:right}
    #index-pairs details{clear:both}
    #index-pairs i{display:inline-block;background:#3c4c50}
    #index-pairs i.vp-match{background:#a2d5bb}
    #index-pairs i.vp-first{background:#c6aaeb}
    #index-pairs i.vp-history{background:#84afdb}
    #index-pairs i.vp-review{background:#f3ad75}
    #index-pairs .vp-key{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:13px;margin:14px 0}
    #index-pairs .vp-key i{width:9px;height:9px;margin-right:5px}
    #index-pairs .vp-band{display:grid;grid-template-columns:repeat(61,1fr);gap:1px;height:15px;margin-bottom:14px}
    #index-pairs .vp-dates{display:flex;justify-content:space-between}
    .checks summary{padding:12px 0;cursor:pointer}.checks li{margin-bottom:6px}
    @media(max-width:500px){.scope-grid,.matrix tr{grid-template-columns:repeat(2,1fr)}}
    @media(max-width:720px){.study{grid-template-columns:1fr;gap:6px}table{font-size:12px}}
    ${filingEventStyles}
    </style><main><small>THE DAILY CONSENSUS · PRIVATE · CHECKED ${text(when)} ET</small>
    ${renderMonitor(progress, replay, intake, collection, prices, international, filings, japan, archive,rules,releases,prelaunch,delta,confluence,futures,fifteen,hedges,!!provider,!!overseas,!!social,!!additions,morning,revisions,!!turnover,!!priceQueue,!!flows,!!sensitivity && !!additions && additions!=="review",!!settlement,extra,social?.fixed)}
    ${renderRuleProgress(rules)}
    ${receipts?renderIntakeReceipts(receipts):""}
    ${provider ? renderProviderUsage(provider) : ""}
    ${social ? `<h2 id="social-connections">Social connections</h2>
    <p>X post sample · ${text(social.x)} &nbsp; Instagram · ${text(social.instagram)}.</p>
    <details id="x-access"><summary>X public search · ${text(social.xAccess?.label??"No current account check")}</summary>
    ${social.xAccess?`<p>Checked ${text(new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",dateStyle:"medium",timeStyle:"short"}).format(new Date(social.xAccess.checkedAt)))} ET. Check again after 24 hours or an account change.</p>`:""}
    <p>From the web directory, run <code>npm run editorial:x-access</code> to check the app and its
    <a href="https://docs.x.com/x-api/usage/get-usage-credits" rel="noreferrer">usable API credits</a>.
    The check reads no posts and makes no purchase. It cannot confirm search permission or a usable sample.</p>
    <p>Search uses <a href="https://docs.x.com/x-api/getting-started/pricing" rel="noreferrer">separate charges for posts and authors</a>.
    Weekday collection skips direct X searches. The independent source checks below do not use this account.</p></details>
    <details id="instagram"><summary>Instagram weekday access · ${text(social.weekdayInstagram)}</summary>
    <p>Connect an Instagram professional account linked to a Facebook Page. Use
    <a href="https://developers.facebook.com/tools/explorer/" rel="noreferrer">Meta’s Graph API Explorer</a>
    for your own app. The publisher checks the selected profiles before it saves the connection.</p>
    <p>From the web directory, run <code>npm run editorial:connect-instagram</code> in Terminal.
    Enter the access token only at the hidden prompt. Run <code>npm run editorial:pause-instagram</code> to stop weekday reads.</p>
    <p>Without a Meta app, you can use a separate
    <a href="https://docs.zernio.com/guides/connecting-accounts#read-only" rel="noreferrer">Zernio read-only connection</a>.
    Choose Instagram via Facebook Login. Check the
    <a href="https://docs.zernio.com/pricing/social" rel="noreferrer">free allowance</a> first.
    Run <code>npm run editorial:connect-instagram-zernio</code> with a dedicated profile and read key.
    The Mac stores that key in Keychain. This replaces the Instagram connection only after verification.</p>
    <p>Business Discovery reads up to ten recent items per selected professional profile.
    A completed read may contain no investment calls. A private count needs ten distinct authors per subject.
    No captions or accounts appear on this page.</p></details>
    <p>The first text check looks for short, explicit views. The second also reads calls with reasons and needs ten distinct authors with clear views in a complete sample. A match requires ten such authors who also supplied their own tags. The tone check includes descriptions of current moves. Run <code>npm run consensus:check-social-tone</code> for coverage and agreement with authors’ tags on at least ten pairs. None of these measures establish forecast accuracy.</p>
    <table class="matrix stocktwits" aria-label="Private Stocktwits delivery"><thead><tr><th scope="col">ETF</th>${stockFields.map(([,field])=>`<th scope="col">${field}</th>`).join("")}</tr></thead>
    <tbody>${social.stocktwits.map(row=>`<tr><th scope="row">${text(row.fund)}</th>${stockFields.map(([key,field])=>`<td><span aria-hidden="true" class="ticker">${field}</span>${text(row[key])}</td>`).join("")}</tr>`).join("")}</tbody></table>
    ${renderDiscussionCoverage(social.discussion)}
    ${renderFixedCoverage(social.fixed)}
    ${renderFundDelivery(social.bluesky)}
    ${social.stocktwitsCheck ? `<p><strong>Text check across funds</strong> · ${text(social.stocktwitsCheck)}. Each person counts once across all five streams. Market directions stay separate.</p>` : ""}
    ${social.stocktwitsMood ? `<p><strong>General mood vs. self-tags</strong> · ${text(social.stocktwitsMood)}. VADER scores the language in each post. The comparison uses the most common self-tag for that same set of posts.</p>` : ""}
    ${social.stocktwitsFinance ? `<p><strong>Financial language vs. self-tags</strong> · ${text(social.stocktwitsFinance)}.
    ${social.stocktwitsFinance==="Direct comparison available"?"The direct comparison uses the same authors for both methods.":
      "A direct comparison needs ten tagged authors whose posts both methods can score."} An author’s tag describes a view. It gives no evidence of a correct forecast.</p>` : ""}
    ${social.earlierTags ? `<p><strong>Earlier tagged posts</strong> · A separate comparison is available for authors whose latest post had no tag. Only their most recent tagged original enters this check.</p>` : ""}
    ${social.stocktwitsExpiresAt ? `<p>Stocktwits check expires ${text(new Date(social.stocktwitsExpiresAt).toLocaleString("en-US",{timeZone:"America/New_York",dateStyle:"medium",timeStyle:"short"}))} ET.</p>` : ""}` : ""}
    ${social ? renderPlatformCoverage(social.platforms) : ""}
    ${social ? renderPlatformCoverage(social.tradingPlatforms,true) : ""}
    ${social ? renderSocialContinuity(social.continuity) : ""}
    ${social ? renderXToneDelivery(social.xTone) : ""}
    ${social ? renderWsbCoverage(social.wsbCoverage) : ""}
    ${renderXArchive(extra.xArchive??null)}
    ${renderSharedProgress(extra.shared??null)}
    ${renderPriceQueue(priceQueue)}
    ${renderShortReview(extra.shortDay)}
    ${renderWeeklyAdjustments(extra.weeklyCash)}
    ${extra.auctionExits && extra.auctionExits!=="review"?'<p><a href="#auction-exits">Check closing prices for the first 62 editions</a></p>':""}
    ${renderDistributions(distributions)}
    ${renderTechnicalReview(extra.technical)}
    ${renderReturnReview(extra.month??null)}
    ${renderFlowReview(flows)}
    ${renderPairs(extra.pairs??null)}
    ${renderArchivePrices(archive)}
    ${renderExitCheck(extra.auctionExits??null)}
    ${renderContracts(contracts)}
    ${renderPriceComparison(prices)}
    ${renderDownloadCheck(extraPrices)}
    ${renderFifteen(fifteen)}
    ${renderSettlement(settlement)}
    ${renderHolderCheck(extra.holders)}
    ${renderBillReview(extra.bills ?? null)}
    ${renderTxo(extra.txo ?? null)}
    ${renderAttentionCheck(extra.attention)}
    ${renderAdditions(additions,sensitivity)}
    ${renderFedReview(extra.fedReview)}
    ${renderRateReview(extra.treasuryRisk)}
    ${renderIex(extra.iex??null)}
    ${renderOverseas(overseas)}
    ${renderConfluence(confluence)}
    ${renderFutures(futures)}
    ${renderHedges(hedges)}
    ${renderOptionMove(extra.optionMove)}
    ${renderInternationalTest(international)}
    ${renderFilingEvents(extra.filingItems??null)}
    ${renderFilingTest(filings)}
    ${renderOptionRevisions(extra.optionRevisions??null)}
    ${renderTurnover(turnover)}
    ${renderIndexCheck(extra.indexPairs??null)}
    ${renderClosingCross(extra.cross)}
    ${renderDeltaTest(delta)}
    ${renderJapanTest(japan)}
    ${renderPrelaunch(prelaunch)}
    ${renderUpcomingReleases(releases)}
    ${extra.profits?`<section aria-labelledby="profit-comparison">${renderProfitCheck(extra.profits)}</section>`:""}
    ${extra.growth?`<section aria-labelledby="earnings-growth">${renderGrowthCheck(extra.growth)}</section>`:""}
    <h2 id="scores">Daily evidence replay</h2>
    <p>${replay.approvedFundSessions} eligible ETF outcomes. The balance got ${ratio(correct,n)} directions right. Always up got ${ratio(baseline,n)} on the same calls. Ties sit out. Several ETFs can share one date. This retrospective check supplies no training credit.</p>
    <table><thead><tr><th>ETF</th><th>Paired</th><th>Ties</th><th>Correct</th><th>Always up</th></tr></thead><tbody>${scores}</tbody></table>
    ${renderOmission(replay.omission)}
    <h2 id="studies">${progress.readyForReview} of ${progress.cohorts} ETF studies ready for review</h2>
    <p>${new Set(progress.rows.filter(r=>r.registeredAt).map(r=>r.family)).size} families have an independent research study. These comparisons stay separate from the voting rules and cannot activate a vote.</p>
    ${preview ? `<p><strong>${text(preview.matched)} of ${text(preview.rows.length)} source checks matched</strong> for ${text(preview.session ?? "the next open")}. These checks read the saved edition. They cannot enroll a study or add a vote. Enrollment requires a public confirmation on the morning of the open.</p>` : ""}
    ${groups}
    <p>Edition ${text(replay.edition)} · ${text(replay.panelVersion)} · Training prefix only</p></main></html>`;
}

export async function refreshStudyBoard(root: string, pin?: CollectionPin) {
  return (await withTltReport(() => saveStudyBoard(root, pin))).summary;
}

// A successful manual or deployment check can enroll new records. Save the
// board from the same source replay used to report those enrollments.
export async function refreshOpeningBoard(root: string, witness: OpeningWitness) {
  return (await saveStudyBoard(root, undefined, witness)).rules;
}

async function saveStudyBoard(root: string, pin?: CollectionPin, witness?: OpeningWitness) {
  const directory = resolve(root, ".consensus/private-research");
  await durableDirectory(directory, 0o700);
  const progress = await studyReadiness(root);
  const replay = await auditDirectionalPanel(root);
  const preview = await previewStudyInputs(root, progress, replay.edition, replay.asOf);
  const receipts=await readStudyIntakeReceipts(root);
  const currentRules=await dailyRuleBoard(root,replay.edition,replay.asOf);
  if (witness) assertWitnessedBoard(currentRules, witness);
  const priceQueue = await marketParquetDailyPolicy(root)
    .then(p => reviewPrivatePriceQueue(root, replay.asOf, p?.registeredAt ?? null, replay.edition))
    .then(async q => ({ ...q, controls: await prepareArchiveControls(root, q) }))
    .catch(() => "review" as const);
  const {recent,impact}=await openingPriceReview(root,currentRules,priceQueue);
  const rules:TrackedRules={...currentRules,recentOpenings:recent,priceImpact:impact};
  const revisions=await targetRevisionBoard(root,replay.edition,replay.asOf).catch(()=>"review" as const);
  const morning=await morningHourBoard(root,replay.edition,replay.asOf).catch(()=>"review" as const);
  const iex=await privateIex(root);
  const auctionExits=await privateExits(root);
  const archive=await privateArchivePriceStatus(root,replay.asOf).catch(()=>"review" as const);
  const bills=await billReview(root,replay.asOf);
  const profits=await profitCheck(root,replay.asOf);
  const growth=await growthCheck(root);
  const txo=await txoCheck(root).catch(()=>"review" as const);
  const xArchive=await readXArchive(root,replay.asOf);
  const shared=await readSharedProgress(root);
  const pairs=await privatePairs(root,replay.asOf);
  const technical=await technicalReview(root,replay.asOf);
  const month=await privateReturnReview(root,replay.asOf);
  const attention=await attentionCheck(root).catch(()=>"review" as const);
  const holders=await holderCheck(root).catch(()=>"review" as const);
  const settlement=await settlementReview(root).catch(()=>"review" as const);
  const contracts=await compareBankCloses(root,replay.asOf).catch(()=>"review" as const);
  const extraPrices = await preparePriceTables(root, true, false, replay.asOf)
    .catch(error => error instanceof OfflinePriceReplayTimeout ? "timeout" as const : "review" as const);
  const prices=await privatePriceStatus(root,replay.asOf).catch(()=>"review" as const);
  const international = await privateInternationalStatus(root, replay.asOf).catch(() => "review" as const);
  const prelaunch=await privatePrelaunchStatus(root);
  const delta=await privateDeltaStatus(root);
  const indexPairs=await readVolatilityPairs(root,replay.asOf).catch(()=>"review" as const);
  const cross=await privateCrossReview(root);
  const shortDay = await shortReview(root);
  const weeklyCash = await weeklyAdjustments(root);
  const issued=await readStudyArchive(root,replay.edition,replay.asOf);
  const closingAt=await savedClosingCardAt(root,replay.asOf);
  const openingBalance=await readOpeningBalance(root,replay.edition,replay.asOf).catch(()=>({status:"review" as const}));
  const fedReview=await privateFedReview(root);
  const treasuryRisk=await privateRateReview(root,issued);
  const inputBook=inputReceipts(issued, rules);
  const optionRevisions=await archivedOptionUpdates(root,issued).catch(()=>"review" as const);
  const turnover=await privateTurnoverStatus(root);
  const flows=await privateFlowReview(root,replay.asOf);
  const confluence=await privateConfluenceStatus(root);
  const futures=await privateFuturesStatus(root);
  const hedges=await privateHedgeStatus(root);
  const optionMove=await privateOptionMove(root);
  const fifteen=await privateFifteenStatus(root);
  const overseas=await privateOverseasStatus(root);
  const additions=await privateAdditionStatus(root);
  const sensitivity=await privateSensitivityStatus(root);
  const japan=await privateJapanStatus(root).catch(()=>"review" as const);
  const filingItems=await privateFilings(root,replay.monitor.cutoff,replay.asOf);
  const filings=await privateFilingStatus(root).catch(()=>"review" as const);
  const releases=await revenueReleaseStatus(root,replay.asOf).catch(()=>"review" as const);
  const social = await socialStatus(root,replay.asOf);
  const provider = await privateProviderUsage(root,replay.asOf);
  const distributions = priceQueue && priceQueue !== "review"
    ? await latestIssuerDates(root, replay.asOf, priceQueue.distributions).catch(() => "review" as const)
    : null;
  const collection = await privateCollectionStatus(root,replay.edition,replay.asOf,pin,rules);
  const intake = await privateOptionIntake(root,preview.session,replay.monitor.cutoff,replay.asOf);
  await durableJSON(resolve(directory, "study-readiness.json"), { asOf: replay.asOf, ...progress, preview, optionIntake:intake, receipts, rules, morning, revisions, priceQueue, distributions, ...(indexPairs?{indexPairs}:{}), ...(optionRevisions?{optionRevisions}:{}) });
  await durableJSON(resolve(directory, "directional-panel.json"), replay);
  const target = resolve(directory, "study-progress.html");
  const tmp = target + "." + randomUUID() + ".tmp";
  await writeFile(tmp, renderStudyBoard(progress,replay,preview,intake,social,collection,prices,international,filings,japan,archive,receipts,prelaunch,rules,releases,delta,confluence,futures,fifteen,hedges,provider,overseas,additions,morning,revisions,turnover,priceQueue,distributions,flows,extraPrices,sensitivity,contracts,settlement,{indexPairs,shortDay,weeklyCash,cross,closingAt,openingBalance,fedReview,treasuryRisk,iex,auctionExits,filingItems,inputBook,optionRevisions,holders,attention,xArchive,shared,pairs,technical,month,txo,bills,profits,growth,optionMove}), { flag:"wx", mode:0o600 });
  try { await rename(tmp,target); await syncDirectory(directory); }
  finally { await unlink(tmp).catch((e: NodeJS.ErrnoException) => { if (e.code !== "ENOENT") throw e; }); }
  const pending=collection?.status==="pending"?collection.rules:null;
  const summary = { edition: replay.edition, publicationGap: openingGap(rules.target,replay.asOf), scopes: replay.monitor.scopes, optionIntake:intake, studies:progress.studies, cohorts:progress.cohorts, ready:progress.readyForReview,
    opening:rules.delivery && {target:rules.delivery.target,proof:rules.delivery.proof,review:rules.delivery.review,
      needsAttention:rules.delivery.needsAttention,missingPrice:rules.delivery.missingPrice,accepted:rules.delivery.accepted},
    dailyRules:{target:rules.target,comparisons:rules.comparisons,registered:rules.registered,verified:rules.verified,
      eligible:rules.eligible,enrolled:rules.enrolled,ready:rules.ready,needsReview:rules.review,breakdown:rules.breakdown},
    targetRevisions: revisions && (revisions==="review" ? "review" : { session:revisions.session, enrolled:revisions.enrolled, review:revisions.review }),
    morningHour: morning && (morning==="review" ? "review" : { session:morning.session, enrolled:morning.enrolled, review:morning.review,
      delivery: morning.delivery==="review" ? "review" : {session:morning.delivery.session,verified:morning.delivery.verified,
        laterOnly:morning.delivery.laterOnly,review:morning.delivery.review} }),
    issuerDates:issuerSummary(distributions),
    dailyDownload: typeof extraPrices === "string" ? { status: extraPrices } :
      "native" in extraPrices ?
        { status: extraPrices.status, through: extraPrices.through, funds: extraPrices.funds,
          sessions: extraPrices.sessions, review: extraPrices.review } :
      { status: "verified", through: extraPrices.through, funds: extraPrices.byFund.length, sessions: extraPrices.sessions },
    intakeFailures:intakeProblems(receipts), needsReview: (indexPairs==="review"||indexPairs?.status==="conflict"?1:0)+(priceQueue==="review" || distributions==="review" || impact==="review" ? 1 : 0)+rules.review+(revisions==="review"?1:revisions?.review??0)+(morning==="review"?1:(morning?.review??0)+(morning?.delivery==="review"?1:morning?.delivery.review??0))+progress.rows.filter(r => r.stage === "private_evidence_needs_review").length,
    pendingRules:pending?.status==="checked"?{target:pending.target,verified:pending.verified,
      originalFailed:pending.originalFailed,gained:pending.gained,lost:pending.lost,postRegistration:pending.postRegistration,breakdown:pending.breakdown}
      :pending?.status??null,
    collectionLosses:collection?.status==="pending" ? collection.losses : null,
    olderObservations:collection?.status==="pending" ? collection.older : null,
    collection:collection?.status ?? "none", inputTarget:preview.session, inputsMatched:preview.matched, approvedFundSessions:replay.approvedFundSessions, file:target };
  return {summary, rules};
}
