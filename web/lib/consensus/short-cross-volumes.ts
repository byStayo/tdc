import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { exchangeSession } from "./exchange-calendar.ts";
import type { loadListingCloses } from "./market-history-auctions.ts";
import { readResearchReceipt } from "./research-price-capture.ts";

type Closing = NonNullable<Awaited<ReturnType<typeof loadListingCloses>>>;
type Stats = { source:string; status:number; date:string; receivedAt:string; sha256:string; contentType:string; body:string };
const usDay=(day:string)=>day.slice(5,7)+"/"+day.slice(8)+"/"+day.slice(0,4);
const header="Date,Symbol,ListingMarket,OpeningCross,ClosingCross,IntradayCross,";

// These official public statistics contain quantities, never auction prices.
// Use them only to corroborate a dated closing execution, without disclosing
// volumes or upgrading the existing price or corporate-action evidence.
export function verifiedShortCrossCounts(c:Stats, listing:Closing, session:string, asOf:string) {
  const clock=exchangeSession(session);
  const matches=listing.rows.filter(r=>r.session===session);
  const d=Date.parse(c.date);
  const source="https://www.nasdaqtrader.com/files/crosses/CrossStats"+session.replaceAll("-","")+".txt";
  if (!clock || Date.parse(clock.closeAt)-Date.parse(clock.openAt)!==210*60_000 ||
      !["QQQ","TLT"].includes(listing.symbol) || matches.length!==1 || !matches[0].earlyClose ||
      !Number.isSafeInteger(matches[0].shares) || matches[0].shares<100 ||
      new Date(asOf).toISOString()!==asOf || new Date(c.receivedAt).toISOString()!==c.receivedAt ||
      new Date(listing.receivedAt).toISOString()!==listing.receivedAt || c.receivedAt>asOf || listing.receivedAt>asOf || listing.receivedAt<clock.closeAt ||
      c.source!==source || c.contentType!=="text/plain" || c.status!==200 ||
      !Number.isFinite(d) || new Date(d).toUTCString()!==c.date || d<Date.parse(clock.closeAt) ||
      Math.abs(Date.parse(c.receivedAt)-d)>90_000 || typeof c.body!=="string" || c.body.length>1_500_000)
    throw Error("Invalid short-session cross volume reference");
  const bytes=Buffer.from(c.body,"base64");
  if (bytes.toString("base64")!==c.body || createHash("sha256").update(bytes).digest("hex")!==c.sha256)
    throw Error("Changed cross volume original");
  const [head,rule,...lines]=new TextDecoder("utf-8",{fatal:true}).decode(bytes).trimEnd().split(/\r?\n/);
  if (head.split(",").map(v=>v.trim()).join(",")!==header ||
      rule!=="----------,------,-------------,------------,------------,-------------,")
    throw Error("Unknown cross volume layout");
  const records=lines.map(line=>line.split(",").map(v=>v.trim()));
  if (records.some(r=>r.length!==7 || r[0]!==usDay(session) || r[6]!=="" || !r[1]) ||
      new Set(records.map(r=>r[1])).size!==records.length) throw Error("Mixed or duplicate cross volumes");
  const refs=records.filter(r=>r[1]===listing.symbol);
  if (refs.length!==1 || refs[0][2]!=="" || !refs[0].slice(3,5).every(value=>
      /^[1-9]\d*$/.test(value) && Number.isSafeInteger(+value) && +value>=100))
    throw Error("Missing full-lot cross volumes");
  return {opening:+refs[0][3],closing:+refs[0][4],closingVolumeMatches:+refs[0][4]===matches[0].shares};
}

export function compareShortCrossVolume(c:Stats, listing:Closing, session:string, asOf:string) {
  const {closingVolumeMatches}=verifiedShortCrossCounts(c,listing,session,asOf);
  return {fund:listing.symbol,session,openingVolumeConfirmed:true,closingVolumeMatches,
    openingPriceVerified:false,settlement:false,receivedAt:c.receivedAt};
}

// Only replay retained volume originals. This introduces no automatic
// requests to exchange websites and cannot make a missing opening print.
export async function checkSavedCrossVolumes(root:string, listing:Closing) {
  return Promise.all(listing.rows.filter(r=>r.earlyClose).map(async ({session})=>{
    const ref={fund:listing.symbol,session};
    try {
      const receipt=await readResearchReceipt<Stats>(resolve(root,".consensus/private-nasdaq-crosses","volumes-"+session+".json"));
      if (!receipt) return {...ref,status:"missing" as const};
      const check=compareShortCrossVolume(receipt,listing,session,new Date().toISOString());
      return {...check,status:check.closingVolumeMatches ? "matched" as const : "difference" as const};
    } catch { return {...ref,status:"unverified" as const}; }
  }));
}
