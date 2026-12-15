/** Independently rechecked historical observations. No public or live vote path. */
import {lstat,readFile} from "node:fs/promises";
import {join} from "node:path";
import {sha} from "./confluence-inputs.ts";
import {priceCheckMarkup,readPriceCheck,type PriceCheck} from "./private-fund-price.ts";
import type {ReaderData} from "./fund-calendar-reader.ts";
import {privateStudyPacket} from "./private-study-packet.ts";
import {installReplay,ownerOnly,privateReplayMarkup,reportMatches} from "./private-replay-file.ts";

export const calendarFolder=".consensus/private-research/fund-calendars-v1";
const definition="0df2475d6e5afff1bee143517f64d77e79b0db0f41163050bed7951f86c4dcd2";
const pins={
  "calendar.json":"108e4feda74be65ac7e7fd544584ec56f7584cb282a404ee23cdf464c7e21919",
  "comparison.json":"d28432d3a4520099d62d719b4ca9e3f7ebac501ac26e6578b2e492a6ff7964db",
  "forecasts.json":"75edef675e419ad4aa8e80ea9002af232768b63abc18d078a5f905e0eb271f10",
  "predictions-DIA.json":"eb6d34ebaf2fab40c95a41acf9f9e8342258c7da72da1a4fa555a3b92d863ef1",
  "predictions-IWM.json":"57bdde35a44de7a2cf2b7e10255c3641baebd6a85ae6d38891fdb1388dbcb514",
  "predictions-QQQ.json":"7f28ec9b90e55da17aafe466d588a7fca6c2a7ddcb40a8d68bc0fe04c52f4321",
  "predictions-SPY.json":"d767de453573bab7fa70bbca645eda6767d7ac0dc3c8cebce75a76905cfd8287",
  "predictions-TLT.json":"36371441edae3e448f65b03e2dfdd11e11acc6f7ff8f476009a81020f290bef2",
  "prices.json":"3cc70b123e0c8ca6b08b28902798b65aff301e532e41988b70759fe37ec0b5ca",
};
type Packet={reader:Omit<ReaderData,"results">;results:ReaderData["results"]};
export type CalendarView={results:ReaderData["results"];linked:boolean;prices?:PriceCheck}|"review"|null;
const file=(root:string)=>join(root,calendarFolder,"report.html");

async function calendarEvidence(root:string){
  const folder=join(root,calendarFolder);
  const data=await privateStudyPacket<Packet>(folder,pins);
  if(!data||data==="review")return data;
  if(!ownerOnly(await lstat(folder))||
     sha(await readFile(join(root,"docs/FIFTEEN_FUND_CALENDARS.md")))!==definition)return "review";
  const {flags,funds,channels}=data.reader;
  return {flags,funds,channels,results:data.results};
}

const markup=async(root:string,data:ReaderData)=>privateReplayMarkup(
  await readFile(join(root,"lib/consensus/fund-calendar-report.html"),"utf8"),data);

export async function fundCalendarStatus(root:string):Promise<CalendarView>{
  try{
    const data=await calendarEvidence(root);
    if(!data||data==="review")return data;
    return {results:data.results,prices:await readPriceCheck(root,data.results),linked:await reportMatches(file(root),await markup(root,data))};
  }catch{return "review";}
}

export async function renderFundCalendar(root:string,checkOnly:boolean){
  const data=await calendarEvidence(root);
  if(!data||data==="review")throw Error("Recheck the independently verified calendar records");
  await installReplay(file(root),await markup(root,data),"The Daily Consensus · Private fund research",checkOnly);
  return {data,file:file(root)};
}

export function renderFundCalendarSummary(view:CalendarView){
  if(!view)return "";
  const head='<h2 id="fund-dates">Historical tests by fund</h2>';
  if(view==="review")return head+"<p>Recheck the private date and forecast records before using this comparison.</p>";
  const {results,linked}=view;
  const days=results.reduce((n,r)=>n+r.all.days,0);
  const extra=results.reduce((n,r)=>n+r.added.days,0);
  const families=results.flatMap(r=>r.families);
  const models=results.flatMap(r=>r.models);
  return `<section class="confluence" aria-labelledby="fund-dates">${head}
    <p>Each fund now keeps every eligible date with all 15 inputs. This adds ${extra} test forecasts to the ${days-extra} shared ones. Live validation is unchanged.</p>
    <div class="cf-top">
      <div>Forecasts<b>${days.toLocaleString("en-US")}</b>five funds</div>
      <div>Family checks<b>${families.filter(f=>f.cleared).length} / ${families.length}</b>passed</div>
      <div>Model checks<b>${models.filter(m=>m.cleared).length} / ${models.length}</b>passed</div>
    </div>
    <p>${linked?'<a href="fund-calendars-v1/report.html">See forecasts and missing dates →</a>':
      'Run <code>npm run consensus:fund-calendar-report</code> to refresh the private report.'}</p>
    ${priceCheckMarkup(view.prices??null)}
  </section>`;
}
