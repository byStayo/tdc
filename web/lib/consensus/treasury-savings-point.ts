import {additionalBankClosures} from "./treasury-bank-calendar.ts";
import {publicDate} from "../public-normalization.ts";
import {dailyRuleWindow,nextRuleTarget} from "./daily-rule-window.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {newYorkDate} from "./time.ts";
import type {Instrument,Point,Signal,Snapshot} from "./types.ts";

export const savingsId="treasury-daily-savings-issues";
export const savingsURL="https://fiscaldata.treasury.gov/datasets/daily-treasury-statement/";
export const treasuryTerms="https://fiscaldata.treasury.gov/api-documentation/";
// K.8 lists Federal Reserve Bank closures through 2030. The Banks stay
// open on Fridays before Saturday holidays and observe Sunday holidays
// the following Monday. The 2026 DTS sequence includes Good Friday and July 3.
// https://www.federalreserve.gov/aboutthefed/k8.htm
const holidays=new Set([
  "2026-01-01","2026-01-19","2026-02-16","2026-05-25","2026-06-19","2026-09-07",
  "2026-10-12","2026-11-11","2026-11-26","2026-12-25",
  "2027-01-01","2027-01-18","2027-02-15","2027-05-31","2027-07-05","2027-09-06",
  "2027-10-11","2027-11-11","2027-11-25",
  "2028-01-17","2028-02-21","2028-05-29","2028-06-19","2028-07-04","2028-09-04",
  "2028-10-09","2028-11-23","2028-12-25",
  "2029-01-01","2029-01-15","2029-02-19","2029-05-28","2029-06-19","2029-07-04",
  "2029-09-03","2029-10-08","2029-11-12","2029-11-22","2029-12-25",
  "2030-01-01","2030-01-21","2030-02-18","2030-05-27","2030-06-19","2030-07-04",
  "2030-09-02","2030-10-14","2030-11-11","2030-11-28","2030-12-25",
]);
const day=86_400_000;
function bankDay(date:string){
  const weekday=new Date(date).getUTCDay()%6!==0;
  if(date<="2030-12-31")return weekday && !holidays.has(date);
  // Unreviewed years are unknown, including when counting across New Year.
  const year=date.slice(0,4),closures=additionalBankClosures[year];
  if(!closures?.length || closures.some((d,i)=>!d.startsWith(year+"-") ||
    publicDate(d)!==d || new Date(d).getUTCDay()%6===0 || (i>0 && d<=closures[i-1])))return null;
  return weekday && !closures.includes(date);
}
// Six statement dates ending on the bank day *before* publication.
// A missing day, bank closure or unverified release never shifts the window.
export function savingsDates(publication:string){
  if(publicDate(publication)!==publication || publication<"2026-01-01" ||
      !bankDay(publication))return null;
  const dates:string[]=[];
  for(let n=1;n<=14 && dates.length<6;n++){
    const d=new Date(Date.parse(publication)-n*day).toISOString().slice(0,10);
    if(d<"2026-01-01")return null;
    const open=bankDay(d);
    if(open===null)return null;
    if(open)dates.unshift(d);
  }
  return dates.length===6?dates:null;
}
export function savingsWindow(at:string){
  const target=nextRuleTarget(at),w=target?dailyRuleWindow(target):null;
  if(!w || at<w.prior.closeAt || at>=w.target.openAt)return null;
  const dates=savingsDates(w.prior.session);
  if(!dates || Date.parse(w.target.openAt)-Date.parse(dates[5])>8*day)return null;
  return {...w,dates};
}
export const statementPDF=(date:string)=>"https://fiscaldata.treasury.gov/static-data/published-reports/dts/DailyTreasuryStatement_"+
  date.replaceAll("-","")+".pdf";
export function savingsAPI(from:string,to:string){
  const filter="record_date:gte:"+from+",record_date:lte:"+to+
    ",security_type:eq:United%20States%20Savings%20Securities,security_type_desc:eq:Cash%20Issue%20Price";
  return "https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/dts/public_debt_transactions?filter="+
    filter+"&sort=record_date&page%5Bsize%5D=12";
}
export function savingsSignal(series:Point[],vintageAt:string,retrievedAt:string,sha256:string):Signal{
  const w=savingsWindow(retrievedAt);
  if(!w || !rangeInstant(vintageAt) || newYorkDate(vintageAt)!==w.prior.session ||
    vintageAt<=w.prior.openAt || vintageAt>retrievedAt || !/^[a-f0-9]{64}$/.test(sha256) ||
    /^0+$/.test(sha256) || series.length!==6 || series.some((p,i)=>p.date!==w.dates[i] ||
      !Number.isSafeInteger(p.value) || p.value<0 || p.value>1_000_000))
    throw Error("Invalid Treasury savings window or series");
  const {date,value}=series[5];
  const median=series.slice(0,5).map(p=>p.value).sort((a,b)=>a-b)[2];
  return {
    id:savingsId,title:"US savings securities purchases",shortLabel:"Savings purchases",family:"retail",
    instruments:["MARKET","SPY","QQQ","IWM","DIA","TLT"],directionalInstruments:[],status:"available",
    summary:"Treasury recorded $"+value+" million in new savings securities, "+
      (value===median?"equal to":value>median?"above":"below")+" the five-report median of $"+median+" million.",
    methodology:"Compare the cash issue price in Table IIIA with the median of the five preceding bank days. Match all six amounts to the dated statements. Exclude interest and redemptions.",
    limitation:"This measures purchases of a retail savings product. Companies and trusts can buy it too. The figures are rounded to millions and do not identify who sold or bought an ETF.",
    source:{name:"US Treasury · Daily Treasury Statement",url:statementPDF(date),observedAt:date,releasedAt:null,vintageAt,
      retrievedAt,sha256,frequency:"Treasury business days",attribution:"The Daily Consensus calculations from the Bureau of the Fiscal Service, Daily Treasury Statement, Table IIIA.",
      usage:"The observation is the statement date. The revision clock is the PDF’s Last-Modified header. It does not establish the exact release time."},
    metrics:[{label:"New purchases",unit:"$m",value,date},{label:"Prior five-day median",unit:"$m",value:median,date},
      {label:"Change from median",unit:"$m",value:value-median,date}],
    series:series.map(({date,value})=>({date,value})),unit:"$m",staleAfterDays:8,
    scores:{daily:null,weekly:null,monthly:null},
  };
}

export function savingsInput(snapshot:Snapshot,scope:Instrument,prior:string,targetOpenAt:string){
  const w=savingsWindow(snapshot.cutoff);
  const matches=snapshot.signals.filter(s=>s.id===savingsId),s=matches[0];
  if(!w || w.prior.session!==prior || w.target.openAt!==targetOpenAt ||
    snapshot.origin!=="prospective" || !rangeInstant(snapshot.issuedAt) ||
    snapshot.issuedAt<snapshot.cutoff || snapshot.issuedAt>=targetOpenAt || matches.length!==1 ||
    !s.instruments.includes(scope) || s.source.retrievedAt>snapshot.cutoff)return null;
  try{
    const expected=savingsSignal(s.series,s.source.vintageAt!,s.source.retrievedAt,s.source.sha256!);
    if(JSON.stringify(s)!==JSON.stringify(expected))return null;
  }catch{return null;}
  const change=s.metrics[2].value*(scope==="TLT"?1:-1);
  const candidate:-1|0|1=change>0?1:change<0?-1:0;
  return {sourceDate:w.dates[5],observedThrough:s.source.retrievedAt,anchor:s.id,inputs:[s.id],candidate};
}
