import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {join} from "node:path";
import {setTimeout as wait} from "node:timers/promises";
import {fileURLToPath} from "node:url";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {revenueReleasePanel,revenueReviewPolicy,type ReleaseCompany} from "./revenue-release-panel.ts";
import {sentisenseCredential,sentisenseResponse} from "./sentisense.ts";
import {compareFiling,reportedRevenues,type Comparison} from "./revenue-filing.ts";
import {newYorkDate} from "./time.ts";

const plan="aecf2933112da7ae5de559cf0d5757b3cc9d7fd402d67fdc0ce8469e8b55cca9";
// Commitment to the four original private receipts, in the order fixed in
// 485cfc0. Reconstructing a local file and updating its checksum cannot
// replace an earlier estimate. Never fetch a substitute after sealing.
const commitments:Readonly<Record<string,string>>={
  aecf2933112da7ae5de559cf0d5757b3cc9d7fd402d67fdc0ce8469e8b55cca9:
    "701cb20d9ceac5b0f02b5b78f0bddece3978123e3e53da6b528c8f1cb01fcace"
};
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
const digest=(o:unknown)=>hash(JSON.stringify(o));
const stamp=()=>new Date().toISOString();
const directory=(root:string)=>join(root,".consensus/private-sentisense");
export const releaseDirectory=(root:string)=>join(directory(root),"next-revenue-december-v1");
const verifyScript=fileURLToPath(new URL("../../scripts/verify-revenue-holdings.py",import.meta.url));
const route=(c:ReleaseCompany)=>"analyst/"+c.ticker+"/estimates";
const name=(s:string)=>s.toUpperCase().replace(/ *\/DE\/$/,"").replace(/[^A-Z0-9]/g,"");
const date=(d:string)=>typeof d==="string" && /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) &&
  new Date(d).toISOString().slice(0,10)===d;
type Document={route:string;text:string;retrievedAt:string;sha256:string};
type Receipt={plan:string;holdings:string;startedAt:string;estimate:Document;sha256:string};
type Position={fund:string;isin:string;company:string;verifiedAt:string;asOf:string;accepted:string;accession:string;filing:string;index:string};
type Options={scheduled:boolean;receive?:typeof sentisenseResponse;pause?:(ms:number)=>Promise<void>};

function validate(ok:unknown,stage:string):asserts ok {
  if(!ok)throw Error("Revenue comparison needs review · "+stage);
}
function decode(d:Document|null,expected:string,cutoff:string,cap=100_000) {
  validate(d && Object.keys(d).sort().join()==="retrievedAt,route,sha256,text" && d.route===expected &&
    rangeInstant(d.retrievedAt) && d.retrievedAt<=cutoff && d.retrievedAt<=stamp() && typeof d.text==="string" &&
    Buffer.byteLength(d.text)<=cap && !/ss_live_|keep-url|api_key|claim_token/i.test(d.text) && hash(d.text)===d.sha256,"original");
  return JSON.parse(d.text);
}
async function verifyUniverse(root:string,cutoff:string) {
  validate(digest(revenueReviewPolicy)===plan && rangeInstant(cutoff),"plan or cutoff");
  const files=join(directory(root),"issuer-universe-v1");
  const stocks=await readResearchReceipt<Document>(join(files,"2026-12-13.json"));
  const listings=await readResearchReceipt<Document>(join(files,"2026-12-13-sec.json"));
  const stockList=decode(stocks,"stocks",cutoff,1_500_000);
  const sec=decode(listings,"https://www.sec.gov/files/company_tickers_exchange.json",cutoff,1_500_000);
  validate(Array.isArray(stockList) && stockList.length===new Set(stockList).size &&
    sec.fields.join()==="cik,name,ticker,exchange" && Array.isArray(sec.data) &&
    [stocks!,listings!].every(d=>newYorkDate(d.retrievedAt)==="2026-12-13"),"stock directories");
  const holdings:Position[]=JSON.parse(execFileSync("python3",["-B",verifyScript,root],{
    timeout:20_000,encoding:"utf-8",maxBuffer:16_384,stdio:["ignore","pipe","pipe"]}));
  validate(holdings.length===6,"N-PORT count");
  for(const c of revenueReleasePanel) {
    const rows=sec.data.filter((r:unknown[])=>r[2]===c.ticker);
    validate(stockList.includes(c.ticker) && rows.length===1 && rows[0][0]===c.cik &&
      ["NYSE","Nasdaq"].includes(rows[0][3]),"SEC ticker");
    for(const fund of c.funds) {
      const matches=holdings.filter(p=>p.isin===c.isin && p.fund===fund);
      const h=matches[0];
      validate(matches.length===1 && name(h.company)===name(rows[0][1]) && date(h.asOf) &&
        Date.parse(h.asOf)<Date.parse(h.accepted) && Date.parse(h.accepted)<=Date.parse(h.verifiedAt) &&
        Date.parse(h.verifiedAt)<Date.parse(stocks!.retrievedAt) &&
        Date.parse(c.event)-Date.parse(h.asOf)<=155*86400000,"verified position");
    }
  }
  return {hash:digest([stocks!.sha256,listings!.sha256,holdings]),at:[stocks!.retrievedAt,listings!.retrievedAt].sort()[1]};
}

// Return only the state of the pre-event review. No estimate or recommendation
// leaves this process. Re-check the original quarter against the later filing.
export function inspectReleaseEstimate(c:ReleaseCompany,doc:Document,cutoff:string) {
  const raw=decode(doc,route(c),cutoff);
  const rows=raw.data?.estimates;
  validate(raw.data?.ticker===c.ticker && Array.isArray(rows) && rows.length>=1 && rows.length<=4 &&
    typeof raw.isPreview==="boolean" && (raw.isPreview?raw.previewReason==="PRO_REQUIRED":raw.previewReason===null) &&
    Number.isSafeInteger(raw.totalCount) && raw.totalCount>=rows.length &&
    newYorkDate(doc.retrievedAt)<revenueReviewPolicy.cutoffDay,"company or release clock");
  const current=rows.filter(x=>x.periodType===revenueReviewPolicy.quarter);
  if(current.length!==1)return {status:"quarter_missing"} as const;
  const [q]=current;
  if(q.periodLabel!==c.event)return {status:"report_date_differs"} as const;
  if(q.fiscalQuarter!==c.period || !date(q.fiscalPeriodEnd) || q.fiscalPeriodEnd>=newYorkDate(doc.retrievedAt) ||
     Date.parse(c.event)-Date.parse(q.fiscalPeriodEnd)>100*86400000)return {status:"period_differs"} as const;
  if(!Number.isSafeInteger(q.numberOfAnalystsRevenue) || q.numberOfAnalystsRevenue<revenueReviewPolicy.minimumAnalysts)
    return {status:"thin"} as const;
  if(![q.revenueLow,q.revenueMean,q.revenueHigh].every(v=>Number.isFinite(v) && v>0) ||
     !(q.revenueLow<=q.revenueMean && q.revenueMean<=q.revenueHigh))return {status:"range_unavailable"} as const;
  return {status:"captured",end:q.fiscalPeriodEnd} as const;
}

async function readOne(root:string,c:ReleaseCompany,universe:{hash:string;at:string},at:string) {
  const receipt=await readResearchReceipt<Receipt>(join(releaseDirectory(root),c.ticker+".json"));
  if(!receipt)return null;
  const {sha256,...packet}=receipt;
  validate(digest(packet)===sha256 && packet.plan===plan && packet.holdings===universe.hash &&
    rangeInstant(packet.startedAt) && packet.startedAt>=universe.at && packet.estimate.retrievedAt>=packet.startedAt &&
    Date.parse(packet.estimate.retrievedAt)-Date.parse(packet.startedAt)<60_000,"estimate receipt");
  const state=inspectReleaseEstimate(c,receipt.estimate,at);
  const estimate=state.status==="captured"?{at:receipt.estimate.retrievedAt,end:String(state.end),
    mean:Number(JSON.parse(receipt.estimate.text).data.estimates.find(
      (q:{periodType:string})=>q.periodType===revenueReviewPolicy.quarter).revenueMean)}:null;
  return {...state,estimate,at:receipt.estimate.retrievedAt,proof:sha256};
}
export function verifyRevenueCommitment(rows:ReadonlyArray<{ticker:string;at?:string;proof?:string}>) {
  validate(digest(revenueReviewPolicy)===plan && commitments[plan] &&
    digest([plan,rows.map(r=>[r.ticker,r.at,r.proof])])===commitments[plan],"sealed originals");
}
async function reviewReleases(root:string,at:string,capture:boolean) {
  const universe=await verifyUniverse(root,at);
  const rows=await Promise.all(revenueReleasePanel.map(async c=>{
    const item=await readOne(root,c,universe,at);
    return {ticker:c.ticker,funds:c.funds,period:c.period,event:c.event,kind:c.kind,notice:c.notice,
      ...item,estimate:item?.estimate,status:item?.status??(newYorkDate(at)<revenueReviewPolicy.cutoffDay?"pending":"missed")};
  }));
  if(commitments[plan])verifyRevenueCommitment(rows);
  const original=newYorkDate(at)>=revenueReviewPolicy.cutoffDay?reportedRevenues(root,at,capture):null;
  const asOf=capture?stamp():at;
  return {method:revenueReviewPolicy.method,rows:rows.map(({ticker,funds,period,event,kind,notice,status,estimate},i)=>{
    const filing:Comparison=!estimate?{state:"review"}:!original?{state:"scheduled"}:
      compareFiling(revenueReleasePanel[i],estimate,original[i],asOf);
    return {ticker,funds,period,event,kind,notice,status,filing};
  }),
    verified:rows.filter(x=>x.status==="captured").length,plan,sealed:Boolean(commitments[plan])};
}

export function revenueReleaseStatus(root:string,at=stamp()){
  return reviewReleases(root,at,false);
}
// Called only by the owner-side command under the publication lock.
export function collectRevenueResults(root:string){
  return reviewReleases(root,stamp(),true);
}

export async function captureReleaseEstimates(root:string,{scheduled,receive=sentisenseResponse,pause=wait}:Options) {
  if(commitments[plan]){
    await revenueReleaseStatus(root);
    return {status:"sealed",requests:0};
  }
  const at=stamp(),day=newYorkDate(at);
  if(day>=revenueReviewPolicy.cutoffDay)return {status:"closed",requests:0};
  const universe=await verifyUniverse(root,at);
  const folder=releaseDirectory(root);
  const access=await sentisenseCredential(directory(root));
  if(!access.apiKey || (scheduled && access.access!=="configured"))return {status:"access",requests:0};
  let requests=0;
  await durableDirectory(folder,0o700);
  for(const c of revenueReleasePanel){
    if(await readOne(root,c,universe,at)) continue;
    const attempt=join(folder,c.ticker+"-"+day+"-attempt.json");
    if(await readResearchReceipt(attempt))continue;
    if(requests)await pause(access.access==="temporary"?6700:2600);
    const startedAt=stamp();
    if(newYorkDate(startedAt)!==day)break;
    await durableJSON(attempt,{plan,startedAt},true);
    requests++;
    const {body,sha256,retrievedAt}=await receive(route(c),access.apiKey);
    const estimate={route:route(c),text:new TextDecoder("utf-8",{fatal:true}).decode(body),retrievedAt,sha256};
    inspectReleaseEstimate(c,estimate,stamp());
    const packet={plan,holdings:universe.hash,startedAt,estimate};
    await durableJSON(join(folder,c.ticker+".json"),{...packet,sha256:digest(packet)},true);
    validate(await readOne(root,c,universe,stamp()),"receipt verification");
  }
  return {status:"reviewed",requests};
}
