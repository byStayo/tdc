import { isDeepStrictEqual } from "node:util";
import { filingAvailable, secInstant } from "./manager-funds.ts";
import { INSTRUMENTS, type Signal, type Snapshot } from "./types.ts";
import { newYorkDate } from "./time.ts";

import { optionFilers, fundOrder, optionCover, optionETFs, sideLabel, optionPair, type OptionDisclosures } from "./fund-option-identity.ts";

export const ETF_CONTRACTS = "sec-registered-fund-options";
const dates=(s:string)=>/^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0,10)===s;
const keys=(x:object)=>Object.keys(x).sort().join();
const day=86_400_000;
const expiryDays=150;

export function fundOptionsSignal(records:OptionDisclosures,retrievedAt:string,sha256:string,cutoff:string):Signal {
  if (!Array.isArray(records) || records.length!==4 || !secInstant(cutoff) || !secInstant(retrievedAt) ||
      retrievedAt>cutoff || !/^[0-9a-f]{64}$/.test(sha256))
    throw Error("Expected two verified fund disclosures for each quarter");
  const [current,prior]=records.map(item=>item.period);
  const gap=(Date.parse(current)-Date.parse(prior))/day;
  if (gap<89 || gap>92 || Date.parse(cutoff)-Date.parse(current)>expiryDays*day ||
      new Set(records.map(r=>r.accession)).size!==4) throw Error("Stale or unmatched N-PORT quarters");
  const latest=records.map((r,i)=>{
    const fund=fundOrder[Math.floor(i/2)];
    const scope=optionFilers[fund].scope;
    const release=filingAvailable(r);
    if (keys(r)!=="accepted,accession,filed,fund,period,positions" || r.fund!==fund ||
        r.period!==(i%2?prior:current) || !dates(r.period) || !/-(03-31|06-30|09-30|12-31)$/.test(r.period) ||
        r.period<"2026-06-30" || r.period>=r.filed || newYorkDate(r.accepted)<=r.period || release>retrievedAt ||
        (i%2===1 && r.accepted>=records[i-1].accepted) || keys(r.positions)!==[...scope].sort().join())
      throw Error("Unexpected disclosure identity, date or holdings");
    for(const ticker of scope){
      const p=r.positions[ticker];
      if (!p || keys(p)!=="basisPoints,finalExpiry,lines" || !Number.isSafeInteger(p.lines) || p.lines<1 || p.lines>100 ||
          !Number.isSafeInteger(p.basisPoints) || p.basisPoints<0 || p.basisPoints>100_000 ||
          !dates(p.finalExpiry) || p.finalExpiry<=r.period ||
          Date.parse(p.finalExpiry)-Date.parse(r.period)>93*day || p.finalExpiry>=newYorkDate(release))
        throw Error("Unverified option amount or unexpired disclosure");
    }
    return {release,url:optionCover(fund,r.accession)};
  }).sort((a,b)=>b.release.localeCompare(a.release))[0];
  const change=optionETFs.map(ticker=>{
    const [now,then]=optionPair(records,ticker);
    return now.basisPoints-then.basisPoints;
  });
  const higher=change.filter(n=>n>0).length;
  const lower=change.filter(n=>n<0).length;
  return {
    id:ETF_CONTRACTS, family:"options", status:"available", title:"ETF options at two funds", shortLabel:"Reported options",
    instruments:[...INSTRUMENTS], directionalInstruments:[], scores:{daily:null,weekly:null,monthly:null},
    summary:`Between ${prior} and ${current}, the exercise amount relative to fund assets rose for ${higher} ETFs and fell for ${lower}. All contracts had expired by the time the funds filed.`,
    methodology:"Prospera Income ETF reported purchased puts on SPY and TLT. Allspring CoreBuilder Series EPI reported written calls on QQQ, IWM and DIA. For each ETF, multiply contracts by shares per contract and strike price, add across expirations and divide by the reporting fund’s net assets. Compare the same fund at both quarter ends.",
    limitation:"A historical snapshot of two portfolios. The amount at exercise differs from the premium and the change in value when prices move. These positions cannot establish market-wide open interest, dealer risk or a forecast.",
    series:[], unit:"% of assets", staleAfterDays:expiryDays, fundOptionReports:records,
    metrics:optionETFs.flatMap(t=>optionPair(records,t).map((entry,k)=>({label:t+" · "+sideLabel(t)+(k?" · Prior quarter":" · Latest quarter"),date:k?prior:current,
      unit:"% of assets",value:entry.basisPoints/100}))),
    source:{name:"SEC · Form N-PORT",url:latest.url,observedAt:current,releasedAt:latest.release,retrievedAt,sha256,
      frequency:"Quarterly",attribution:"US Securities and Exchange Commission, EDGAR. Allspring Funds Trust and Thrive Series Trust.",
      usage:"The Daily Consensus calculations from the funds’ public N-PORT filings."},
  };
}

export function validateFundOptions(signals:Signal[],cutoff:string) {
  const rows=signals.filter(s=>s.id===ETF_CONTRACTS || s.fundOptionReports!==undefined);
  if (!rows.length) return;
  const [s]=rows;
  if (rows.length!==1 || !s.fundOptionReports ||
      !isDeepStrictEqual(s,fundOptionsSignal(s.fundOptionReports,s.source.retrievedAt,s.source.sha256!,cutoff)))
    throw Error("Quarterly fund options differ from the checked reports");
}

export function replaceFundOptions(snapshot:Snapshot,row:Signal|null) {
  if (row && row.id!==ETF_CONTRACTS) throw Error("Different option comparison");
  const signals=[...snapshot.signals.filter(s=>s.id!==ETF_CONTRACTS),...(row?[row]:[])];
  validateFundOptions(signals,snapshot.cutoff);
  return {...snapshot,signals,sourcesAttempted:snapshot.sourcesAttempted+1};
}
