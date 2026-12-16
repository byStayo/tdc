import {isDeepStrictEqual} from "node:util";
import {publicDate} from "../public-normalization.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {monthsApart} from "./treasury-retail.ts";
import type {Signal,Snapshot} from "./types.ts";

export const DEALER_OUTLOOK="treasury-dealer-supply-expectations";
export const DEALER_SURVEYS="https://home.treasury.gov/policy-issues/financing-the-government/quarterly-refunding/quarterly-refunding-archives/primary-dealer-auction-size-survey";
export const auctionGroups=["20-year (new)","20-year (reop)","30-year (new)","30-year (reop)"] as const;
export type DealerOutlook={date:string;respondents:number;target:number;means:number[]};
const lifetime=213;
const number=(n:number)=>Number.isFinite(n) && n>=1 && n<=100 && Math.round(10*n)/10===n;
const firstFY=(date:string)=>Number(date.slice(0,4))+(date.slice(5,7)==="10"?1:0);

export function dealerOutlookSignal(previous:DealerOutlook,current:DealerOutlook,stamp:{retrievedAt:string;sha256:string},cutoff:string,firstSeen?:string):Signal{
  // Dates are the last calendar day of the survey month. Neither the PDF
  // filename nor its modification date establishes the time of release.
  if(!rangeInstant(cutoff) || !rangeInstant(stamp.retrievedAt) || stamp.retrievedAt>cutoff ||
     !/^[a-f0-9]{64}$/.test(stamp.sha256) || [previous,current].some(r=>
       !/^20\d\d-(?:04-30|10-31)$/.test(r.date) || publicDate(r.date)!==r.date ||
       r.date>=stamp.retrievedAt.slice(0,10) || !Number.isSafeInteger(r.respondents) ||
       r.respondents<10 || r.respondents>60 || !Array.isArray(r.means) ||
       r.means.length!==4 || !r.means.every(number) || r.means[1]>=r.means[0] || r.means[3]>=r.means[2] ||
       r.target!==firstFY(current.date) || r.target<firstFY(r.date) || r.target>firstFY(r.date)+2) ||
     monthsApart(previous.date,current.date)!==6 || cutoff.slice(0,10)>=current.target+"-09-30" ||
     Date.parse(cutoff)-Date.parse(current.date)>lifetime*86400000)
    throw Error("Dealer survey horizon, timeliness or coupon estimates did not match");
  if (firstSeen!==undefined && (!rangeInstant(firstSeen) || firstSeen>stamp.retrievedAt ||
      firstSeen.slice(0,10)<=current.date))throw Error("Invalid first receipt of the dealer survey");
  const label="FY"+current.target;
  const fields=(r:DealerOutlook)=>[
    {label:"Responding primary dealers",date:r.date,value:r.respondents,unit:"firms"},
    {label:"Target fiscal year",date:r.date,value:r.target,unit:"FY"},
    ...auctionGroups.map((key,i)=>({label:key.replace("(reop)","reopening").replace("(new)","new issue")+" · "+label,
      date:r.date,value:r.means[i],unit:"USD bn"})),
  ];
  // Published trimmed means have one decimal place. Compute in tenths of a billion.
  const diff=current.means.map((v,i)=>Math.round(10*v)-Math.round(10*previous.means[i]));
  const value=diff.reduce((a,b)=>a+b,0)/40;
  const lower=diff.filter(v=>v<0).length,higher=diff.filter(v=>v>0).length;
  const shift=lower===4?"fell in all four categories":higher===4?"rose in all four categories":
    !lower && !higher?"were unchanged":"fell in "+lower+" categories and rose in "+higher;
  const summary="Primary dealers’ estimates for "+label+" year-end auction sizes "+shift+
    ". The average change per category was "+(value<0?"−":value>0?"+":"")+"$"+
    Math.abs(value).toLocaleString("en-US",{maximumFractionDigits:3})+" billion.";
  return {...(firstSeen!==undefined?{dealerFirstSeenAt:firstSeen}:{}),id:DEALER_OUTLOOK,family:"analysts",title:"Primary dealers’ long-bond supply forecasts",shortLabel:"Dealer forecasts",
    status:"available",instruments:["TLT"],directionalInstruments:[],scores:{daily:null,weekly:null,monthly:null},
    series:[{date:current.date,value}],unit:"USD bn",metrics:[...fields(previous),...fields(current)],staleAfterDays:lifetime,
    summary,methodology:"Compare Treasury’s two latest primary dealer surveys for the nearest common fiscal year-end. Average the four changes in trimmed mean auction size for new and reopened 20- and 30-year nominal bonds. Estimates exclude SOMA add-ons. Dates mark survey month-ends.",
    limitation:"The dealer group can change. These forecasts describe expected auction sizes. Actual issuance, Treasury yields and TLT returns can differ.",
    source:{name:"US Treasury · Primary Dealer Auction Size Survey",url:DEALER_SURVEYS,
      attribution:"The Daily Consensus calculations from the US Treasury Office of Debt Management survey.",
      usage:"Treasury aggregate expectations only. Exact publication times are unknown. Observations enter on verified retrieval.",
      observedAt:current.date,frequency:"twice yearly",releasedAt:null,...stamp}};
}

export function validateDealerOutlook(signals:Signal[],cutoff:string){
  if(signals.some(r=>r.id!==DEALER_OUTLOOK && r.dealerFirstSeenAt!==undefined))
    throw Error("Misplaced dealer survey clock");
  const rows=signals.filter(r=>r.id===DEALER_OUTLOOK||r.source.url===DEALER_SURVEYS);
  if(!rows.length)return;
  const [s]=rows;
  if(rows.length!==1 || s.metrics.length!==12)throw Error("Unexpected number of dealer outlooks or coverage measures");
  function period(index:number):DealerOutlook{
    const [dealers,year,...values]=s.metrics.slice(index,index+6);
    return {date:dealers.date,respondents:dealers.value,target:year.value,means:values.map(p=>p.value)};
  }
  const expected=dealerOutlookSignal(period(0),period(6),{retrievedAt:s.source.retrievedAt,sha256:s.source.sha256!},cutoff,s.dealerFirstSeenAt);
  if(!isDeepStrictEqual(s,expected))throw Error("Changed dealer outlook metrics");
}
export function replaceDealerOutlook(snapshot:Snapshot,row:Signal|null){
  if(row && row.id!==DEALER_OUTLOOK)throw Error("Unexpected survey replacement");
  const signals=[...snapshot.signals.filter(s=>s.id!==DEALER_OUTLOOK),...(row?[row]:[])];
  validateDealerOutlook(signals,snapshot.cutoff);
  return {...snapshot,signals,sourcesAttempted:snapshot.sourcesAttempted+1};
}
