import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { ETF_CASH_SOURCES, type CashDistribution } from "./corporate-adjustment.ts";
import { comparePrivatePriceTapes, EOD_REVIEW_DAYS } from "./december-price-review.ts";
import { exchangeSession, exchangeSessions } from "./exchange-calendar.ts";
import { readVerifiedPrivateRegularDaily } from "./free-regular-daily.ts";
import { digest } from "./history.ts";
import { KIBOT_PRICE_CITATION, kibotHistorySource, kibotRequestWindows, parseKibotDaily } from "./kibot.ts";
import { firstRateIssuerActionProof, marketHistoryActionCachePath, marketHistoryIssuerActionProofFromCapture,
  type MarketHistoryActionCapture } from "./market-history-actions.ts";
import { loadDailySplits } from "./market-history-auctions.ts";
import { tltNativeBar, type NativeOriginal } from "./market-history-settlement.ts";
import { REVIEW_FOLDER } from "./private-price-status.ts";
import { RANGE_FUNDS, rangeInstant, type RangeFund } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";

// A source qualification, independent of the outcome journal. The date range
// starts with the actual first issue. Reuse all overlapping native receipts.
export const ARCHIVE_DAYS=exchangeSessions("2026-11-03","2026-12-11");
const prefix=ARCHIVE_DAYS.filter(d=>d<EOD_REVIEW_DAYS[0]);
const end=ARCHIVE_DAYS.at(-1)!;
const dailyCutoff="2026-12-13T03:30:48.000Z";
const now=()=>new Date().toISOString();
const sha=(s:string)=>createHash("sha256").update(s).digest("hex");
const saved=async <T>(path:string)=>{
  const value=await readResearchReceipt<T>(path);
  if (!value) throw Error("Missing private source original");
  return value;
};
type Issuer={symbol:RangeFund;source:string;capturedAt:string;sha256:string;cash:CashDistribution[]};
type ActionFile={schemaVersion:number;capture:MarketHistoryActionCapture;sha256:string};
type Native={source:string;csv:string;sha256:string;receivedAt:string};
type OldNative={symbol:RangeFund;from:string;through:string;basis:string;source:string;csv:string;sha256:string;capturedAt:string};

function issuerHistory(root:string) {
  const {issuers}=JSON.parse(execFileSync("python3",["-B","scripts/collect-firstrate-inputs.py",end,
    "--cached-issuer-history-from","2026-01-01"],{cwd:root,encoding:"utf8",maxBuffer:200000,timeout:90_000})) as {issuers:Issuer[]};
  if (!Array.isArray(issuers) || issuers.length!==5 || issuers.some((r,i)=>
      r.symbol!==RANGE_FUNDS[i] || r.source!==ETF_CASH_SOURCES[r.symbol] || !/^[0-9a-f]{64}$/.test(r.sha256) ||
      !Number.isFinite(Date.parse(r.capturedAt)) || Date.parse(r.capturedAt)<=Date.parse(exchangeSession(end)!.closeAt) ||
      Date.parse(r.capturedAt)>Date.parse(dailyCutoff))) throw Error("Unverified post-close issuer file");
  return issuers;
}

async function actions(root:string,symbol:RangeFund,cash:CashDistribution[],capture:boolean) {
  const tlt=symbol==="TLT";
  if (tlt && capture) await firstRateIssuerActionProof(root,symbol,prefix[0],prefix.at(-1)!,cash,false,{reserveForBars:true});
  // Slices are disjoint even where the original vendor responses overlap.
  const segments=tlt?
    [["2026-11-03","2026-11-11"],["2026-11-12","2026-11-18"],["2026-11-19",end]]:
    [["2026-11-03","2026-11-20"],["2026-11-11","2026-11-25"],["2026-11-27",end]];
  let used=0;
  const receipts=[];
  for (const [start,through] of segments) {
    const file=await saved<ActionFile>(marketHistoryActionCachePath(root,symbol,start,through));
    if (file.schemaVersion!==1 || file.sha256!==digest(file.capture)) throw Error("Unverified corporate actions for "+symbol);
    const from=ARCHIVE_DAYS[used];
    const proof=marketHistoryIssuerActionProofFromCapture(symbol,from,through,cash,file.capture,now());
    if (proof.issuerMirrorCount || proof.primaryCount!==cash.filter(a=>a.session>=from && a.session<=through).length)
      throw Error("Missing independent cash and share checks for "+symbol);
    used+=exchangeSessions(from,through).length;
    receipts.push(proof.sha256);
  }
  if (used!==ARCHIVE_DAYS.length) throw Error("Corporate actions did not cover all archived sessions");
  return receipts;
}

async function firstWeek(root:string,symbol:RangeFund,split:boolean) {
  const store=resolve(root,".consensus/private-market-history");
  if (symbol==="TLT") {
    const records=await Promise.all(prefix.map(async day=>{
      const k=split?null:await readResearchReceipt<NativeOriginal>(resolve(root,".consensus/private-kibot/sources",day,"TLT-kibot.json"));
      return k??await saved<NativeOriginal>(resolve(store,"tlt-settlement/controls",day,split?"TLT-splits.json":"TLT-kibot.json"));
    }));
    return {rows:records.map((r,i)=>tltNativeBar(r,prefix[i],split,now())),sha256:digest(records)};
  }
  const from="2026-10-30",through="2026-11-20",basis=split?"split-only":"as-traded";
  const doc=await saved<OldNative>(resolve(store,"five-etf-qualification",[symbol,from,through,basis].join("-")+".json"));
  if (doc.symbol!==symbol || doc.basis!==basis || doc.from!==from || doc.through!==through ||
      doc.source!==KIBOT_PRICE_CITATION || !rangeInstant(doc.capturedAt) || doc.capturedAt>now() ||
      doc.capturedAt<=exchangeSession(through)!.closeAt || sha(doc.csv)!==doc.sha256) throw Error("Invalid first-week control for "+symbol);
  return {rows:parseKibotDaily(doc.csv,exchangeSessions(from,through)).filter(r=>prefix.includes(r.session)),sha256:digest(doc)};
}

// Existing guest originals are for one private source comparison only.
// This function cannot issue a new guest request or access an outcome.
async function controls(root:string,symbol:RangeFund,basis:"raw"|"splits") {
  const initial=await firstWeek(root,symbol,basis==="splits");
  const file=(days:string[])=>resolve(root,REVIEW_FOLDER,[symbol,basis,days[0],days.at(-1)].join("-")+".json");
  const proof=[initial.sha256],rows=[...initial.rows];
  for (const block of kibotRequestWindows(EOD_REVIEW_DAYS)) {
    const parts=block.length>1 && block.at(-1)===end && !await readResearchReceipt(file(block))?
      [block.slice(0,-1),block.slice(-1)]:[block];
    for (const days of parts) {
      const doc=await saved<Native>(file(days));
      if (Object.keys(doc).sort().join()!=="csv,receivedAt,sha256,source" ||
          doc.source!==kibotHistorySource(symbol,days[0],days.at(-1)!,basis) || !rangeInstant(doc.receivedAt) ||
          doc.receivedAt<=dailyCutoff || doc.receivedAt>now() || doc.sha256!==sha(doc.csv))
        throw Error("Unverified private control for "+symbol);
      rows.push(...parseKibotDaily(doc.csv,days));
      proof.push(digest(doc));
    }
  }
  return {rows,proof};
}

type Tape=Parameters<typeof comparePrivatePriceTapes>[2];
type Comparison=(fund:RangeFund, native:Tape, daily:Tape, cash:CashDistribution[])=>void;

// Keep raw records local to this offline check. Neither result contains a price.
export async function archivePriceSources(root:string,capture=false, compare?:Comparison) {
  if (capture && compare) throw Error("Exit checks require the existing frozen originals");
  if (prefix.length!==7 || ARCHIVE_DAYS.length!==28 || [...prefix,...EOD_REVIEW_DAYS].join()!==ARCHIVE_DAYS.join())
    throw Error("Changed first-issue calendar");
  const packet=await readVerifiedPrivateRegularDaily(root,dailyCutoff);
  const checks=[];
  for (const issuer of issuerHistory(root)) {
    const fund=issuer.symbol;
    const daily=packet.find(r=>r.fund===fund)!;
    const raw=await controls(root,fund,"raw"),splits=await controls(root,fund,"splits");
    const cash=issuer.cash.filter(a=>a.session>=ARCHIVE_DAYS[0] && a.session<=end);
    const receipt=await actions(root,fund,cash,capture);
    const second=await loadDailySplits(root,fund,EOD_REVIEW_DAYS[0],end);
    if (!second) throw Error("Missing existing split-only control for "+fund);
    const first=await loadDailySplits(root,fund,prefix[0],prefix.at(-1)!,{live:capture});
    if (!first) throw Error("Missing earlier split-only control for "+fund);
    const native={raw:raw.rows,splits:splits.rows};
    const regular={raw:daily.bars.filter(r=>r.session>=ARCHIVE_DAYS[0]),splits:[...first.bars,...second.bars]};
    const source=comparePrivatePriceTapes(fund,ARCHIVE_DAYS,native,regular,cash);
    compare?.(fund,native,regular,cash);
    checks.push({source,proof:digest({daily:daily.receiptSha256,issuer:issuer.sha256,receipt,
      basis:[first.sha256,second.sha256],raw:raw.proof,splits:splits.proof})});
  }
  return checks;
}
