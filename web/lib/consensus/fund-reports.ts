import {isDeepStrictEqual} from "node:util";
import {FUND_REPORT_CHECKED, FUND_REPORT_FACTS} from "./fund-report-review.ts";
import {rangeInstant} from "./regular-session-range.ts";
import type {Signal,Snapshot} from "./types.ts";

const sec="https://www.sec.gov/Archives/edgar/data/";
const filing={
  FROG:{name:"JFrog",url:sec+"1800667/000119312526451981/frog-20260930.htm",
    guidance:"0001193125-26-337998", results:"0001193125-26-449797"},
  QLYS:{name:"Qualys",url:sec+"1107843/000110784326000044/qlys-20260930.htm",
    guidance:"0001107843-26-000034",results:"0001107843-26-000043"},
};
const common=()=>({family:"earnings" as const,status:"available" as const,
  scores:{daily:null,weekly:null,monthly:null},directionalInstruments:[]});
const iso=(s:string)=>new Date(s).toISOString();
const number=(n:number)=>n.toLocaleString("en-US",{maximumFractionDigits:3});
const millions=(n:number)=>"$"+number(n/1_000_000)+" million";

function issuers():Signal[]{
  const f=FUND_REPORT_FACTS.IWM;
  const end="2026-09-30";
  const fraction=(text:string)=>Number(Number(text).toFixed(4));
  return f.rows.map(r=>{
    const ticker=r.symbol, metadata=filing[ticker];
    const [low,high]=r.range;
    const difference=r.reported>high?r.reported-high:r.reported<low?r.reported-low:0;
    const known=iso(f.membershipFiled);
    const result=difference===0 ? "inside its original range" :
      millions(Math.abs(difference))+(difference>0 ? " above the top" : " below the bottom")+" of its original range";
    const weight=fraction(r.weight);
    return {
      ...common(),id:"iwm-software-revenue-"+ticker.toLowerCase(),instruments:["IWM"],
      title:metadata.name+" · Revenue against guidance",shortLabel:ticker+" revenue",unit:"$m",staleAfterDays:150,
      series:[{date:end,value:difference/1_000_000}],
      metrics:[
        {label:"Original guidance low",value:low/1_000_000,unit:"$m",date:r.clocks[0].slice(0,10)},
        {label:"Original guidance high",value:high/1_000_000,unit:"$m",date:r.clocks[0].slice(0,10)},
        {label:"Filed quarterly revenue",value:r.reported/1_000_000,unit:"$m",date:end},
        {label:"Prior IWM weight",value:fraction(r.priorWeight),unit:"%",date:"2026-06-30"},
        {label:"IWM weight",value:weight,unit:"%",date:end},
        {label:"Next quarter guidance low",value:r.following[0]/1_000_000,unit:"$m",date:r.clocks[1].slice(0,10)},
        {label:"Next quarter guidance high",value:r.following[1]/1_000_000,unit:"$m",date:r.clocks[1].slice(0,10)},
      ],
      summary:metadata.name+" reported "+millions(r.reported)+" for the quarter ended September 30, 2026, "+result+
        ". It represented "+weight.toFixed(2)+"% of IWM at quarter end.",
      methodology:"Match the original third-quarter outlook in 8-K "+metadata.guidance+" with 8-K "+metadata.results+
        " and the consolidated three-month 10-Q revenue fact. IWM reported both software holdings in June and September on Forms N-PORT 0002071691-26-019749 and 0002071691-26-029078. The September weights became public on "+known.slice(0,10)+".",
      limitation:"Two software holdings cover a small share of IWM. This retrospective comparison cannot represent the whole fund. The next quarter’s outlook has no reported result here.",
      source:{name:metadata.name+" · SEC filings",url:metadata.url,observedAt:end,
        releasedAt:iso(r.clocks[2]),vintageAt:known,retrievedAt:f.retrievedAt,approvedAt:FUND_REPORT_CHECKED,
        frequency:"quarterly",sha256:f.sha256,attribution:"Company Forms 8-K and 10-Q and iShares Trust Forms N-PORT. The Daily Consensus calculated the gap from guidance.",
        usage:"Selected public financial facts only. Management guidance is separate from analyst estimates."},
    };
  });
}

function income():Signal{
  const f=FUND_REPORT_FACTS.TLT, end="2026-08-31";
  const gap=f.earnedCents-f.paidCents;
  const metric=(label:string,value:number,unit:string,date=end)=>({label,value,unit,date});
  return {...common(),id:"tlt-fund-income",instruments:["TLT"],
    title:"TLT · Investment income and distributions",shortLabel:"Income coverage",unit:"cents",staleAfterDays:245,
    series:[{date:end,value:gap}],metrics:[
      metric("Net investment income",f.earnedCents/100,"$/share"),
      metric("Distributions",f.paidCents/100,"$/share"),
      metric("Change from operations",f.operationsCents/100,"$/share"),
      metric("Opening NAV",f.openingNavCents/100,"$/share","2026-02-28"),
      metric("Closing NAV",f.closingNavCents/100,"$/share"),
      metric("Fund income",f.income,"USD"),metric("Fund distributions",f.paid,"USD"),
      metric("Fund change from operations",f.operations,"USD"),
    ],
    summary:"In the six months ended August 31, 2026, TLT earned $"+(f.earnedCents/100).toFixed(2)+
      " per share in net investment income and distributed $"+(f.paidCents/100).toFixed(2)+
      ". Including bond gains and losses, operations reduced net assets by $"+(-f.operationsCents/100).toFixed(2)+" per share.",
    methodology:"Compare net investment income per share with distributions in TLT’s unaudited financial highlights. Verify the sign against fund totals and reconcile each change in net assets. Positive coverage means income exceeded distributions.",
    limitation:"Income coverage excludes capital gains and losses. The share count changes and the final tax character of distributions can change at year end. This comparison is separate from the ETF return calculation.",
    source:{name:"iShares Trust · TLT semiannual report",url:sec+"1100663/000110066326000074/primary-document.htm",
      observedAt:end,releasedAt:iso(f.filedAt),retrievedAt:iso(f.retrievedAt),approvedAt:FUND_REPORT_CHECKED,
      frequency:"semiannual",sha256:f.sha256,attribution:"iShares Trust, Form N-CSRS, series S000004360. Income coverage calculated by The Daily Consensus.",
      usage:"Public financial statement facts. The retrieval clock records the first retained verification of the archived statement."},
  };
}

export const isFundReport=(s:Signal)=>s.id==="tlt-fund-income" || s.id.startsWith("iwm-software-revenue-");
export function eligibleFundReports(cutoff:string){
  if(!rangeInstant(cutoff))throw Error("Invalid fund report cutoff");
  if(cutoff<FUND_REPORT_CHECKED)return [];
  return [...issuers(),income()].filter(s=>
    Date.parse(cutoff)-Date.parse(s.source.observedAt!)<=s.staleAfterDays*86400000);
}

export function validateFundReports(signals:Signal[],cutoff:string){
  const rows=signals.filter(isFundReport);
  if(!rows.length)return;
  const active=eligibleFundReports(cutoff);
  const groups=new Set(rows.map(s=>s.instruments[0]));
  const expected=active.filter(s=>groups.has(s.instruments[0]));
  const actual=new Map(rows.map(s=>[s.id,s]));
  if(rows.length!==expected.length || actual.size!==rows.length ||
      expected.some(s=>!isDeepStrictEqual(s,actual.get(s.id))))
    throw Error("Altered, incomplete or out-of-period fund reports");
}

export function replaceFundReports(snapshot:Snapshot,rows:Signal[]){
  if(!rows.every(isFundReport))throw Error("Unexpected evidence in fund reports");
  validateFundReports(rows,snapshot.cutoff);
  return {...snapshot, signals:[...snapshot.signals.filter(s=>!isFundReport(s)),...rows],
    sourcesAttempted:snapshot.sourcesAttempted+rows.length};
}
