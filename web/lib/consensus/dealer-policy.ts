import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {newYorkDate} from "./time.ts";
import type {Signal} from "./types.ts";

export const DEALER_POLICY = "nyfed-dealer-policy-revision";
type Quartiles = [lowerBp:number, medianBp:number, upperBp:number, respondents:number];
export type RateSurvey = {
  distributed:string; responsesDue:string; meeting:string; minutes:string; posted:string;
  year:number; panels:[combined:Quartiles, dealers:Quartiles, participants:Quartiles];
};
type Document = {url:string;sha256:string};
export type DealerPolicyEvidence = {
  version:1;
  previous:RateSurvey;
  current:RateSurvey;
  // Latest report/workbook, then the previous report/workbook.
  documents:Document[];
  firstVerifiedAt:string;
};
const day=(value:string)=>/^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0,10)===value;
const instant=(s:string)=>Number.isFinite(Date.parse(s)) && new Date(s).toISOString()===s;
const docPrefix="https://www.newyorkfed.org/medialibrary/media/markets/survey/";
const months="jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const keys=(x:object,sorted:string)=>Object.keys(x).sort().join(",")===sorted;
const hash=(s:string)=>/^[0-9a-f]{64}$/.test(s);
export function rateIdentity(documents:Document[]){
  return createHash("sha256").update(JSON.stringify(documents.map(d=>[d.url,d.sha256]))).digest("hex");
}

function validateSurvey(s:RateSurvey,documents:Document[]){
  const {distributed,responsesDue:due,meeting,minutes,posted,panels}=s;
  if(!keys(s,"distributed,meeting,minutes,panels,posted,responsesDue,year") ||
     ![distributed,due,meeting,minutes,posted].every(day) || !(distributed<due && due<meeting &&
       meeting<minutes && minutes<posted && Date.parse(posted)-Date.parse(minutes)===86400000) ||
     !Array.isArray(panels) || panels.length!==3)
    throw Error("Inconsistent dealer release dates or panels");
  const year=meeting.slice(0,4);
  const prefix=docPrefix+year+"/"+months[Number(meeting.slice(5,7))-1]+"-"+year+"-";
  if(documents.length!==2 || documents.some((d,i)=>!keys(d,"sha256,url") || !hash(d.sha256) ||
     d.url!==prefix+(i===0?"sme-results.pdf":"data.xlsx")))
    throw Error("Unexpected policy survey reference");
  for(const row of panels){
    if(!Array.isArray(row) || row.length!==4 || !row.every(Number.isSafeInteger) ||
       !(row[0]>=-500 && row[0]<=row[1] && row[1]<=row[2] && row[2]<=3000 && row[3]>=10 && row[3]<=500))
      throw Error("Invalid dealer survey range");
  }
  const [combined,dealer,other]=panels;
  if(combined[3]!==dealer[3]+other[3] || combined[1]<Math.min(dealer[1],other[1]) ||
     combined[1]>Math.max(dealer[1],other[1]))throw Error("Dealer and participant panels do not reconcile");
}

export function dealerPolicySignal(e:DealerPolicyEvidence,retrievedAt:string,cutoff:string): Signal {
  const {previous,current,documents,firstVerifiedAt}=e;
  if(!keys(e,"current,documents,firstVerifiedAt,previous,version") || e.version!==1 ||
     ![firstVerifiedAt,retrievedAt,cutoff].every(instant) || firstVerifiedAt>retrievedAt || retrievedAt>cutoff ||
     current.posted>newYorkDate(firstVerifiedAt) || previous.posted>=current.posted ||
     previous.meeting>=current.meeting || previous.responsesDue>=current.responsesDue ||
     current.year!==Number(current.responsesDue.slice(0,4))+1 || previous.year!==current.year ||
     !Array.isArray(documents) || documents.length!==4 || new Set(documents.map(d=>d.sha256)).size!==4)
    throw Error("Invalid dealer forecast horizon or capture");
  validateSurvey(current,documents.slice(0,2));
  validateSurvey(previous,documents.slice(2));
  const currentRate=current.panels[1][1], previousRate=previous.panels[1][1];
  const delta=currentRate-previousRate;
  const describe=(n:number)=>(n/100).toFixed(2)+"%";
  const change=delta===0?"held at "+describe(currentRate):
    (delta>0?"rose":"fell")+" "+Math.abs(delta)+(Math.abs(delta)===1?" basis point":" basis points")+
    ", from "+describe(previousRate)+" to "+describe(currentRate);
  const fields=({panels,responsesDue:date}:RateSurvey)=>{
    const [combined,dealer,others]=panels;
    return [
      {label:"Primary dealers",date,value:dealer[3],unit:"respondents"},
      ...["25th percentile","median","75th percentile"].map((name,i)=>({
        label:"Dealers · "+name,date,value:dealer[i]/100,unit:"%"})),
      {label:"Other participants · median",date,value:others[1]/100,unit:"%"},
      {label:"Combined panel · median",date,value:combined[1]/100,unit:"%"},
      {label:"Combined panel",date,value:combined[3],unit:"respondents"},
    ];
  };
  const years=[...new Set([previous,current].map(s=>s.meeting.slice(0,4)))].join(", ");
  return {id:DEALER_POLICY,family:"analysts",title:"Primary dealers’ policy rate estimates",shortLabel:"Policy rate revisions",
    instruments:["TLT"],directionalInstruments:[],scores:{daily:null,weekly:null,monthly:null},
    summary:"The median dealer estimate for the federal funds rate at the end of "+current.year+" "+change+". The two surveys included "+
      previous.panels[1][3]+" and "+current.panels[1][3]+" dealers.",
    methodology:"Compare the two latest New York Fed surveys for the same fourth quarter of the year after the latest survey. Each dealer reports the most likely federal funds target or target range midpoint. Check the combined quartiles and respondent counts against each published report. The workbook identifies dealers separately.",
    limitation:"Respondents can change. Dealers forecast the policy rate. Long Treasury yields and TLT returns can move differently. Dates mark response deadlines, and publication follows the corresponding FOMC minutes by one business day.",
    series:[{date:current.responsesDue,value:delta}],unit:"bp",status:"available",staleAfterDays:90,
    metrics:[...fields(previous),...fields(current)],dealerPolicy:e,
    source:{name:"Federal Reserve Bank of New York · Survey of Market Expectations",url:"https://www.newyorkfed.org/markets/market-intelligence/survey-of-market-expectations",
      attribution:"© "+years+" Federal Reserve Bank of New York. Content from the New York Fed subject to the Terms of Use at newyorkfed.org. Markets Group, Survey of Market Expectations.",
      usage:"The Daily Consensus calculation from the dealer panel.",
      frequency:"FOMC cycle",retrievedAt,observedAt:current.responsesDue,releasedAt:current.posted,
      sha256:rateIdentity(documents)}};
}

export function validateDealerPolicy(signals:Signal[],cutoff:string){
  const rows=signals.filter(s=>s.id===DEALER_POLICY || s.dealerPolicy!==undefined);
  if(!rows.length)return;
  const [s]=rows;
  if(rows.length!==1 || !s.dealerPolicy || !isDeepStrictEqual(s,dealerPolicySignal(s.dealerPolicy,s.source.retrievedAt,cutoff)))
    throw Error("Changed dealer estimates or vote");
}
