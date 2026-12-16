import { isDeepStrictEqual } from "node:util";
import { rangeInstant } from "./regular-session-range.ts";
import { newYorkTimestamp } from "./time.ts";
import type { Point, Signal, Snapshot } from "./types.ts";

export const RETAIL_AUCTION_ID = "treasury-retail-bond-allotments";
const basis = "bp";
const lifetime = 42;
const middle = (a:number,b:number,c:number) => [a,b,c].sort((x,y)=>x-y)[1];

export function monthsApart(a:string,b:string) {
  return 12 * (Number(b.slice(0,4))-Number(a.slice(0,4))) + Number(b.slice(5,7))-Number(a.slice(5,7));
}

const isAuctionDay = (date:string) => typeof date==="string" && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10)===date &&
  [1,2,3,4,5].includes(new Date(date).getUTCDay());
const inRange = ({date,value}: Point) => isAuctionDay(date) && Number.isFinite(value) &&
  value>=0 && value<10000 && Math.round(100*value)/100===value;

export type RetailAwards = {
  bonds:Point[]; notes:Point[]; retrievedAt:string; sha256:string;
};

export function retailAuctionSignal({bonds,notes,retrievedAt,sha256}: RetailAwards,cutoff:string):Signal {
  if (!rangeInstant(cutoff) || !rangeInstant(retrievedAt) || retrievedAt>cutoff || !/^[0-9a-f]{64}$/.test(sha256) ||
      !Array.isArray(bonds) || !Array.isArray(notes) || bonds.length!==4 || notes.length!==4 ||
      ![...bonds,...notes].every(inRange) || bonds.some((b,i)=>
        (i>0 && monthsApart(bonds[i-1].date,b.date)!==3) ||
        monthsApart(notes[i].date,b.date)!==0 || notes[i].date>=b.date ||
        Date.parse(b.date)-Date.parse(notes[i].date)>7*86400000))
    throw Error("Unverified Treasury retail auction pair");
  const observedAt=bonds[3].date;
  const close=newYorkTimestamp(observedAt.replaceAll("-","")+"T130000");
  if (!close || retrievedAt<close || Date.parse(cutoff)-Date.parse(observedAt)>lifetime*86400000)
    throw Error("Treasury retail auction is late or stale");
  const pivot = (rows:Point[])=>middle(rows[0].value,rows[1].value,rows[2].value);
  const thirty=pivot(bonds),ten=pivot(notes);
  const stage=["new issues","first reopenings","second reopenings"][(Number(observedAt.slice(5,7))+1)%3];
  const numeric = (n:number)=>n.toFixed(2);
  const pp = (newest:number,median:number)=>numeric(newest)+" bp against "+numeric(median)+" bp";
  const summary="The Treasury retail channel received "+pp(bonds[3].value,thirty)+
    " for 30-year bonds and "+pp(notes[3].value,ten)+" for 10-year notes. Each comparison uses the median of three previous "+stage+".";
  return {
    id:RETAIL_AUCTION_ID,family:"retail",title:"Retail share of Treasury auctions",shortLabel:"Treasury retail demand",
    instruments:["TLT"],directionalInstruments:[],status:"available",staleAfterDays:lifetime,unit:basis,summary,
    series:bonds.map(({date,value})=>({date,value})),
    metrics:[
      {label:"30-year retail share",...bonds[3],unit:basis},
      {label:"30-year median at the same issue stage",value:thirty,date:bonds[2].date,unit:basis},
      {label:"10-year retail share",...notes[3],unit:basis},
      {label:"10-year median at the same issue stage",value:ten,date:notes[2].date,unit:basis},
      ...notes.slice(0,3).map(({date,value},i)=>({label:"10-year reference "+(i+1),date,value,unit:basis})),
    ],
    methodology:"Divide retail noncompetitive awards by total par awarded excluding Federal Reserve SOMA purchases. One basis point is 0.01% of par. Compare each maturity with its own three preceding quarterly auctions at the same issuance stage. Compare both Treasury catalogues where they overlap and verify each original announcement and result.",
    limitation:"Treasury’s retail channel covers a subset of noncompetitive bids. It does not measure all household holdings, ETF orders or secondary-market trades. The observations measure demand at auction.",
    source:{name:"U.S. Treasury · Auction results",url:"https://www.treasurydirect.gov/auctions/announcements-data-results/",
      observedAt, retrievedAt, releasedAt:null, sha256, frequency:"monthly",
      attribution:"The Daily Consensus calculations from TreasuryDirect nominal 30-year bond and 10-year note awards.",
      usage:"Public U.S. Treasury auction results. Figures are shares of par awarded."},
    scores:{daily:null,weekly:null,monthly:null},
  };
}

export function validateRetailAuction(signals:Signal[],cutoff:string) {
  const matches=signals.filter(s=>s.id===RETAIL_AUCTION_ID);
  if (!matches.length) return;
  const s=matches[0];
  if (matches.length!==1 || !s.source.sha256 || s.metrics.length!==7) throw Error("Invalid Treasury retail record");
  const notes=[...s.metrics.slice(4),s.metrics[2]].map(({date,value})=>({date,value}));
  const verified=retailAuctionSignal({bonds:s.series,notes,retrievedAt:s.source.retrievedAt,sha256:s.source.sha256},cutoff);
  if (!isDeepStrictEqual(verified,s)) throw Error("Altered Treasury retail comparison");
}

export function replaceRetailAuction(snapshot:Snapshot,reading:Signal|null) {
  if (reading && reading.id!==RETAIL_AUCTION_ID) throw Error("Unexpected Treasury retail source");
  const signals=snapshot.signals.filter(s=>s.id!==RETAIL_AUCTION_ID);
  if (reading) signals.push(reading);
  validateRetailAuction(signals,snapshot.cutoff);
  return {...snapshot,signals};
}
