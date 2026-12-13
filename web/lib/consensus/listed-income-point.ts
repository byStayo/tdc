import {iwmEarningsWindow,iwmIndexUrl} from "./iwm-earnings-point.ts";
import {rangeInstant} from "./regular-session-range.ts";
import type {Signal,Snapshot,Instrument} from "./types.ts";

export const listedIncomeId="sec-listed-income-breadth";
export const filingLimit=24;
export const minimumFilers=3;
export type ListedIncomeSummary={
  date:string; indexAt:string; receivedAt:string;
  candidates:number; screened:number; quarterly:number; annual:number;
  higher:number; lower:number; unchanged:number;
};

export function listedIncomeSignal(stats:ListedIncomeSummary,sha256:string):Signal{
  const {date,indexAt,receivedAt,candidates,screened,quarterly,annual,higher,lower,unchanged}=stats;
  const window=iwmEarningsWindow(receivedAt), n=quarterly+annual;
  if(!window || date!==window.prior.session || !rangeInstant(indexAt) || indexAt<window.indexAfter ||
     indexAt>receivedAt || !/^[a-f0-9]{64}$/.test(sha256) || /^0+$/.test(sha256) ||
     ![candidates,screened,quarterly,annual,higher,lower,unchanged].every(x=>Number.isSafeInteger(x)&&x>=0) ||
     candidates>=80_000 || screened!==Math.min(candidates,filingLimit) ||
     n<minimumFilers || n>screened || higher+lower+unchanged!==n)
    throw Error("Invalid SEC filing comparison");
  const metric=(label:string,value:number)=>({label,value,unit:"companies",date});
  return {
    id:listedIncomeId,family:"earnings",instruments:["MARKET","SPY","QQQ","DIA","TLT"],directionalInstruments:[],
    title:"Net income at US-listed companies",shortLabel:"Earnings breadth",status:"available",
    summary:"Among "+n+" companies with comparable filings, "+higher+" reported higher net income than a year earlier, "+
      lower+" reported lower income and "+unchanged+" saw no change.",
    methodology:"Check up to "+filingLimit+" issuers from the SEC daily index in a fixed order based on filing date and issuer ID. "+
      "Use the current and prior-year periods in the same filing. Give each qualifying issuer one count. "+
      "The sample includes "+quarterly+" quarterly and "+annual+" annual comparisons.",
    limitation:"The filing date can follow an earnings announcement. This sample measures changes in reported profit. "+
      "It cannot establish an earnings surprise, the income of a fund or the results of all its holdings.",
    source:{
      name:"SEC EDGAR · Listed company financial statements",url:iwmIndexUrl(date),observedAt:date,releasedAt:indexAt,
      retrievedAt:receivedAt,sha256,frequency:"filing days with three or more comparable reporters",
      attribution:"The Daily Consensus calculations from the SEC daily index, issuer submissions and US GAAP XBRL facts.",
      usage:"The observation date is the filing day. The release clock is the nightly SEC index timestamp. Each filing must be accepted after that session opened.",
    },
    metrics:[metric("Higher net income",higher),metric("Lower net income",lower),metric("Unchanged net income",unchanged),
      metric("Quarterly reports",quarterly),metric("Annual reports",annual),metric("Filing candidates",candidates),metric("Companies screened",screened)],
    series:[{date,value:higher-lower}],unit:"companies",staleAfterDays:5,
    scores:{daily:null,weekly:null,monthly:null},
  };
}

/** A cross-market hypothesis for bonds is tested independently, in the
 * opposite direction. Never substitute company profits for fund income. */
export function listedIncomeInput(snapshot:Snapshot,scope:Instrument,prior:string,openAt:string){
  const {signals,cutoff,issuedAt}=snapshot;
  const window=iwmEarningsWindow(cutoff);
  if(snapshot.origin!=="prospective" || !window || window.prior.session!==prior || openAt!==window.target.openAt ||
     !rangeInstant(issuedAt) || issuedAt<cutoff || issuedAt>=openAt)return null;
  const found=signals.filter(s=>s.id===listedIncomeId);
  const s=found[0];
  if(found.length!==1 || !s.instruments.includes(scope) || s.source.retrievedAt>cutoff || s.metrics.length!==7)return null;
  const [higher,lower,unchanged,quarterly,annual,candidates,screened]=s.metrics.map(m=>m.value);
  try{
    const exact=listedIncomeSignal({date:prior,indexAt:s.source.releasedAt!,receivedAt:s.source.retrievedAt,
      candidates,screened,quarterly,annual,higher,lower,unchanged},s.source.sha256!);
    if(JSON.stringify(s)!==JSON.stringify(exact))return null;
  }catch{return null;}
  const net=scope==="TLT"?lower-higher:higher-lower;
  const candidate:-1|0|1=net>0?1:net<0?-1:0;
  return {sourceDate:prior,observedThrough:s.source.retrievedAt,anchor:s.id,inputs:[s.id],candidate};
}
