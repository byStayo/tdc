/** Treasury's current bill service. Only current award shares, never forecast outcomes. */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import type { PublicDocument } from "./calendars.ts";
import { TREASURY_AUCTIONED, treasuryDay, treasuryClock, treasuryField, packTreasuryCatalogue,
  unpackTreasuryCatalogue, readAuctionNative, type AuctionNative } from "./auction-dispersion-source.ts";
import { terms, weeklyChange } from "./weekly-bill-change.ts";
import { publicText, type Fetcher } from "./public-source.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { newYorkTimestamp } from "./time.ts";

type Row = Record<string,string>;
type Catalogue = ReturnType<typeof packTreasuryCatalogue>;
type Receipt = {
  version:"ordinary-weekly-bills-1"; announced:Catalogue; awarded:Catalogue; originals:AuctionNative[];
};
const hash = (s:string) => createHash("sha256").update(s).digest("hex");
const base = "https://www.treasurydirect.gov/xml/";
const maxAge = 6 * 86400000;
const path = (root:string) => join(root,".consensus/private-research/weekly-bill-shares");
const utc = (t:string) => !!t && Number.isFinite(Date.parse(t)) && new Date(t).toISOString() === t;

function requireValue(ok:unknown, label:string): asserts ok {
  if (!ok) throw Error("Treasury bill comparison: "+label);
}

function update(r:Row) {
  requireValue(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(r.updatedTimestamp), "catalogue clock");
  const instant = newYorkTimestamp(r.updatedTimestamp.replace(/[-:]/g,""));
  requireValue(instant, "New York revision time");
  return instant;
}
const saleDay = (r:Row) => treasuryDay(r.competitiveAuctionCloseDate);
const key = (r:Row) => saleDay(r)+"/"+r.securityTerm;
function catalogue(text:string, at:string) {
  const all:Row[] = JSON.parse(text);
  requireValue(Array.isArray(all) && all.length === 250, "expected the full rolling catalogue");
  const bills = all.filter(r=>r.type === "Bill" || r.securityType === "Bill");
  requireValue(bills.every(r=>r.securityType === "Bill" &&
    ((r.type === "CMB" && r.cashManagementBill === "Yes") ||
    (r.type === "Bill" && r.cashManagementBill === "No" && (terms.includes(r.securityTerm) || r.securityTerm === "52-Week")))), "unexpected term");
  const closed = bills.filter(r => r.cashManagementBill === "No" && terms.includes(r.securityTerm) &&
    treasuryClock(saleDay(r),r.competitiveAuctionCloseTime) <= at);
  requireValue(closed.length && new Set(closed.map(key)).size === closed.length, "absent or duplicate sale");
  return closed.sort((a,b)=>key(a).localeCompare(key(b)));
}

function select(data:Pick<Receipt,"announced"|"awarded">, asOf:string) {
  const {announced,awarded} = data;
  requireValue(utc(asOf) && Math.abs(Date.parse(announced.retrievedAt)-Date.parse(awarded.retrievedAt)) < 900000,
    "catalogue capture times");
  const offered = catalogue(unpackTreasuryCatalogue(announced,asOf),announced.retrievedAt);
  const paid = catalogue(unpackTreasuryCatalogue(awarded,asOf),awarded.retrievedAt);
  const date = saleDay(offered.at(-1)!);
  const ids = (a:Row[]) => a.filter(r=>saleDay(r)===date).map(key);
  requireValue(saleDay(paid.at(-1)!) === date && isDeepStrictEqual(ids(paid),ids(offered)) &&
    Date.parse(asOf)-Date.parse(date) < maxAge, "latest weekly auctions incomplete or stale");
  const groups = paid.filter(r=>saleDay(r)===date).map(r=>{
    const series = (rs:Row[]) => rs.filter(item=>item.securityTerm===r.securityTerm).slice(-5);
    const a = series(offered), b = series(paid);
    requireValue(a.length === 5 && b.length === 5, "missing same-term history");
    for (const [i,bill] of b.entries()) {
      const day = saleDay(bill);
      const file = bill.treasuryAuctionResultsXmlFileName;
      requireValue(isDeepStrictEqual(a[i],bill) && update(bill) >= treasuryClock(day,bill.competitiveAuctionCloseTime) &&
        update(bill) <= announced.retrievedAt && update(bill) <= awarded.retrievedAt &&
        /^R_\d{8}_[1-4]\.xml$/.test(file) && file.slice(2,10) === day.replaceAll("-",""), "sale differs across catalogues");
    }
    return b;
  });
  requireValue(groups.length <= 3 && new Set(groups.flat().map(r=>r.treasuryAuctionResultsXmlFileName)).size===5*groups.length,
    "unexpected bill grouping");
  return {date,groups};
}

export function currentBill(r:Row, original:AuctionNative, asOf:string) {
  const date = saleDay(r), term = r.securityTerm;
  const issue = treasuryDay(r.issueDate), maturity = treasuryDay(r.maturityDate);
  const close = treasuryClock(date,r.competitiveAuctionCloseTime);
  const days = (Date.parse(maturity)-Date.parse(issue))/86400000;
  const name = r.treasuryAuctionResultsXmlFileName;
  const modified = Date.parse(original.lastModified ?? "");
  requireValue(r.type==="Bill" && r.securityType==="Bill" && r.technique==="Auction" && r.cashManagementBill==="No" &&
    terms.includes(term) && r.securityTermWeek+"-Week"===term && r.securityDescription===term+" Bill" &&
    /^[0-9A-Z]{9}$/.test(r.cusip) && ["Yes","No"].includes(r.reopening) && issue>date &&
    String(days)===r.securityTermDay && Math.abs(+r.securityTermWeek*7-days)<=1 &&
    /^R_\d{8}_[1-4]\.xml$/.test(name) && name.slice(2,10)===date.replaceAll("-",""),"bill identity");
  const {text,sha256,retrievedAt} = original;
  requireValue(original.url===base+name && utc(asOf) && utc(retrievedAt) && retrievedAt<=asOf &&
    update(r)>=close && update(r)<=retrievedAt && modified>=Date.parse(close) && modified<=Date.parse(retrievedAt) &&
    hash(text)===sha256 && Buffer.byteLength(text)<=131072 && !text.includes("<!"), "original receipt "+date);
  const body = text.replace(/^\s*<\?xml [^<>]*\?>\s*/,"").trim();
  const parts = /^<Data>\s*<TreasuryAuctionResults>([\s\S]+)<\/TreasuryAuctionResults>\s*<\/Data>$/.exec(body);
  requireValue(parts && !/<\/?(?:Data|TreasuryAuctionResults)\b/.test(parts[1]), "unknown XML");
  const tag = (key:string) => treasuryField(parts[1],key);
  const identity:Row = {Technique:"Auction",SecurityDescription:r.securityDescription,SecurityType:"Bill",
    CompetitiveAuctionCloseDate:date,IssueDate:issue,MaturityDate:maturity,AnnouncementDate:treasuryDay(r.announcementDate),
    SecurityTermDay:r.securityTermDay,CUSIP:r.cusip,Reopening:r.reopening==="Yes"?"Y":"N",CashManagementBill:"N",
    TreasuryAuctionResultsPressReleaseFileName:name.replace(".xml",".pdf")};
  requireValue(treasuryClock(date,tag("CompetitiveAuctionCloseTime"))===close &&
    Object.entries(identity).every(([k,v])=>tag(k)===v), "security or timing differs");
  const field = (key:string) => key.replace(/^FIMA/,"Fima").replace(/^SOMA/,"Soma").replace(/^./,s=>s.toLowerCase());
  for (const k of ["SOMAInsideOfOfferingAmount","FIMANoncompetitiveInsideOfOfferingAmount","TreasuryRetailBidsAccepted",
    "TreasuryRetailInsideOfOfferingAmount","PrimaryDealersInsideOfOfferingAmount","DirectParticipantsInsideOfOfferingAmount",
    "IndirectParticipantsInsideOfOfferingAmount"]) {
    const flag = k.startsWith("SOMA") ? "No" : "Yes";
    requireValue(r[field(k)]===flag && tag(k)===flag[0],"offering treatment");
  }
  const par = (k:string) => {
    const raw = tag(k);
    requireValue(/^(?:0|[1-9]\d{0,13})$/.test(raw) && Number(raw)%100===0 && raw===r[field(k)], "par differs "+k);
    return Number(raw);
  };
  const amount = (type:string) => par(type+"ParAwarded");
  const subtotal = (type:string,where="Inside") => par("Subtotal"+type+"ParAwarded"+where+"OfOfferingAmount");
  const categories = ["PrimaryDealers","DirectBidders","IndirectBidders"];
  const bids = (cls:string) => categories.reduce((sum,s)=>sum+amount(s+cls),0);
  const supply = par("OfferingAmount");
  const retail = amount("RetailNoncompetitive"), soma = amount("SOMANoncompetitive");
  const other = bids("Noncompetitive")+amount("FIMANoncompetitive")+retail;
  const comp = bids("Competitive"), issued = comp+other;
  requireValue(retail>0 && comp>0 && supply>0 && comp===subtotal("Competitive") &&
    other===subtotal("Noncompetitive") && !subtotal("Competitive","Outside") &&
    soma===subtotal("Noncompetitive","Outside") && soma===par("TotalParAwardedOutsideOfOfferingAmount") &&
    issued===par("TotalParAwardedInsideOfOfferingAmount") && issued+soma===amount("GrandTotal") &&
    Math.abs(supply-issued)*1000 <= supply, "par totals");
  return {date,term,retail,issued,offered:supply};
}

export function replayBillShares(d:Receipt, asOf:string) {
  const {date,groups} = select(d,asOf);
  requireValue(d.version==="ordinary-weekly-bills-1" && d.originals.length===5*groups.length, "receipt count");
  const readings = groups.map((rows,j)=>{
    const sales = rows.map((row,i)=>currentBill(row,d.originals[5*j+i],asOf));
    const {term,retail,issued} = sales[4];
    const diff = weeklyChange(sales);
    const percent = 100*retail/issued;
    return {term,percent,priorGeometricMean:percent/Math.exp(diff.participation),...diff};
  });
  const average = (key:"supply"|"participation")=>readings.reduce((s,r)=>s+r[key],0)/readings.length;
  const retrievedAt = [d.awarded,d.announced,...d.originals].map(r=>r.retrievedAt).sort().at(-1)!;
  return {date,retrievedAt,readings,participation:average("participation"),supply:average("supply")};
}

export async function collectBillShares(root:string, announced:PublicDocument,
  read:(u:string)=>Promise<PublicDocument> = publicText, fetcher:Fetcher = fetch) {
  const directory = packTreasuryCatalogue(announced);
  const offered = catalogue(unpackTreasuryCatalogue(directory,new Date().toISOString()),directory.retrievedAt);
  const date = saleDay(offered.at(-1)!);
  const folder = path(root);
  const file = join(folder,date+".json");
  const saved = await readResearchReceipt<Receipt>(file);
  if (saved) {
    const first = replayBillShares(saved,new Date().toISOString());
    const termsToday = offered.filter(r=>saleDay(r)===date);
    const current = termsToday.map(r=>offered.filter(a=>a.securityTerm===r.securityTerm).slice(-5));
    requireValue(first.date===date && isDeepStrictEqual(current,select(saved,new Date().toISOString()).groups),
      "changed catalogue, retain original");
    return first;
  }
  const fields = {announced:directory,awarded:packTreasuryCatalogue(await read(TREASURY_AUCTIONED))};
  const {groups} = select(fields,new Date().toISOString());
  await durableDirectory(join(folder,"xml"),0o700);
  const doc:Receipt = {...fields,version:"ordinary-weekly-bills-1",originals:[]};
  for (const row of groups.flat()) {
    const name = row.treasuryAuctionResultsXmlFileName;
    const original = join(folder,"xml",name+"-"+hash(JSON.stringify(row))+".json");
    const previous = await readResearchReceipt<AuctionNative>(original);
    const raw = previous ?? await readAuctionNative(base+name,fetcher);
    currentBill(row,raw,new Date().toISOString());
    if (!previous) await durableJSON(original,raw,true);
    doc.originals.push(raw);
  }
  const result = replayBillShares(doc,new Date().toISOString());
  await durableJSON(file,doc,true);
  return result;
}

export async function billShares(root:string,asOf:string) {
  requireValue(utc(asOf),"cutoff");
  for (let n=0;n<7;n++) {
    const day = new Date(Date.parse(asOf)-n*86400000).toISOString().slice(0,10);
    const saved = await readResearchReceipt<Receipt>(join(path(root),day+".json"));
    if (saved) {
      const checkAt = [saved.announced,saved.awarded,...saved.originals].map(d=>d.retrievedAt).sort().at(-1)!;
      if (checkAt>asOf) continue;
      if (Date.parse(asOf)-Date.parse(day)>=maxAge) return null;
      const result = replayBillShares(saved,checkAt);
      requireValue(result.date===day,"wrong receipt date");
      return result;
    }
  }
  return null;
}
