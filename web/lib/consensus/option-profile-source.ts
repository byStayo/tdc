import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";
import { publicDate } from "../public-normalization.ts";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { trailingExchangeSessions } from "./exchange-calendar.ts";
import { OCC_VOLUME_SYMBOLS as funds } from "./occ-volume.ts";
import { hasProfiles, optionProfile, profileId, validateOptionProfiles, type ProfileFund } from "./option-profile.ts";
import { priorRegularDay } from "./regular-daily-delivery.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { newYorkDate } from "./time.ts";
import type { Signal } from "./types.ts";

const iv = ["atmIv","atmIv60","atmIv90","iv25p","iv25c"] as const;
const count = ["putOi","callOi","putVol","callVol"] as const;
type Row = {date:string} & Record<typeof iv[number] | typeof count[number] | "skew25d",number>;
type Ratio = [bigint,bigint];
type Report = {symbol:ProfileFund; retrievedAt:string; sha256:string; rows:number; session:Row};
type Daily = {schemaVersion:number; reportDate:string; startedAt:string; capturedAt:string; reports:Report[]};
export type OptionDelivery = {symbol:ProfileFund; route:string; retrievedAt:string; text:string; sha256:string};
const version="option-history-pressure-v1";
type Packet = {version:string; reportDate:string; dailyHash:string; originals:OptionDelivery[]; capturedAt:string};
type Receipt = {packet:Packet; sha256:string};
const folder=(root:string)=>join(root,".consensus/private-sentisense");
const windows=(root:string)=>join(folder(root),"option-windows-v1");
const sha=(t:string)=>createHash("sha256").update(t).digest("hex");
const digest=(input:unknown)=>sha(JSON.stringify(input));
export const optionHistoryRoute=(symbol:ProfileFund)=>"stocks/"+symbol+"/options/history?window=1y";
export const dailyOptionFile=(root:string,day:string)=>join(folder(root),"daily",day+".json");
const windowFile=(root:string,day:string)=>join(windows(root),day+".json");

function parseRow(r:Row,expected:string):Row {
  if (!r || r.date!==expected || !iv.every(k=>Number.isFinite(r[k]) && r[k]>0 && r[k]<=100 &&
       Math.round(r[k]*1e4)/1e4===r[k]) ||
      !count.every(k=>Number.isSafeInteger(r[k]) && r[k]>=0) ||
      !Number.isFinite(r.skew25d) || Math.abs(r.skew25d-(r.iv25p-r.iv25c))>0.00011)
    throw Error("Options session has invalid IV, skew or count fields");
  return Object.fromEntries((["date",...iv,"skew25d",...count] as const).map(k=>[k,r[k]])) as Row;
}

function history(doc:OptionDelivery, symbol:ProfileFund, day:string, cutoff:string) {
  if (!rangeInstant(doc.retrievedAt) || doc.retrievedAt>cutoff || priorRegularDay(doc.retrievedAt)!==day ||
      doc.symbol!==symbol || doc.route!==optionHistoryRoute(symbol) || !doc.text ||
      Buffer.byteLength(doc.text)>400_000 || /ss_live_|keep-url|api_key|claim_token/i.test(doc.text) ||
      sha(doc.text)!==doc.sha256) throw Error("Invalid options document identity, time or fingerprint");
  const body=JSON.parse(doc.text), data=body?.data;
  const rows:Row[]=data?.series;
  if (body?.isPreview!==false || body.previewReason!==null || data?.ticker!==symbol ||
      data.window!=="1y" || !Array.isArray(rows) ||
      !rows.length || rows.length>252 || rows.at(-1)?.date!==day ||
      rows.some((r,i)=>!r || typeof r.date!=="string" || publicDate(r.date)!==r.date || (i>0 && rows[i-1].date>=r.date)))
    throw Error("Unexpected options window, ticker or last trading date");
  return rows;
}

export function dailyOptionReport(doc:OptionDelivery, symbol:ProfileFund, day:string, cutoff:string):Report {
  const rows=history(doc,symbol,day,cutoff);
  const {retrievedAt,sha256}=doc;
  return {symbol,retrievedAt,sha256,rows:rows.length,session:parseRow(rows.at(-1)!,day)};
}

export function verifyDailyOptionFile(saved:Daily,day:string,cutoff:string) {
  if (saved.schemaVersion!==1 || saved.reportDate!==day || !rangeInstant(cutoff) ||
      !rangeInstant(saved.startedAt) || !rangeInstant(saved.capturedAt) ||
      priorRegularDay(saved.startedAt)!==day || saved.startedAt>saved.capturedAt || saved.capturedAt>cutoff ||
      !Array.isArray(saved.reports) || saved.reports.length!==funds.length ||
      saved.reports.some((row,i)=>row.symbol!==funds[i] || !/^[a-f0-9]{64}$/.test(row.sha256) ||
        !rangeInstant(row.retrievedAt) || row.retrievedAt<saved.startedAt || row.retrievedAt>saved.capturedAt ||
        !Number.isSafeInteger(row.rows) || row.rows<1 || row.rows>252 ||
        !isDeepStrictEqual(parseRow(row.session,day),row.session))) throw Error("Invalid saved options session");
}

export async function readDailyOptions(root:string,day:string,cutoff:string) {
  const saved=await readResearchReceipt<Daily>(dailyOptionFile(root,day));
  if (saved) verifyDailyOptionFile(saved,day,cutoff);
  return saved;
}

// Integer products retain exact ties across volume scales and avoid
// floating-point rank differences for the same decimal IV ratio.
function components(r:Row):Record<"turnover"|"skew"|"term",Ratio> {
  const [p,c,pi,ci]=[r.putVol,r.callVol,r.putOi,r.callOi].map(BigInt);
  if ([p,c,pi,ci].some(x=>x<=0n)) throw Error("A missing option side cannot supply the profile");
  const base=(k:typeof iv[number])=>BigInt(Math.round(r[k]*1e4));
  return {
    turnover:[p*ci-c*pi,(p+c)*(pi+ci)],
    skew:[base("iv25p")-base("iv25c"),base("atmIv")],
    term:[base("atmIv"),base("atmIv90")],
  };
}

export function profileBands(series:Row[],day:string) {
  const from=new Date(Date.parse(day)-110*86_400_000).toISOString().slice(0,10);
  const dates=trailingExchangeSessions(from,day).slice(-65);
  if (dates.length!==65 || dates.at(-1)!==day || series.length<dates.length)
    throw Error("Need the 65 exact exchange sessions for an option profile");
  const rows=series.slice(-65).map((row,i)=>components(parseRow(row,dates[i])));
  const band=(key:keyof typeof rows[number])=>{
    const [a,b]=rows[64][key];
    let twiceRank=0;
    for (const r of rows.slice(0,60)) {
      const [c,d]=r[key], diff=a*d-c*b;
      twiceRank+=diff>0n ? 2 : diff===0n ? 1 : 0;
    }
    return Math.min(5,1+Math.floor(twiceRank/24));
  };
  return {turnover:band("turnover"),skew:band("skew"),term:band("term")};
}

function derive(receipt:Receipt,daily:Daily,cutoff:string) {
  const {packet,sha256}=receipt, day=priorRegularDay(cutoff);
  if (packet.version!==version || packet.reportDate!==day || packet.dailyHash!==digest(daily) ||
      digest(packet)!==sha256 || !rangeInstant(packet.capturedAt) || packet.capturedAt>cutoff ||
      packet.capturedAt<daily.capturedAt || !Array.isArray(packet.originals) || packet.originals.length!==funds.length)
    throw Error("Options window receipt differs from the reviewed day");
  const stamp={session:day,retrievedAt:packet.capturedAt,sha256};
  return funds.map((symbol,i)=>{
    const doc=packet.originals[i];
    const rows=history(doc,symbol,day,packet.capturedAt);
    if (Date.parse(packet.capturedAt)-Date.parse(doc.retrievedAt)>5*60_000 ||
        newYorkDate(doc.retrievedAt)!==newYorkDate(packet.capturedAt) ||
        !isDeepStrictEqual(parseRow(rows.at(-1)!,day),daily.reports[i].session))
      throw Error("Options history does not match the original session, or exceeded the collection window");
    return optionProfile(symbol,profileBands(rows,day),stamp);
  });
}

export async function retainOptionWindow(root:string, originals:OptionDelivery[],at:string) {
  const reportDate=priorRegularDay(at);
  const daily=await readDailyOptions(root,reportDate,at);
  if (!daily) throw Error("Missing original daily options receipt");
  const packet={version,reportDate,dailyHash:digest(daily),originals,capturedAt:at};
  const receipt={packet,sha256:digest(packet)};
  const rows=derive(receipt,daily,at);
  await durableDirectory(windows(root),0o700);
  await durableJSON(windowFile(root,reportDate),receipt,true);
  return rows;
}

export type OptionEvidence={signal:Signal; rows:Row[]};
export function readOptionEvidence(root:string,cutoff:string):Promise<OptionEvidence[]> {
  return readRetainedOptionEvidence(root,priorRegularDay(cutoff),cutoff);
}

// An older window must reproduce at its own capture time. The caller's
// cutoff only limits which originals are available for a revision check.
export async function readRetainedOptionEvidence(root:string,day:string,cutoff:string):Promise<OptionEvidence[]> {
  if (!rangeInstant(cutoff) || publicDate(day)!==day) throw Error("Invalid options review date");
  const receipt=await readResearchReceipt<Receipt>(windowFile(root,day));
  if (!receipt || receipt.packet.capturedAt>cutoff) return [];
  const at=receipt.packet.capturedAt;
  if (priorRegularDay(at)!==day) throw Error("Mismatched options review session");
  const daily=await readDailyOptions(root,day,at);
  if (!daily) throw Error("Missing original daily options receipt");
  const profiles=derive(receipt,daily,at);
  return profiles.map((signal,i)=>({signal,rows:history(receipt.packet.originals[i],funds[i],day,receipt.packet.capturedAt)}));
}

export async function optionProfiles(root:string,cutoff:string) {
  return (await readOptionEvidence(root,cutoff)).map(e=>e.signal);
}

export async function verifyOptionOriginals(root:string, signals:Signal[], cutoff:string) {
  validateOptionProfiles(signals,cutoff);
  if (!signals.some(hasProfiles)) return [];
  const items=await readOptionEvidence(root,cutoff);
  const verified=items.map(x=>x.signal);
  for (const s of funds) {
    const id=profileId(s);
    if (!isDeepStrictEqual(verified.find(r=>r.id===id),signals.find(r=>r.id===id)))
      throw Error("Option pressure does not match the original delivery");
  }
  return items;
}
