import {publicDate} from "../public-normalization.ts";
import {disclosureFunds, disclosureId, disclosureWindow, isDisclosureCount, type DisclosureFund} from "./fund-current-reports.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {newYorkDate} from "./time.ts";
import type {Signal} from "./types.ts";

export type FilingEvent = {
  cik:number; accession:string; name:string; funds:DisclosureFund[];
  filed:string; event:string; acceptedAt:string; items:string[];
};
type Stamps={method:"edgar-items-v1"; comparison:string; proof:string; verifiedAt:string};
export type FilingDetails=Stamps & {reports:FilingEvent[]};
type Period={total:number;earlierEvent:number;subjects:{code:string;count:number}[]};
export type FilingEvents=Stamps & {groups:{fund:DisclosureFund;older:Period;recent:Period}[]};

// Short descriptions of SEC item numbers. They identify subjects, never sentiment.
export const itemNames: Readonly<Record<string,string>> = {
  "1.01":"Material agreement","1.02":"End of a material agreement","1.03":"Bankruptcy or receivership",
  "1.04":"Mine safety","1.05":"Material cybersecurity incident",
  "2.01":"Completed asset acquisition or sale","2.02":"Operating results and financial condition",
  "2.03":"New financial obligation","2.04":"Acceleration or increase of an obligation",
  "2.05":"Exit or disposal costs","2.06":"Material impairment",
  "3.01":"Listing status","3.02":"Unregistered equity sale","3.03":"Changes to security holder rights",
  "4.01":"Change of auditor","4.02":"Warning against relying on earlier accounts or audits",
  "5.01":"Change of control","5.02":"Director, officer or pay changes","5.03":"Charter, bylaws or fiscal year",
  "5.04":"Employee plan trading suspension","5.05":"Ethics code change or waiver",
  "5.06":"Shell company status","5.07":"Shareholder vote","5.08":"Director nominations",
  "7.01":"Regulation FD disclosure","8.01":"Other event","9.01":"Financial statements and exhibits",
};
const hash = (s:string) => typeof s==="string" && /^[a-f0-9]{64}$/.test(s) && !/^0+$/.test(s);
const keys = (object:object, names:string) => Object.keys(object).sort().join(",")===names;
export function filingUrl(cik:number,accession:string){
  if(!Number.isSafeInteger(cik)||cik<1||cik>9_999_999_999||typeof accession!=="string"||!/^\d{10}-\d\d-\d{6}$/.test(accession))
    throw Error("Invalid SEC report identity");
  return `https://www.sec.gov/Archives/edgar/data/${cik}/${accession.replaceAll("-","")}/${accession}-index.html`;
}

export function filingSummary(reports:FilingEvent[], fund:DisclosureFund, priorEnd:string){
  const rows=reports.filter(r=>r.funds.includes(fund));
  function group(recent:boolean){
    const period=rows.filter(r=>(r.filed>priorEnd)===recent);
    const issuers=new Set(period.map(r=>r.cik)).size;
    return {period,issuers};
  }
  return {older:group(false),recent:group(true)};
}

// Every linked issuer belongs to one fixed roster for both five-session periods.
// Original SEC detail pages and the accession-level join are rechecked before issuance.
export function validateFilingEvents(panel:FilingEvents|undefined,signals:Signal[],cutoff:string,issuedAt:string){
  if(panel===undefined)return;
  const w=disclosureWindow(cutoff);
  if(!w||!rangeInstant(issuedAt)||issuedAt<cutoff||issuedAt>=w.openAt)
    throw Error("Invalid SEC event publication window");
  const counts=signals.filter(isDisclosureCount);
  if(!panel||!keys(panel,"comparison,groups,method,proof,verifiedAt")||panel.method!=="edgar-items-v1"||
    !hash(panel.comparison)||!hash(panel.proof)||!rangeInstant(panel.verifiedAt)||panel.verifiedAt>cutoff||
    counts.some(s=>s.source.sha256!==panel.comparison||s.source.retrievedAt>panel.verifiedAt)||
    !counts.length||!Array.isArray(panel.groups)||panel.groups.length!==counts.length)
    throw Error("Invalid SEC filing summary or source");
  for(const [i,group] of panel.groups.entries()){
    if(!keys(group,"fund,older,recent")||!disclosureFunds.includes(group.fund)||counts[i].id!==disclosureId(group.fund))
      throw Error("Invalid SEC fund group");
    for(const [j,bucket] of [group.older,group.recent].entries()){
      const issuers=counts[i].series[j].value;
      if(!keys(bucket,"earlierEvent,subjects,total")||!Number.isSafeInteger(bucket.total)||bucket.total>150||
        bucket.total<issuers||(!issuers&&bucket.total!==0)||!Number.isSafeInteger(bucket.earlierEvent)||
        bucket.earlierEvent<0||bucket.earlierEvent>bucket.total||!Array.isArray(bucket.subjects)||
        bucket.subjects.some((s,k)=>!keys(s,"code,count")||typeof s.code!=="string"||!Object.hasOwn(itemNames,s.code)||
          (k>0&&s.code<=bucket.subjects[k-1].code)||!Number.isSafeInteger(s.count)||s.count<1||s.count>bucket.total)||
        bucket.subjects.reduce((a,b)=>a+b.count,0)<bucket.total)
        throw Error("Wrong 8-K item totals");
    }
  }
}

// Explicit projection. No issuer name, identifier, accession, report date or URL
// from a detail record can enter this part of the public edition.
export function filingAggregates(panel:FilingDetails,signals:Signal[]):FilingEvents{
  const {method,comparison,proof,verifiedAt}=panel;
  function summarize(rows:FilingEvent[]):Period{
    const subjects=Object.keys(itemNames).sort().flatMap(code=>{
      const count=rows.filter(r=>r.items.includes(code)).length;
      return count ? [{code,count}] : [];
    });
    return {total:rows.length,earlierEvent:rows.filter(r=>r.event<r.filed).length,subjects};
  }
  const groups=signals.filter(isDisclosureCount).map(s=>{
    const fund=s.instruments[0] as DisclosureFund;
    const {older,recent}=filingSummary(panel.reports,fund,s.series[0].date);
    return {fund,older:summarize(older.period),recent:summarize(recent.period)};
  });
  return {method,comparison,proof,verifiedAt,groups};
}

// A later private verification can check the same filings but cannot enter that earlier edition.
export function checkFilingData(panel:FilingDetails,signals:Signal[],cutoff:string,days:string[]){
  const counts=signals.filter(isDisclosureCount);
  if(days.length!==10||!rangeInstant(cutoff)||!panel||!keys(panel,"comparison,method,proof,reports,verifiedAt")||panel.method!=="edgar-items-v1"||
    !hash(panel.comparison)||!hash(panel.proof)||!rangeInstant(panel.verifiedAt)||panel.verifiedAt>cutoff||
    !counts.length||
    counts.some(s=>s.source.sha256!==panel.comparison||s.source.retrievedAt>panel.verifiedAt)||
    !Array.isArray(panel.reports)||!panel.reports.length||panel.reports.length>150)
    throw Error("Invalid SEC event comparison or publication window");
  const seen=new Set<string>(),members=new Map<number,string>();
  let last="";
  for(const r of panel.reports){
    const url=filingUrl(r.cik,r.accession);
    if(!keys(r,"acceptedAt,accession,cik,event,filed,funds,items,name")||
      typeof r.name!=="string"||r.name.trim()!==r.name||!r.name||r.name.length>160||/[<>\x00-\x1f]/.test(r.name)||
      !days.includes(r.filed)||typeof r.event!=="string"||publicDate(r.event)!==r.event||r.event>r.filed||
      !rangeInstant(r.acceptedAt)||r.acceptedAt>panel.verifiedAt||newYorkDate(r.acceptedAt)>r.filed||
      Date.parse(r.filed)-Date.parse(newYorkDate(r.acceptedAt))>7*86_400_000||
      !Array.isArray(r.items)||!r.items.length||r.items.some(i=>typeof i!=="string"||!Object.hasOwn(itemNames,i))||
      new Set(r.items).size!==r.items.length||!Array.isArray(r.funds)||!r.funds.length||
      disclosureFunds.filter(f=>r.funds.includes(f)).join()!==r.funds.join()||
      r.funds.some(f=>!counts.some(s=>s.id===disclosureId(f)))||
      (members.has(r.cik)&&members.get(r.cik)!==r.funds.join())||
      seen.has(url)||r.filed+url<=last)
      throw Error("Invalid SEC event date, subject, fund or duplicate");
    members.set(r.cik,r.funds.join());
    seen.add(url);
    last=r.filed+url;
  }
  for(const signal of counts){
    const fund=signal.instruments[0] as DisclosureFund;
    const {older,recent}=filingSummary(panel.reports,fund,days[4]);
    if(signal.series[0].value!==older.issuers||signal.series[1].value!==recent.issuers||
      new Set([...older.period,...recent.period].map(r=>r.cik)).size>signal.metrics[0].value)
      throw Error("Linked reports do not reproduce the two five-session issuer counts");
  }
}
