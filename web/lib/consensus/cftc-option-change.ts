/** A lower-frequency comparison of options on futures. All candidates must
 * also pass verifyOptionInterest, verifyOptionPrints and validateFuturesAccounts. */
import {pairRelease,twiceWeekly} from "./cftc-cadence.ts";
import {newYorkTimestamp} from "./time.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {publicDate} from "../public-normalization.ts";
import type {Instrument,Signal,Snapshot} from "./types.ts";

const start="2026-12-15T18:30:00.000Z";
const contracts=[
  ["SPY","13874A","S&P 500 E-mini"],["QQQ","209742","Nasdaq-100 E-mini"],
  ["IWM","239742","Russell 2000 E-mini"],["DIA","124603","Dow E-mini"],
  ["TLT","020601","Treasury bond"],
] as const;
const day=86_400_000;
const hash=(v:unknown)=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);

// Scheduled expiry only. A holiday or missing publication cannot extend a
// reading into another opening. New values still require source timestamps.
export function expiryForOptionPair(from:string,through:string,release:string,frequency:string){
  if(from==="2026-12-01"&&through==="2026-12-08"&&frequency==="weekly"&&release==="2026-12-11T20:30:10.527Z")
    return "2026-12-16T20:30:00.000Z";
  if(!from||!through||publicDate(from)!==from||publicDate(through)!==through||
      frequency!==twiceWeekly||!pairRelease(from,through,through,release))return null;
  // A Monday observation is published Wednesday and superseded Friday.
  // A Wednesday observation is published Friday and superseded next Wednesday.
  const days=new Date(through).getUTCDay()===1?4:7;
  const next=new Date(Date.parse(through)+days*day).toISOString().slice(0,10);
  return newYorkTimestamp(next.replaceAll("-","")+"T153000");
}

type Evidence=Pick<Snapshot,"signals"|"cutoff"|"issuedAt">;
function accountRows(issue:Evidence,entryAt?:string){
  const {signals,cutoff,issuedAt}=issue;
  if(!rangeInstant(cutoff)||!rangeInstant(issuedAt)||cutoff<start||issuedAt<cutoff||
    (entryAt!==undefined&&(!rangeInstant(entryAt)||entryAt<=issuedAt)))return null;
  const single=(id:string)=>{
    const hits=signals.filter(s=>s.id===id);
    return hits.length===1?hits[0]:null;
  };
  const pairs:{fund:Instrument;name:string;delta:number;inputs:Signal[]}[]=[];
  let identity:string|undefined,from="",through="";
  for(const [fund,code,name] of contracts){
    const report=single("tff-options-"+code),future=single("cftc-"+code+"-leveraged");
    const filings=single("cftc-"+code+"-asset")?.futuresAccounts;
    const values=report?.optionAccountPairs?.options,proof=report?.optionInterestReports;
    if(!report||!future||!filings?.previous||!filings.current||!values||!proof||
      report.series.length!==2||proof.length!==2||future.series.length<2)return null;
    const table=report.source,clock=future.source,release=clock.releasedAt;
    from=report.series[0].date;through=report.series[1].date;
    const expiry=release&&expiryForOptionPair(from,through,release,table.frequency);
    if(!expiry||issuedAt>=expiry||(entryAt&&entryAt>=expiry)||!release||
      !table.url.startsWith("https://publicreporting.cftc.gov/resource/udgc-27he.json?")||
      !clock.url.startsWith("https://publicreporting.cftc.gov/resource/gpe5-46if.json?")||
      [report,future].some(x=>x.status!=="available"||x.family!=="institutions"||
        !x.instruments.includes(fund)||!hash(x.source.sha256)||x.source.observedAt!==through||
        !rangeInstant(x.source.retrievedAt)||x.source.retrievedAt<release||x.source.retrievedAt>cutoff)||
      future.series.at(-2)!.date!==from||future.series.at(-1)!.date!==through||clock.frequency!==table.frequency||
      proof[0]?.sha256===proof[1]?.sha256||filings.previous.sha256===filings.current.sha256)return null;
    const receipts=[filings.previous,filings.current];
    for(const [i,group] of [values.previous,values.current].entries()){
      const period=report.series[i],limit=period.value;
      if(!Number.isSafeInteger(limit)||limit<0||!Array.isArray(group)||group.length!==5||
        Array.from(group).some(v=>!Number.isSafeInteger(v)||Math.abs(v)>limit+1)||
        Math.abs(group.reduce((n,v)=>n+v,0))>2)return null;
      for(const [doc,source] of [[proof[i],table],[receipts[i],clock]] as const){
        if(!doc||doc.date!==period.date||!hash(doc.sha256)||!rangeInstant(doc.retrievedAt)||
            doc.retrievedAt<source.retrievedAt||doc.retrievedAt>cutoff)return null;
      }
    }
    const key=JSON.stringify([table.sha256,clock.sha256,release,from,through,proof,
      receipts.map(r=>[r.sha256,r.retrievedAt])]);
    if(identity&&key!==identity)return null;
    identity=key;
    // Dealer, asset manager, leveraged fund, other reportable, nonreportable.
    pairs.push({fund,name,delta:values.current[2]-values.previous[2],inputs:[report,future]});
  }
  return {pairs,from,through};
}

export function changeFromOptions(issue:Evidence,instrument:Instrument,entryAt?:string){
  const report=accountRows(issue,entryAt);
  if(!report)return null;
  const market=instrument==="MARKET";
  const rows=report.pairs.filter(r=>market?r.fund!=="TLT":r.fund===instrument);
  // Each printed leg is rounded. Require movement beyond two whole equivalents.
  if(rows.length!==(market?4:1)||rows.some(r=>Math.abs(r.delta)<=2))return null;
  const up=rows.filter(r=>r.delta>0).length;
  const delta=market?up-(4-up):rows[0].delta;
  const change=market?`net exposure rose in ${up} of four equity index futures markets and fell in ${4-up}`:
    `net exposure to ${rows[0].name} futures through options ${delta>0?"rose":"fell"} by ${Math.abs(delta).toLocaleString("en-US")} futures equivalents`;
  const reason=`From ${report.from} to ${report.through}, leveraged funds’ ${change}. `+
    "This CFTC comparison isolates options on futures. Position sizes and option sensitivities can both change. It shares a source with positioning and does not measure ETF option trades.";
  return {delta,reason,inputs:rows.flatMap(r=>r.inputs)};
}
