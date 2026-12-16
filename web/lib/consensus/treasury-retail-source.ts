import { createHash } from "node:crypto";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import type { PublicDocument } from "./calendars.ts";
import {
  nominalTreasuryAuctions, packTreasuryCatalogue, readAuctionNative, TREASURY_ANNOUNCED, TREASURY_AUCTIONED,
  treasuryField, unpackTreasuryCatalogue, verifyAuctionOriginal, type AuctionNative,
} from "./auction-dispersion-source.ts";
import { publicBytes, publicText, type Fetcher } from "./public-source.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { monthsApart, RETAIL_AUCTION_ID, retailAuctionSignal } from "./treasury-retail.ts";
import { newYorkDate } from "./time.ts";
import type { Signal } from "./types.ts";

type Auction = ReturnType<typeof nominalTreasuryAuctions>[number];
type Catalogue = ReturnType<typeof packTreasuryCatalogue>;
type Receipt = {
  schema:"treasury-retail-primary-v1"; announced:Catalogue; awarded:Catalogue; offers:Offer[]; originals:AuctionNative[];
};
type ApiRow=Record<string,string>;
const folder=(root:string)=>join(root,".consensus/private-treasury-retail");
const path=(root:string,month:string)=>join(folder(root),month+".json");
const now=()=>new Date().toISOString();
const seal=(raw:Receipt)=>createHash("sha256").update(JSON.stringify(raw)).digest("hex");

function money(raw:string) {
  if (typeof raw!=="string" || !/^(?:0|[1-9]\d{0,13})$/.test(raw) || Number(raw)%100!==0)
    throw Error("Unexpected Treasury par unit");
  return Number(raw);
}
type Awards={retail:number; competitive:number; noncompetitive:number; soma:number; total:number; foreign:number};
function readAmounts(c:ApiRow):Awards {
  if (c.treasuryRetailBidsAccepted!=="Yes" || c.somaInsideOfOfferingAmount!=="No" ||
      c.fimaNoncompetitiveInsideOfOfferingAmount!=="Yes" ||
      !(c.treasuryRetailInsideOfOfferingAmount==="" || c.treasuryRetailInsideOfOfferingAmount==="Yes"))
    throw Error("Unrecognized Treasury retail channel");
  const retail=money(c.retailNoncompetitiveParAwarded);
  const competitive=money(c.subtotalCompetitiveParAwardedInsideOfOfferingAmount);
  const noncompetitive=money(c.subtotalNoncompetitiveParAwardedInsideOfOfferingAmount);
  const soma=money(c.somaNoncompetitiveParAwarded);
  const total=money(c.grandTotalParAwarded);
  const foreign=money(c.fimaNoncompetitiveParAwarded);
  const awarded=money(c.primaryDealersCompetitiveParAwarded)+money(c.directBiddersCompetitiveParAwarded)+
    money(c.indirectBiddersCompetitiveParAwarded);
  if (awarded!==competitive || !competitive || !retail || retail+foreign>noncompetitive ||
      total!==competitive+noncompetitive+soma || !money(c.offeringAmount) ||
      Math.abs(total-soma-money(c.offeringAmount))>0.001*money(c.offeringAmount))
    throw Error("Treasury retail awards do not reconcile");
  return {retail,competitive,noncompetitive,soma,total,foreign};
}

// Compare matching issue stages, never adjacent 30-year issues of different sizes.
// Select the latest closed 30-year nominal sale first, without inspecting demand.
function selection(text:string, at:string,rolling=false) {
  const rows=nominalTreasuryAuctions(text).filter(r=>r.close<=at);
  const latest=rows.filter(r=>r.tenor===30).sort((a,b)=>b.day.localeCompare(a.day))[0];
  if (!latest || Date.parse(at)-Date.parse(latest.day)>42*86400000) throw Error("No recent 30-year sale");
  const native:ApiRow[]=JSON.parse(text);
  const stage=(Number(latest.day.slice(5,7))+1)%3;
  const selected=[];
  const oldestAnnouncement=rows.map(row=>row.announced).sort()[0];
  for (const distance of [9,6,3,0]) {
    for (const tenor of [30,10]) {
      const match=rows.filter(r=>r.tenor===tenor && monthsApart(r.day,latest.day)===distance);
      // A rolling list can end in the middle of a pair. Keep every leg
      // that exists and verify omissions against the full result catalogue.
      if (rolling && distance!==0 && !match.length) continue;
      if (match.length!==1) throw Error("Missing or repeated auction in quarterly comparison");
      const row=match[0];
      const term=stage ? (tenor-1)+"-Year "+(12-stage)+"-Month" : tenor+"-Year";
      if (row.reopened!==(stage!==0) || row.description!==term+(tenor===30?" Bond":" Note") ||
          monthsApart(row.issue,row.maturity)!==tenor*12-stage ||
          !new RegExp("^R_"+row.day.replaceAll("-","")+"_[1-9][0-9]*[.]xml$").test(row.result))
        throw Error("Treasury tenor, stage or filename differs");
      const source=native.filter(s=>s.cusip===row.cusip && s.competitiveAuctionCloseDate===row.day+"T00:00:00");
      if (source.length!==1) throw Error("Missing Treasury row");
      const offer=source[0].treasuryOfferingAnnouncementXmlFileName;
      if (!new RegExp("^A_"+row.announced.replaceAll("-","")+"_[1-9][0-9]*[.]xml$").test(offer)) throw Error("Unexpected offer document");
      selected.push({row,offer,offering:money(source[0].offeringAmount),amounts:readAmounts(source[0])});
    }
  }
  return {month:latest.day.slice(0,7),oldestAnnouncement,selected};
}

export function verifyRetailOriginal(row:Auction, expected:Awards, doc:AuctionNative, cutoff:string) {
  verifyAuctionOriginal(row,doc,cutoff);
  const modern=doc.text.includes("<TreasuryAuctionResults>");
  const field=(key:string)=>treasuryField(doc.text,key);
  if (field(modern?"TreasuryRetailBidsAccepted":"TreasuryRetailTenderAccepted")!=="Y" ||
      (modern && (field("TreasuryRetailInsideOfOfferingAmount")!=="Y" || field("SOMAInsideOfOfferingAmount")!=="N" ||
        field("FIMANoncompetitiveInsideOfOfferingAmount")!=="Y")))
    throw Error("Unrecognized retail tender");
  const par=(name:string,legacy:string)=>money(field(modern?name:legacy));
  const values={
    retail:par("RetailNoncompetitiveParAwarded","TreasuryRetailAccepted"),
    competitive:par("SubtotalCompetitiveParAwardedInsideOfOfferingAmount","CompetitiveAccepted"),
    noncompetitive:par("SubtotalNoncompetitiveParAwardedInsideOfOfferingAmount","NonCompetitiveAccepted"),
    soma:par("SOMANoncompetitiveParAwarded","SOMAAccepted"),
    total:par("GrandTotalParAwarded","TotalAccepted"),
    foreign:par("FIMANoncompetitiveParAwarded","FIMAAccepted"),
  };
  const {retail,competitive,noncompetitive,soma,total,foreign}=values;
  const accepted=(kind:string)=>money(field(kind+"NoncompetitiveParAwarded"));
  if (!isDeepStrictEqual(values,expected) || total!==competitive+noncompetitive+soma ||
      (modern && (retail+foreign+accepted("PrimaryDealers")+accepted("DirectBidders")+accepted("IndirectBidders")!==noncompetitive ||
        money(field("TotalParAwardedInsideOfOfferingAmount"))!==total-soma ||
        money(field("TotalParAwardedOutsideOfOfferingAmount"))!==soma)))
    throw Error("Retail or total award differs from the original result");
  // Round once to 0.01 bp. Every operand stays below the exact integer bound.
  if (!Number.isSafeInteger(retail*1_000_000)) throw Error("Unusually large Treasury retail award");
  return {date:row.day,value:Math.round(retail*1_000_000/(total-soma))/100};
}


type Offer = PublicDocument & {url:string};
export async function readRetailRelease(url:string,fetcher:Fetcher=fetch):Promise<AuctionNative> {
  if (!/^https:\/\/www\.treasurydirect\.gov\/xml\/A_\d{8}_[1-9]\d*\.xml$/.test(url)) return readAuctionNative(url,fetcher);
  const {bytes,sha256,retrievedAt}=await publicBytes(url,fetcher,128*1024,"application/xml,text/xml");
  return {url,sha256,retrievedAt,text:new TextDecoder("utf-8",{fatal:true}).decode(bytes),lastModified:null};
}

export function checkTreasuryOffer(row:Auction, offer:string, expected:number, doc:Offer, cutoff:string) {
  const source=doc.text.replace(/^\s*<\?xml\s[^<>]*\?>\s*/, "").trim();
  const current=source.startsWith("<Data>") && source.endsWith("</Data>");
  if (!rangeInstant(doc.retrievedAt) || doc.retrievedAt>cutoff || newYorkDate(doc.retrievedAt)<row.announced ||
      doc.url!=="https://www.treasurydirect.gov/xml/"+offer || Buffer.byteLength(doc.text)>128*1024 ||
      doc.sha256!==createHash("sha256").update(doc.text).digest("hex") ||
      /<!DOCTYPE|<!ENTITY|<!\[CDATA\[|<!--/i.test(source) ||
      (!current && (!/^<td:AuctionData\s[^>]*\bxmlns:td="http:\/\/www\.treasurydirect\.gov\/"/.test(source) || !source.endsWith("</td:AuctionData>"))))
    throw Error("Invalid Treasury offering original");
  const issue=treasuryField(source,current?"TreasuryOfferingAnnouncement":"AuctionAnnouncement");
  const tag=(key:string)=>treasuryField(issue,key);
  const amount=tag("OfferingAmount");
  const dollars=current?money(amount):/^[1-9]\d{0,2}\.\d{3}$/.test(amount)?Number(amount.replace(".",""))*1_000_000:NaN;
  if (dollars!==expected || tag("CUSIP")!==row.cusip || tag("AnnouncementDate")!==row.announced ||
      tag("MaturityDate")!==row.maturity || tag("IssueDate")!==row.issue ||
      tag(current?"CompetitiveAuctionCloseDate":"AuctionDate")!==row.day ||
      tag(current?"Reopening":"ReOpeningIndicator")!==(row.reopened?"Y":"N") ||
      tag(current?"InflationProtected":"InflationIndexSecurity")!=="N" || tag("FloatingRate")!=="N" ||
      tag(current?"TreasuryRetailBidsAccepted":"TreasuryRetailTenderAccepted")!=="Y" ||
      tag("SecurityType").toLowerCase()!==(row.tenor===30?"bond":"note"))
    throw Error("Treasury offering date, identity or amount differs");
}

// Only the announcement catalogue has a shorter rolling history. It must
// contain both current auctions. The results catalogue and both original
// releases independently identify all eight sales, even outside that window.
function checkAnnouncement(announced:ReturnType<typeof selection>,awarded:ReturnType<typeof selection>) {
  const overlap=awarded.selected.filter(({row})=>row.announced>announced.oldestAnnouncement ||
    row.day.startsWith(awarded.month) ||
    (row.announced===announced.oldestAnnouncement && announced.selected.some(item=>item.row.cusip===row.cusip)));
  if (!isDeepStrictEqual(announced.selected,overlap) || announced.month!==awarded.month)
    throw Error("Announced and auctioned Treasury retail results differ");
}


export function replayRetailSource(receipt:Receipt,cutoff:string) {
  if (receipt.schema!=="treasury-retail-primary-v1" || !rangeInstant(cutoff) || receipt.originals.length!==8 || receipt.offers.length!==8)
    throw Error("Expected eight original retail auctions");
  const first=unpackTreasuryCatalogue(receipt.announced,cutoff);
  const second=unpackTreasuryCatalogue(receipt.awarded,cutoff);
  const panel=selection(second,receipt.awarded.retrievedAt);
  checkAnnouncement(selection(first,receipt.announced.retrievedAt,true),panel);
  const points=panel.selected.map(({row,amounts,offer,offering},i)=>{
    checkTreasuryOffer(row,offer,offering,receipt.offers[i],cutoff);
    return verifyRetailOriginal(row,amounts,receipt.originals[i],cutoff);
  });
  const retrievedAt=[receipt.announced,receipt.awarded,...receipt.offers,...receipt.originals].map(r=>r.retrievedAt).sort().at(-1)!;
  const signal=retailAuctionSignal({bonds:points.filter((_,i)=>i%2===0),notes:points.filter((_,i)=>i%2===1),
    retrievedAt,sha256:seal(receipt)},cutoff);
  return {signal,panel};
}

export async function collectRetailSource(root:string,
  calendar?:PublicDocument,read:(url:string)=>Promise<PublicDocument>=publicText,
  original:(url:string)=>Promise<AuctionNative>=readRetailRelease) {
  const doc=calendar ?? await read(TREASURY_ANNOUNCED);
  const announced=packTreasuryCatalogue(doc);
  const expected=selection(unpackTreasuryCatalogue(announced,now()),doc.retrievedAt,true);
  const location=path(root,expected.month);
  const existing=await readResearchReceipt<Receipt>(location);
  if (existing) {
    const verified=replayRetailSource(existing,now());
    checkAnnouncement(expected,verified.panel);
    return verified.signal;
  }
  const awarded=packTreasuryCatalogue(await read(TREASURY_AUCTIONED));
  const panel=selection(unpackTreasuryCatalogue(awarded,now()),awarded.retrievedAt);
  checkAnnouncement(expected,panel);
  const originals:AuctionNative[]=[],offers:Offer[]=[];
  for(const {row,amounts,offer,offering} of panel.selected) {
    const source=await original("https://www.treasurydirect.gov/xml/"+offer);
    checkTreasuryOffer(row,offer,offering,source,now());
    offers.push(source);
    const native=await original("https://www.treasurydirect.gov/xml/"+row.result);
    verifyRetailOriginal(row,amounts,native,now());
    originals.push(native);
  }
  const receipt:Receipt={schema:"treasury-retail-primary-v1",announced,awarded,offers,originals};
  const {signal}=replayRetailSource(receipt,now());
  await durableDirectory(folder(root),0o700);
  await durableJSON(location,receipt,true);
  return signal;
}

export async function loadRetailSource(root:string,cutoff:string):Promise<Signal|null>{
  if (!rangeInstant(cutoff)) throw Error("Unknown retail cutoff");
  const d=new Date(newYorkDate(cutoff).slice(0,7)+"-01T00:00:00Z");
  for (let i=0;i<2;i++,d.setUTCMonth(d.getUTCMonth()-1)) {
    const month=d.toISOString().slice(0,7);
    const receipt=await readResearchReceipt<Receipt>(path(root,month));
    if (!receipt || receipt.announced.retrievedAt>cutoff) continue;
    const {panel,signal}=replayRetailSource(receipt,cutoff);
    if (panel.month!==month) throw Error("Wrong retail award month");
    return signal;
  }
  return null;
}

export async function verifyRetailSource(root:string, signals:Signal[], cutoff:string) {
  const signal=signals.find(s=>s.id===RETAIL_AUCTION_ID);
  if (signal && !isDeepStrictEqual(signal,await loadRetailSource(root,cutoff)))
    throw Error("Treasury retail comparison lacks matching originals");
}
