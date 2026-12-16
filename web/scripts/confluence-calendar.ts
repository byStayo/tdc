import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { economicInputs, lockedBytes, policyHash, previousPoint, sha, sourceHashes } from "../lib/consensus/confluence-inputs.ts";
import { extendedResearchSession } from "../lib/consensus/extended-research-calendar.ts";
import { domesticFunding, fundingClock, fundingDates, fundingTuples } from "../lib/consensus/funding-dispersion.ts";
import { readFundingSources } from "../lib/consensus/funding-dispersion-source.ts";
import { digest } from "../lib/consensus/history.ts";
import { internationalDates } from "../lib/consensus/international-equity-history.ts";
import { isFullKibotSession } from "../lib/consensus/kibot.ts";
import { NYFED_SCE_ATTRIBUTION } from "../lib/consensus/nyfed-stock-outlook.ts";
import { boundary, controlHash } from "../lib/consensus/prelaunch-domestic-prices.ts";
import { RANGE_FUNDS } from "../lib/consensus/regular-session-range.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";
import { newYorkTimestamp } from "../lib/consensus/time.ts";
import { optionPositionTargets, pairedOptionReports } from "./research-cftc-option-positioning.ts";
import { meetingEnds } from "./research-fomc-eve.ts";

export const calendarHash = "b6910cd54c0d70a19dfaf691741592889fd047cf1437f5fc45d57f6d80a3ac96";
export const method = "prelaunch-confluence-12-v1";
const contracts = { SPY:"13874A", QQQ:"209742", IWM:"239742", DIA:"124603", TLT:"020601" };
const dayMs = 86_400_000;

export function secondYearEnds(html: string) {
  const schedule = html.split("For 2026:</p>")[1]?.split("</ul>")[0];
  if (!schedule) throw Error("Missing second calendar in advance FOMC release");
  const dates = [...schedule.matchAll(/<li>([A-Za-z]+), ([A-Za-z]+ \d+), and ([A-Za-z]+), ([A-Za-z]+ \d+)<\/li>/g)];
  if (dates.length !== 8) throw Error("Expected eight 2026 decisions");
  const label = new Intl.DateTimeFormat("en-US", {weekday:"long",month:"long",day:"numeric",timeZone:"UTC"});
  const ends = dates.map(([,wd1,d1,wd2,d2]) => {
    const a = new Date(d1+", 2026 12:00:00 GMT"), b = new Date(d2+", 2026 12:00:00 GMT");
    if (b.getTime()-a.getTime() !== dayMs || label.format(a) !== wd1+", "+d1 || label.format(b) !== wd2+", "+d2)
      throw Error("Inconsistent 2026 FOMC weekdays");
    return b.toISOString().slice(0,10);
  });
  if (ends.some((d,i) => i && ends[i-1] >= d)) throw Error("Repeated decision");
  return ends;
}

async function scheduledDecisions(root:string) {
  const folder = join(root,".consensus/private-spy-fomc-eve/sources");
  const schedules = [];
  for (const [i, id] of ["20230623a","20240809a"].entries()) {
    const year = 2024+i;
    const input = join(folder,"schedule-"+year);
    const meta = await readResearchReceipt<{url:string;sha256:string}>(input+".json");
    if (meta?.url !== "https://www.federalreserve.gov/newsevents/pressreleases/monetary"+id+".htm" ||
        meta.sha256 !== sourceHashes.fed[i]) throw Error("Wrong FOMC vintage");
    const html = (await lockedBytes(input+".html",meta.sha256)).toString();
    schedules.push(...meetingEnds(html,year,id));
    if (i===1) schedules.push(...secondYearEnds(html));
  }
  return new Set(schedules);
}

async function positioning(root:string) {
  const doc = await readResearchReceipt<{source:string;sha256:string;url:string}>(
    join(root,".consensus/private-cftc-options/cftc-tff-options-history-v1.json"));
  if (doc?.sha256 !== sourceHashes.cftc || sha(doc.source) !== doc.sha256 ||
      !doc.url.startsWith("https://publicreporting.cftc.gov/resource/udgc-27he.json?"))
    throw Error("Missing CFTC original");
  const rows = JSON.parse(doc.source);
  return RANGE_FUNDS.map(fund => [...optionPositionTargets(pairedOptionReports(rows,contracts[fund]))]);
}
type Pair = Awaited<ReturnType<typeof positioning>>[number][number];
export function activePosition(entries:Pair[], day:string) {
  const pair = entries.findLast(([first]) => first <= day)?.[1];
  if (!pair || Date.parse(day)-Date.parse(pair.reportDate) > 17*dayMs) return;
  if (pair.availabilityProxy >= day || Date.parse(pair.availabilityProxy)-Date.parse(pair.reportDate) !== 10*dayMs ||
      Date.parse(pair.reportDate)-Date.parse(pair.previous) !== 7*dayMs) throw Error("Invalid CFTC release clock");
  return pair;
}
function full(day:string) {
  const clock = extendedResearchSession(day)!;
  return isFullKibotSession(clock.openAt,clock.closeAt);
}

/** Reads economic inputs and foreign-market histories only. Domestic outcome files stay closed. */
export async function prepareConfluence(root:string) {
  if (sha(await readFile(join(root,"docs/CONFLUENCE_STUDY.md"))) !== policyHash ||
      !isDeepStrictEqual(fundingDates,internationalDates)) throw Error("Confluence policy or common session grid changed");
  const {estr,effr} = await readFundingSources(root,false);
  // Independently confirm the narrower parallel €STR/EFFR study. US-only
  // dispersion here also applies on US mornings following a TARGET holiday.
  const priorFunding = new Map(fundingTuples(estr.raw,effr.raw).dates.map(([t,,,v])=>[t,v]));
  const rates = domesticFunding(effr.raw);
  const us = [...rates.keys()].sort();
  const {fx,capital,retail,news,earnings,international,rates:yields} = await economicInputs(root);
  const reports = await positioning(root), decisions = await scheduledDecisions(root);
  const rows = [];
  const counts = {scheduled:0, full:0, funding:0, positioning:0, fx:0, japan:0, retail:0, capital:0, payroll:0};
  for (const [i,day] of fundingDates.entries()) {
    if (day < "2024-01-01") continue;
    counts.scheduled++;
    const previous = fundingDates[i-1];
    if (!full(day) || !full(previous)) continue;
    counts.full++;
    const at = newYorkTimestamp(day.replaceAll("-","")+"T080000")!;
    const effective = us[us.indexOf(previous)-1];
    if (!effective) continue;
    const liquidity = rates.get(effective)!;
    if (fundingClock(day,previous,effective) > at || (priorFunding.has(day) && liquidity !== priorFunding.get(day)))
      throw Error("US rate was late or disagreed with the original funding comparison");
    counts.funding++;
    const cftc = reports.map(entries=>activePosition(entries,day)).filter(x=>x!==undefined);
    if (cftc.length !== RANGE_FUNDS.length) continue;
    counts.positioning++;
    const currency = previousPoint(fx,day,4);
    if (!currency) continue;
    counts.fx++;
    const bond = yields.findLast(x=>x.release<=at);
    if (!bond || Date.parse(at)-Date.parse(bond.release) > 4*dayMs) continue;
    if (bond.end>=day) throw Error("Same-day Japan rate");
    counts.japan++;
    const household = previousPoint(retail,day,45);
    if (!household) continue;
    counts.retail++;
    const treasury = previousPoint(capital.points,day,45,capital.stop);
    if (!treasury) continue;
    counts.capital++;
    const jobs = previousPoint(news.points,day,45,news.stop);
    if (!jobs) continue;
    counts.payroll++;
    const change = fundingDates.slice(i-4,i+1).reduce((s,d)=>s+(earnings.get(d)??0),0)/93;
    const event = Number(decisions.has(fundingDates[i+1]));
    const common = {rates:bond.value,liquidity,fx:currency.value,international:international[i-1],events:event,
      news:jobs.value,capital:treasury.value,retail:household.value,earnings:change};
    const positions = cftc.map(({reportDate,futuresChange,optionsChange})=>({reportDate,futuresChange,optionsChange}));
    if (!Object.values(common).every(Number.isFinite) || positions.some(p=>![p.futuresChange,p.optionsChange].every(Number.isFinite)))
      throw Error("Missing feature");
    rows.push({day,previous,i,at,common,positions,dates:{bond:bond.end,effective,fx:currency.day,
      news:jobs.day,capital:treasury.day,retail:household.day}});
  }
  if (rows.length !== 520 || rows[416].day !== "2026-06-02" || digest(rows.map(r=>r.day)) !== calendarHash)
    throw Error("Unexpected common dates " + JSON.stringify(counts));
  const selected = rows;
  const releases = {
    news:new Set(rows.map(x=>x.dates.news)).size,capital:new Set(rows.map(x=>x.dates.capital)).size,
    retail:new Set(rows.map(x=>x.dates.retail)).size,events:rows.filter(x=>x.common.events).length,
    positions:RANGE_FUNDS.map((_,i)=>new Set(selected.map(x=>x.positions[i].reportDate)).size),
  };
  const manifest = {method,policyHash,calendarHash,controlHash,boundary,counts,releases,
    sources:{...sourceHashes,effr:effr.sha256},funds:RANGE_FUNDS,inputs:digest(rows),
    notice:NYFED_SCE_ATTRIBUTION};
  return {manifest,rows};
}
export type PreparedConfluence = Awaited<ReturnType<typeof prepareConfluence>>;
