import {germanYieldBalance,regionalBalance} from "./international-balance.ts";
import {FOREIGN_DURATION_ID} from "./foreign-duration-point.ts";
import {INTERNATIONAL_ID,INTERNATIONAL_TREND} from "./international-identity.ts";
import {previousReading} from "./previous-morning.ts";
import {distanceId} from "./analyst-distance.ts";
import {weeklyTargetReading} from "./weekly-targets.ts";
import {translationInputs,validateTranslation} from "./tlt-fx-translation.ts";
import {changeFromOptions} from "./cftc-option-change.ts";
import {checkTechnicalSignals,technicalExpiry} from "./etfiq-technical-panel.ts";
import { disclosureId, validateDisclosureCounts } from "./fund-current-reports.ts";
import { HOUR_PREFIX, HOUR_SOURCE } from "./prior-hour-labels.ts";
import {latestFlow} from "./etf-flow-window.ts";
import {sampleId} from "./analyst-holdings.ts";
import {optionDailyInput,optionMarketAnchor} from "./daily-option-point.ts";
import {nextRuleTarget,dailyRuleWindow} from "./daily-rule-window.ts";
import { dailyRuleBook } from "./daily-rule-book.ts";
import { asIssuedConsensus, asIssuedSignals } from "./as-issued.ts";
import { effectiveStatus, signalScore, ENGINE_VERSION } from "./engines/v2.ts";
import { exchangeSession, hasReviewedCalendar } from "./exchange-calendar.ts";
import { FAMILIES } from "./registry.ts";
import { currentOptionActivity, isPriorExchangeSession } from "./option-activity-clock.ts";
import {chartInputs,issuerCitation,validateChartCurrency} from "./tlt-chart-currency.ts";
import {fxInputSet,validateCurrencyEffect} from "./tlt-currency.ts";
import { newYorkDate } from "./time.ts";
import { INSTRUMENTS, type Family, type Instrument, type Signal, type Snapshot } from "./types.ts";

// Research comparisons only. This module never writes into a Snapshot, invokes a
// fitted model or changes any production vote. A revision needs a new policy ID.
// v2 adds the fixed SPY contrast only when this new source was actually issued.
// No older snapshot has it and no old comparison is replaced or backfilled.
// v3 uses newly issued option and issuer panels only in formerly empty
// cells. Never fill an earlier observation with data from a later issue.
// v4 compares nominal bond retail awards against the 10-year control only
// on editions carrying that new, verified TreasuryDirect packet.
// v5 fills only uncovered fund comparisons on new issues that carry
// publisher-balanced news or the four-fund ratings intervals.
// v6 adds an observed two-sided Fed comparison to previously missing
// events cells on issues with all six same-meeting Kalshi closes.
// v7 adds independently filed IWM issuer results and TLT's fund-level
// income comparison. Neither one may replace a pre-existing observation.
// v8 adds matched 20-year and 30-year Japanese yields for TLT.
// v9 adds primary-dealer forecasts, Treasury buybacks and a matched ECB
// conversion of TLT's one-session return. Each needs new verified evidence.
// v10 permits market turnover when the issue itself included all four
// verified equity profiles and their explicit, reproducible breadth.
// v11 fills a missing IWM or DIA comparison only when the original
// issue also contains the five-company, fund-specific evidence.
// v12 accepts a verified chart window only when the two
// standard sources are absent. It cannot substitute for a daily trial.
// v13 compares original 8-K filing counts only where no qualifying fund
// article sample exists. This change in activity never enters a tone trial.
// v14 compares the signs of eight TLT chart returns only when the
// primary auction is absent. It never supplies the registered trial.
// v15 uses the prior indicator balance only when every regular-session comparison is absent.
// v16 adds a current leveraged futures-options comparison on otherwise uncovered issues.
// v17 separates the ECB currency multiplier from a fund price change.
// v18 checks two witnessed archives for a weekly equity analyst comparison only in gaps.
// v19 permits three already published hours from the prior session only in a gap.
// v20 compares German long yields or four overseas regions only when the
// primary international observation is absent. No earlier reading changes.
// v21 admits the issued company comparison only after the existing analyst sources.
export const PANEL_VERSION = "daily-evidence-balance-v21";
export type PanelScore = -1 | 0 | 1 | null;
export type PanelRow = {
  id: Family;
  label: string;
  score: PanelScore;
  kind: "observed" | "issued" | "pending";
  rule: string;
  reason: string;
  sources: { id: string; title: string; observed: string; url: string; attribution: string }[];
};
type Comparison = Pick<PanelRow,"rule"|"reason"|"sources"|"kind"|"score">;
const sign = (n: number): -1 | 0 | 1 => n > 0 ? 1 : n < 0 ? -1 : 0;
const format = (n: number, digits = 2) => n.toLocaleString("en-US", { maximumFractionDigits: digits });
const symbols = { SPY:"13874A", QQQ:"209742", IWM:"239742", DIA:"124603" } as const;
const pending = (reason: string): Comparison => ({ score:null, kind:"pending", rule:"unavailable", reason, sources:[] });
const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const metric = (s: Signal, label: string) => s.metrics.find(m => m.label === label)?.value;
const source = (s: Signal) => ({ id:s.id, title:s.title, observed:s.source.observedAt!, url:s.source.url, attribution:s.source.attribution });
function measured(rule: string, n: number, reason: string, ...signals: Signal[]): Comparison {
  if (!finite(n) || !signals.length) return pending("The required figures are incomplete.");
  return { rule, score:sign(n), reason, kind:"observed", sources:signals.map(source) };
}

function known(s: Signal, at: string) {
  const t = Date.parse(at), p = s.source;
  return effectiveStatus(s,at) === "available" && !!p.sha256 &&
    !/^(?:fred|alfred)\.stlouisfed\.org$/.test(new URL(p.url).hostname) &&
    [p.retrievedAt,p.observedAt,...[p.releasedAt,p.vintageAt,p.approvedAt].filter(v=>v!=null)]
      .every(d => !!d && Date.parse(d) <= t) &&
    s.series.every(point => finite(point.value) && Date.parse(point.date) <= t) &&
    s.metrics.every(m => finite(m.value) && Date.parse(m.date) <= t);
}

// Expects a publisher-verified edition. Only observations inside the original
// instrument scope and cutoff participate, even when replaying an older edition.
export function directionalPanel(snapshot: Snapshot, instrument: Instrument, entryAt?: string): PanelRow[] {
  if ((entryAt !== undefined && !(Date.parse(entryAt) > Date.parse(snapshot.issuedAt))) ||
      (snapshot.engineVersion !== ENGINE_VERSION && !dailyRuleBook.includes(snapshot.engineVersion)) || !INSTRUMENTS.includes(instrument) ||
      !(Date.parse(snapshot.cutoff) <= Date.parse(snapshot.issuedAt))) throw Error("Unsupported panel edition or scope");
  const at = snapshot.cutoff;
  const market = instrument === "MARKET", bond = instrument === "TLT";
  const scoped = asIssuedSignals(snapshot,instrument,"daily").filter(s => s.instruments.includes(instrument) && known(s,at));
  const index = new Map(scoped.map(s => [s.id,s]));
  if (index.size !== scoped.length) throw Error("Duplicate panel input");
  const issued = asIssuedConsensus(snapshot,instrument,"daily");
  function evaluate(id: Family): Comparison {
    const read = (key: string) => index.get(key)?.family === id ? index.get(key) : undefined;
    const signals = scoped.filter(r => r.family === id);
    const live = issued.families.find(f => f.id === id);
    if (!live) throw Error("Missing archived family");
    if (id === "social") return pending("Social samples expire separately and stay outside the archived balance.");
    if (live.score !== null) {
      const members = signals.filter(s => signalScore(s,instrument,"daily") !== null);
      if (!members.length || !finite(live.score) ||
          Math.abs(members.reduce((sum,s) => sum + signalScore(s,instrument,"daily")!,0)/members.length - live.score) > 1e-12)
        return pending("Unable to reproduce the published inputs for this scope.");
      return { ...measured("daily-prior", Math.abs(live.score) <= 0.1 ? 0 : live.score,
        "Published daily score " + format(live.score,4) + ". Scores from −0.10 to +0.10 are neutral.", ...members), kind:"issued" };
    }
    switch (id) {
      case "retail": {
        if (bond) {
          const s = read("treasury-retail-bond-allotments");
          const values=s?.metrics.slice(0,4).map(m=>m.unit==="bp" && finite(m.value) ? Math.round(m.value*100) : NaN);
          if (s && values?.length===4 && values.every(v=>Number.isSafeInteger(v) && v>=0 && v<1000000) &&
              (!entryAt || effectiveStatus(s,entryAt)==="available")) {
            const difference=values[0]-values[1]-(values[2]-values[3]);
            return measured("treasury-retail-relative",difference,s.summary+
              " The 30-year change minus the 10-year change was "+format(difference/100)+
              " bp. A larger increase in the long-bond share counts positively.",s);
          }
          return pending("Needs comparable 30-year and 10-year retail awards from the Treasury.");
        }
        const s = read("nyfed-sce-stock-outlook");
        const n = s && metric(s, "Reported monthly change");
        return s && finite(n) ? measured("household-outlook-change",n,
          "Households’ probability of higher stock prices in one year changed by " + format(n) + " percentage points in the latest survey month.",s)
          : pending("Requires a reported monthly change in the household stock outlook.");
      }
      case "institutions": {
        if (instrument === "TLT") {
          const s = read("nyfed-dealer-long-treasury-positions");
          const delta = s && metric(s,"Weekly change in net dealer positions");
          return s && finite(delta) ? measured("dealer-inventory",-delta,
            "Long Treasury dealer inventory changed by " + format(delta) + " million dollars. The study treats rising inventory as pressure.",s)
            : pending("Requires the weekly long Treasury dealer inventory change.");
        }
        const codes = instrument === "MARKET" ? Object.values(symbols) : [symbols[instrument]];
        const rows: Signal[] = [], moves: number[] = [];
        for (const code of codes) {
          const s = read("cftc-" + code + "-asset"), a = s?.series.at(-2), b = s?.series.at(-1);
          if (!s || !a || !b || Date.parse(b.date)-Date.parse(a.date)!==604800000 ||
              b.date!==s.source.observedAt?.slice(0,10) || (rows.length && rows[0].source.observedAt!==s.source.observedAt))
            return pending("Requires consecutive, aligned weekly CFTC asset manager reports.");
          rows.push(s); moves.push(sign(b.value-a.value));
        }
        return measured("cftc-manager-breadth",moves.reduce<number>((n,m)=>n+m,0),
          "Asset manager net positioning as a share of open interest rose in " + moves.filter(n=>n>0).length +
          " and fell in " + moves.filter(n=>n<0).length + " of " + rows.length + " futures markets from the previous week.",...rows);
      }
      case "options": {
        const s = read("market-history-iv-spx-term"), n = s?.series.at(-1)?.value;
        if (s && finite(n) && [-1,0,1].includes(n)) return measured("spx-term-band",-n,
          "Nine-day implied volatility was " + (n === 0 ? "within 5% of" : n > 0 ? "more than 5% above" : "more than 5% below") +
          " three-month volatility. Higher near-term risk counts negatively.",s);
        const breadth=market?read(optionMarketAnchor):undefined;
        if(breadth && breadth.metrics.length===3 && breadth.series.length===1){
          const target=nextRuleTarget(snapshot.issuedAt);
          const window=target && dailyRuleWindow(target);
          if(window && (!entryAt || entryAt===window.target.openAt)){
            const issuedProfiles={...snapshot,signals:snapshot.signals.filter(r=>r.id!==optionMarketAnchor)};
            const verified=optionDailyInput(issuedProfiles,"MARKET",window.prior.session,window.target.openAt);
            if(verified && breadth.source.observedAt===verified.sourceDate &&
               breadth.source.retrievedAt===verified.observedThrough){
              const ranks=verified.inputs.map(key=>snapshot.signals.find(r=>r.id===key)!.metrics[0].value);
              const counts=[1,-1,0].map(k=>ranks.filter(r=>Math.sign(3-r)===k).length);
              const delta=counts[0]-counts[1];
              if(breadth.metrics.every((m,i)=>m.value===counts[i] && m.date===verified.sourceDate && m.unit==="ETFs") &&
                 breadth.series[0].date===verified.sourceDate && breadth.series[0].value===delta &&
                 verified.candidate===sign(delta))
                return measured("equity-option-turnover",delta,
                  "Relative put trading was low in "+counts[0]+" of four equity funds, high in "+counts[1]+
                  " and near the middle in "+counts[2]+". Low put trading counts positively. Trade intent is unknown.",breadth);
            }
          }
        }
        const sample=snapshot.optionActivity;
        const pair=sample?.rows.find(p=>p.symbol===instrument);
        if (sample && pair?.status==="observed" && currentOptionActivity(sample.session,at,sample.method) &&
            (!entryAt || currentOptionActivity(sample.session,entryAt,sample.method)) && pair.capturedAt <= at &&
            finite(pair.putPercent) && pair.putPercent >= 0 && pair.putPercent <= 100)
          return { rule:"matched-options-volume", score:sign(50-pair.putPercent), kind:"observed",
            reason:"Puts accounted for " + pair.putPercent + "% of volume in one matched pair. Call-heavy volume counts positively. Buyer intent is unknown.",
            sources:[{id:"opra-"+instrument,title:instrument+" matched options",observed:sample.session,url:sample.source,attribution:"Market History · matched OPRA volume, calculated by The Daily Consensus."}] };
        const window=read("etf-option-profile-"+instrument.toLowerCase()), point=window?.series.at(-1);
        if (!market && window && point && Number.isSafeInteger(point.value) && point.value>=1 && point.value<=5 &&
            isPriorExchangeSession(point.date,at) &&
            (!entryAt || isPriorExchangeSession(point.date,entryAt)))
          return measured("relative-option-turnover",3-point.value,
            "Put trading relative to open interest ranked in band "+point.value+" of 5. The lower two bands favor calls and the upper two favor puts. Trade intent is unknown.",window);
        const matched=sample&&pair?.status==="observed"&&currentOptionActivity(sample.session,at,sample.method);
        if(!s&&!breadth&&!matched&&!window){
          const backup=changeFromOptions(snapshot,instrument,entryAt);
          if(backup && backup.inputs.every(v=>index.has(v.id)&&(!entryAt||known(v,entryAt))))
            return measured("leveraged-futures-options",backup.delta,backup.reason,...backup.inputs);
        }
        return pending("No current term spread, matched option pair or fund turnover comparison.");
      }
      case "technicals":
      case "premarket": {
        const early = id === "premarket";
        const session = read("mh-session-" + (early ? "premarket-" : "regular-") + instrument);
        const s = session ?? read(early ? "firstrate-premarket-" + (market ? "equity-breadth" : instrument)
          : "firstrate-technical-" + instrument);
        if (s && market) {
          const up = metric(s,"Advancing") ?? metric(s,"Advancing ETFs");
          const down = metric(s,"Declining") ?? metric(s,"Declining ETFs");
          const flat = metric(s,"Flat") ?? metric(s,"Flat at reported precision") ?? metric(s,"Unchanged ETFs");
          if (finite(up) && finite(down) && finite(flat) && up+down+flat===4 &&
              [up,down,flat].every(v=>Number.isInteger(v) && v>=0))
            return measured(early ? "premarket-breadth" : session ? "regular-breadth" : "closing-breadth",up-down,
              up + " equity ETFs advanced and " + down + " declined " + (early ? "in the preceding premarket." :
                session ? "from open to close." : "from the previous close."),s);
        }
        if (s && !market) {
          const n=metric(s,early ? "Premarket change" : session ? "Regular-session direction" : "Regular-session change");
          if (finite(n) && (early || !session || [-1,0,1].includes(n))) return measured(early ? "prior-premarket" : "prior-regular",n,
            early ? "The previous premarket move was " + format(n) + "%." :
              "The fund closed " + (n===0 ? "level with" : n>0 ? "above" : "below") + " its regular-session open.",s);
        }
        // An invalid primary reading never triggers a search for a different sign.
        const chart=!s && read(HOUR_PREFIX+(early?"before-":"regular-")+instrument);
        if (chart && chart.source.url===HOUR_SOURCE) {
          const slots=metric(chart,"Reported intervals");
          const count=market?4:1;
          const usable=!early || (finite(slots) && Number.isInteger(slots) && slots>=8*count && slots<=22*count);
          const period=early ? "4–9:30 a.m. ET" : "the full regular session";
          const provenance=early ? " The chart reported "+slots+" of "+(22*count)+" quarter-hours. Flat uses 0.1% precision."
            : " Each fund has all 26 quarter-hours.";
          const rule=early?"chart-prior-premarket":"chart-prior-regular";
          if (usable && market) {
            const up=metric(chart,"Advancing"), flat=metric(chart,"Flat"), down=metric(chart,"Declining");
            if (finite(up) && finite(flat) && finite(down) && up+down+flat===4 &&
                [up,flat,down].every(v=>Number.isInteger(v) && v>=0))
              return measured(rule,up-down,up+" equity funds rose and "+down+" fell over "+period+"."+provenance,chart);
          }
          const direction=metric(chart,"Window direction");
          if (usable && !market && finite(direction) && [-1,0,1].includes(direction))
            return measured(rule,direction,"The fund "+(direction===0?"was flat":direction>0?"rose":"fell")+
              " over "+period+"."+provenance,chart);
        }
        if(early && !s && !chart){
          const earlier=previousReading(snapshot,instrument,entryAt);
          if(earlier)return earlier;
        }
        if(!early && !s && !chart){
          const technical=read("etfiq-technical-"+instrument);
          if(technical){
            checkTechnicalSignals(snapshot.signals,at,snapshot.issuedAt);
            const point=technical.series[0];
            if(!entryAt || (entryAt<technicalExpiry(point.date) && isPriorExchangeSession(point.date,entryAt)))
              return measured("etfiq-indicator-balance",point.value,technical.summary+
                (market?" Each equity ETF contributes at most one reading.":" The 17 indicators share price history.")+
                " This compares indicators, independently of the open-to-close test.",technical);
          }
        }
        return pending(early ? "Needs a verified previous premarket window." : "Needs a verified completed session.");
      }
      case "events": {
        const core=read("pmp-core-cpi-yoy");
        const info=core?.eventOdds;
        const entry=entryAt && hasReviewedCalendar(newYorkDate(entryAt)) && exchangeSession(newYorkDate(entryAt));
        if (instrument==="SPY" && core && info?.method==="pmp-core-price-v1" && info.volume24h>0 &&
            finite(info.probability) && info.probability>=0 && info.probability<=1 &&
            (!entryAt || (entry && entry.openAt===entryAt && entry.closeAt<info.anchor.nextRelease && effectiveStatus(core,entryAt)==="available"))) {
          const above=100*info.probability;
          return measured("core-cpi-acceleration",50-above,
            "Kalshi priced a "+format(above,4)+"% chance that annual core CPI exceeds the previous "+info.anchor.threshold.toFixed(1)+
            "% reading. Odds below 50% count positively in this SPY comparison.",core);
        }
        const auction=read("treasury-competitive-auction-results");
        const gap=auction && metric(auction,"High minus median accepted yield");
        const prior=auction && metric(auction,"Median yield gap at previous three auctions");
        if (bond && auction && finite(gap) && finite(prior)) return measured("auction-dispersion",prior-gap,
          "The auction yield spread was " + format(gap) + " bp against " + format(prior) + " bp for prior auctions. A wider gap counts negatively.",auction);
        const policy=read("pmp-fed-decision"), pair=policy?.eventOdds;
        const move=policy && metric(policy,"Change in 25 bp cut minus hike");
        if (!market && instrument!=="SPY" && policy && pair?.method==="pmp-fed-decision-v2" &&
            finite(move) && Math.abs(move)<=200 && policy.source.observedAt &&
            isPriorExchangeSession(policy.source.observedAt,at) && (!entryAt ||
              (entry && entry.openAt===entryAt && newYorkDate(entryAt)<pair.meeting &&
               isPriorExchangeSession(policy.source.observedAt,entryAt) && known(policy,entryAt))))
          return measured("fed-quarter-point-spread",move,
            "For the "+pair.meeting+" Fed decision, the price of a quarter-point cut minus a hike changed by "+
            format(move,4)+" percentage points. A shift toward a cut counts positively. Larger moves are excluded.",policy);
        const desk=read("nyfed-desk-year-end-policy-expectations");
        const effr=index.get("fred-EFFR"), rate=effr?.series.at(-1)?.value;
        if (market && desk && effr && finite(rate)) {
          const bands=desk.metrics.filter(m=>m.unit==="% probability");
          if (bands.length===10 && Math.abs(bands.reduce((n,b)=>n+b.value,0)-100)<=3) {
            const modal = bands.filter(m=>m.value===Math.max(...bands.map(b=>b.value)));
            const range = modal.length===1 && /^Year-end policy midpoint (\d+\.\d+) - (\d+\.\d+)%$/.exec(modal[0].label);
            if (range && +range[1]<+range[2]) {
              const n=rate>+range[2] ? 1 : rate<+range[1] ? -1 : 0;
              return measured("year-end-range",n,"The most likely year-end target midpoint range was " + range[1]+"–"+range[2]+
                "%. The effective rate of "+format(rate)+"% is a reference. Lower expected rates count positively.",desk,effr);
            }
          }
        }
        return pending("An event date alone carries no direction. Needs measured auction or rate expectations.");
      }
      case "analysts": {
        if(bond){
          const dealers=read("treasury-dealer-supply-expectations"),revision=dealers?.series.at(-1)?.value;
          const target=dealers?.metrics[7]?.value;
          if(dealers && finite(revision) && finite(target) && newYorkDate(entryAt??at)<target+"-09-30" &&
             (!entryAt || known(dealers,entryAt)))
            return measured("dealer-supply-revisions",-revision,dealers.summary+
              " Smaller expected auctions count positively because they would reduce new supply. These estimates can change.",dealers);
          return pending("Requires two Treasury surveys for the same future fiscal year and all four long-bond categories.");
        }
        const targets=read("issuer-price-target-breadth"), point=targets?.series.at(-1);
        if ((instrument==="SPY" || instrument==="QQQ") && targets && point && finite(point.value) && Math.abs(point.value)<=100 &&
            isPriorExchangeSession(point.date,at) &&
            (!entryAt || isPriorExchangeSession(point.date,entryAt)))
          return measured("issuer-target-breadth",point.value,targets.summary+
            " The comparison follows the majority of target changes in these shared holdings.",targets);
        const fund=read("etf-analyst-range-"+instrument.toLowerCase()), distance=fund?.series.at(-1);
        if (!market && fund && distance && finite(distance.value) && Math.abs(distance.value)<=200 &&
            newYorkDate(at)===distance.date && (!entryAt || known(fund,entryAt)))
          return measured("holdings-ratings-range",distance.value,fund.summary+
            " Only a gap that survives the full range of missing ratings counts. Overlap is neutral.",fund);
        if(instrument==="DIA" || instrument==="IWM"){
          const sample=read(sampleId(instrument)), revision=sample?.series.at(-1);
          if(sample && revision && finite(revision.value) && Math.abs(revision.value)<=100 &&
              isPriorExchangeSession(revision.date,at) &&
              (!entryAt || known(sample,entryAt) && isPriorExchangeSession(revision.date,entryAt)))
            return measured("sampled-target-breadth",revision.value,sample.summary+
              " A larger number of increases than decreases counts positively.",sample);
        }
        const weekly=weeklyTargetReading(snapshot,instrument,entryAt);
        if (weekly) return weekly;
        if (!market && !targets && !fund && !((instrument==="IWM" || instrument==="DIA") && read(sampleId(instrument)))) {
          const reports = read(distanceId(instrument));
          const delta = reports?.series.at(-1)?.value;
          if (reports && finite(delta) && (!entryAt || known(reports,entryAt)))
            return measured("matched-target-distance",delta,reports.summary+
              " The comparison tracks changes in target-to-close ratios, with one count per company.",reports);
        }
        const s=read("quantisnow-monthly-ratings"), latest=s?.series.at(-1);
        return market && s && latest && latest.date.slice(0,7)<newYorkDate(at).slice(0,7) && latest.value>=0 && latest.value<=100 ?
          measured("ratings-breadth",latest.value-50,format(latest.value)+"% of upgrades and downgrades in " + latest.date.slice(0,7) + " were upgrades. Above half counts positively.",s)
          : pending("Requires completed monthly ratings in this scope. Broad ratings cannot stand in for ETF coverage.");
      }
      case "news": {
        if (bond) {
          const s=read("bls-payroll-revision-news"), revision=s?.series.at(-1)?.value;
          if (s && finite(revision)) return measured("payroll-revisions",-revision,
            "Payroll estimates changed by " + format(revision) + " jobs across two months. Downward revisions count positively for bonds.",s);
        }
        const fund=read("etf-news-tone-"+instrument.toLowerCase()), point=fund?.series.at(-1);
        if (!market && fund && point && finite(point.value) && Math.abs(point.value)<=100 &&
            isPriorExchangeSession(point.date,at) && (!entryAt || (known(fund,entryAt) && isPriorExchangeSession(point.date,entryAt))))
          return measured("fund-news-tone",point.value,fund.summary+" Each publication site gets equal weight.",fund);
        if (!market && !bond) {
          const reports = read(disclosureId(instrument));
          if (reports && (!entryAt || (known(reports,entryAt) && isPriorExchangeSession(reports.series.at(-1)?.date ?? "",entryAt)))) {
            validateDisclosureCounts([reports],at,snapshot.issuedAt);
            return measured("fund-current-reports",reports.series[1].value - reports.series[0].value,reports.summary +
              " The sign measures the change in reporting activity. " + reports.limitation,reports);
          }
        }
        const s=read("gdelt-finance-news");
        const tone=s && metric(s,"Publisher-balanced tone"), publishers=s && metric(s,"Publishers represented");
        // The registered time sample cannot take the place of an empty batch with an earlier one.
        if (market && !snapshot.news?.lookback && s && finite(tone) && finite(publishers) && publishers>0 && snapshot.news?.publishers===publishers &&
            snapshot.news.batchAt===s.source.observedAt && snapshot.news.meanTone===tone)
          return measured("financial-news-tone",tone,"Mean financial news tone was " + format(tone) +
            " across " + publishers + (publishers===1 ? " publisher. This is a single-source sample." : " publishers, weighted equally."),s);
        return pending("No qualifying news measurement for this scope.");
      }
      case "earnings": {
        const fund=read("tlt-fund-income"), gap=fund?.series.at(-1)?.value;
        if (bond && fund && finite(gap) && (!entryAt || known(fund,entryAt)))
          return measured("fund-income-coverage",gap,fund.summary+" This compares income with payouts only.",fund);
        if (instrument==="IWM") {
          const pair=signals.filter(s=>/^iwm-software-revenue-(frog|qlys)$/.test(s.id));
          if (pair.length===2 && pair.every(s=>!entryAt || known(s,entryAt))) {
            const gaps=pair.map(s=>s.series.at(-1)?.value), weights=pair.map(s=>metric(s,"IWM weight"));
            if (gaps.every(finite) && weights.every(finite)) {
              const total=weights.reduce((a,b)=>a+b,0);
              const direction=gaps.reduce((n,v)=>n+sign(v),0);
              return measured("small-company-guidance",direction,pair.map(s=>s.summary).join(" ")+
                " Together these software companies accounted for "+format(total)+"% of IWM. The comparison covers only those two holdings.",...pair);
            }
          }
        }
        const rows=signals.filter(s=>/^sec-issuer-guidance-(amd|nvda)$/.test(s.id) && s.issuerGuidance);
        const moves:number[]=[];
        for (const s of rows) {
          const lo=metric(s,"Original guidance low"), hi=metric(s,"Original guidance high"), value=metric(s,"Filed quarterly revenue");
          if (!finite(lo) || !finite(hi) || !finite(value) || !(lo>0 && hi>lo && value>0)) return pending("Incomplete original guidance range.");
          moves.push(value>hi ? 1 : value<lo ? -1 : 0);
        }
        return moves.length ? measured("guidance-breadth",moves.reduce((n,v)=>n+v,0),
          "Filed revenue was above guidance for " + moves.filter(n=>n>0).length + ", below for " + moves.filter(n=>n<0).length +
          " and in range for " + moves.filter(n=>n===0).length + " of the covered issuers.",...rows) :
          pending("Requires filed revenue matched to original guidance for this scope.");
      }
      case "international": {
        const yields=read("japan-20-30-year-yields"), avg=yields?.series.at(-1)?.value;
        if (bond && yields && finite(avg) && (!entryAt || known(yields,entryAt)))
          return measured("long-japan-rates",-avg,yields.summary+
            " The average move was "+format(avg)+" bp. Falling long yields count positively in this international comparison.",yields);
        const spread=read("taiwan-semiconductor-relative"), relative=spread && metric(spread,"Semiconductor minus TAIEX");
        if (instrument==="QQQ" && spread && finite(relative)) return measured("twse-relative",relative,
          "Taiwan semiconductors moved " + format(relative) + " percentage points relative to the broad index.",spread);
        const s=read("twse-taiex-return"), n=s && metric(s,"Observed-session change");
        if (!bond && s && finite(n)) return measured("taiex-total-return",n,
          "Taiwan’s total-return index changed by " + format(n) + "% in its latest session.",s);
        // A present but unverified primary cannot open an alternate route.
        const primary = snapshot.signals.some(r => r.status === "available" && effectiveStatus(r,at) !== "stale" &&
          (bond ? r.id==="japan-20-30-year-yields" : r.id==="twse-taiex-return" ||
            (instrument==="QQQ" && r.id==="taiwan-semiconductor-relative")));
        if (bond && !primary) {
          const german=read(FOREIGN_DURATION_ID);
          const score=german && germanYieldBalance(snapshot,entryAt);
          if (german && finite(score)) return measured("german-long-yields",score,german.summary +
            " Lower long yields count positively in this comparison. " + german.limitation,german);
        } else if (!bond && !primary) {
          const basket=read(INTERNATIONAL_ID) ?? read(INTERNATIONAL_TREND);
          const counts=basket && regionalBalance(snapshot,basket,entryAt);
          if (basket && counts) return measured(counts.trend?"regional-indicators":"regional-returns",counts.net,
            basket.summary+" The balance counts Europe, the Pacific, emerging markets and Canada once each. " +
            "VXUS is shown separately because these regions overlap its holdings.",basket);
        }
        return pending("No eligible international comparison for this scope.");
      }
      case "fx": {
        const effect=snapshot.tltCurrencyEffect;
        if(bond && effect && isPriorExchangeSession(effect.through,at) &&
           (!entryAt || isPriorExchangeSession(effect.through,entryAt))){
          validateCurrencyEffect(snapshot);
          const inputs=fxInputSet(snapshot.signals);
          if(inputs.every(s=>index.has(s.id) && (!entryAt || known(s,entryAt))))
            return measured("tlt-unhedged-currencies",effect.medianPoints,
              "Currency conversion helped in "+effect.helped+" of seven currencies and hurt in "+effect.hurt+
              " from "+effect.from+" to "+effect.through+". The median effect on TLT’s unhedged return was "+
              format(effect.medianPoints,3)+" percentage points. This estimate uses earlier ECB fixes and a rounded dividend-adjusted closing return. It measures currency exposure only.",
              ...inputs);
        }
        const check=snapshot.tltChartCurrency;
        if(bond && check && isPriorExchangeSession(check.through,at) &&
           (!entryAt || isPriorExchangeSession(check.through,entryAt))){
          validateChartCurrency(snapshot);
          const refs=chartInputs(snapshot);
          if(refs.every(s=>index.has(s.id) && (!entryAt || known(s,entryAt))) &&
             (!entryAt || (check.issuerAt<=entryAt && check.verifiedAt<=entryAt))){
            const flat=7-check.advances-check.declines;
            // Compare each three-way direction with the USD direction.
            // A gain in all eight currencies is neutral currency evidence.
            const higher=check.dollarDirection>0?0:check.advances+(check.dollarDirection<0?flat:0);
            const lower=check.dollarDirection<0?0:check.declines+(check.dollarDirection>0?flat:0);
            const dollar=check.dollarDirection>0?"rose":check.dollarDirection<0?"fell":"was flat";
            const shift=higher===0 && lower===0 ? "The direction was the same in all seven other currencies." :
              "After conversion, TLT rose in "+check.advances+" currencies, fell in "+check.declines+" and was flat in "+flat+
              ". Conversion improved the direction in "+higher+" of the seven and weakened it in "+lower+".";
            const result=measured("tlt-chart-currency",higher-lower,
              "TLT "+dollar+" in dollars from "+check.from+" to "+check.through+". "+shift+
              " We compare the last regular trades from two full sessions on a SentiSense chart at one-basis-point precision. The ECB fixes precede the US closes. iShares showed no intervening distribution.",...refs);
            return {...result,sources:[...result.sources,issuerCitation(check)]};
          }
        }
        const dollar=snapshot.tltFxTranslation;
        if(bond && dollar && isPriorExchangeSession(dollar.through,at) &&
            (!entryAt || isPriorExchangeSession(dollar.through,entryAt))){
          validateTranslation(snapshot);
          const inputs=translationInputs(snapshot);
          if(inputs.every(s=>index.has(s.id)&&(!entryAt||known(s,entryAt))))
            return measured("tlt-usd-translation",dollar.medianPercent,
              "From "+dollar.from+" to "+dollar.through+", one US dollar gained value in "+dollar.stronger+
              " of seven currencies and lost value in "+dollar.weaker+". The median change was "+format(dollar.medianPercent,4)+
              "%. We calculated the currency component for an unhedged holder from ECB reference rates. This excludes TLT’s own return.",...inputs);
        }
        return pending("Requires all seven ECB reference rates on the same two full sessions as the TLT closing comparison.");
      }
      case "liquidity": {
        const s=read("treasury-20-30-year-buybacks"),change=s?.series.at(-1)?.value;
        return bond && s && finite(change) ? measured("treasury-buyback-acceptance",change,
          s.summary+" A larger share accepted counts positively. More offers can lower the share even at an unchanged limit.",s) :
          pending("Requires two settled Treasury buybacks with the same cap and verified final results for each issue.");
      }
      case "capital": {
        const row=read("etfiq-flow-"+instrument);
        const s=row && latestFlow(row), n=s && known(s,at) && metric(s,"Net creations / redemptions");
        return s && finite(n) ? measured("net-creations",n,"ETFIQ measured " + format(n/1e6) +
          " million dollars in net creations. Redemptions count negatively. Flows do not identify buyers.",s) :
          pending("Needs a dated ETFIQ net flow measurement.");
      }
      default: return pending("No applicable published rule for this instrument.");
    }
  }
  return FAMILIES.map(({id,label})=>({id,label,...evaluate(id)}));
}

export function panelBalance(rows: readonly PanelRow[]) {
  if (rows.length !== FAMILIES.length || FAMILIES.some(({id})=>rows.filter(r=>r.id===id).length!==1) ||
      rows.some(r=>![null,-1,0,1].includes(r.score) || (r.id==="social" && r.score!==null)))
    throw Error("Invalid family balance");
  const positive=rows.filter(r=>r.score===1).length, negative=rows.filter(r=>r.score===-1).length;
  const neutral=rows.filter(r=>r.score===0).length, measured=positive+negative+neutral;
  return { positive,negative,neutral,measured,pending:rows.length-measured,net:measured ? positive-negative : null };
}
