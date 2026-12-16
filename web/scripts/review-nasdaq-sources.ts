/** Private reconciliation. No forecast, model, score, holdout or settlement ledger reads. */
import { execFileSync } from "node:child_process";
import { lstat, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { durableJSON } from "../lib/publication-storage.ts";
import type { CashDistribution } from "../lib/consensus/corporate-adjustment.ts";
import { EOD_REVIEW_DAYS as days } from "../lib/consensus/december-price-review.ts";
import { readVerifiedPrivateRegularDaily } from "../lib/consensus/free-regular-daily.ts";
import { digest } from "../lib/consensus/history.ts";
import { loadDailySplits, loadListingCloses } from "../lib/consensus/market-history-auctions.ts";
import { capturePlover, decodePlover, type PloverCapture } from "../lib/consensus/plover-price-research.ts";
import { compareSourceAgreement, decodeChartReceipt, type ChartReceipt } from "../lib/consensus/price-source-agreement.ts";
import { RANGE_FUNDS, type RangeFund } from "../lib/consensus/regular-session-range.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";
import { PRICE_REVIEW_METHOD as method, REVIEW_FOLDER, privatePriceSummary } from "../lib/consensus/private-price-status.ts";
import { checkSavedCrossVolumes } from "../lib/consensus/short-cross-volumes.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const folder=resolve(root,REVIEW_FOLDER);
const from=days[0], through=days.at(-1)!;
const args=process.argv.slice(2);
if (args.length && (args.length!==1 || args[0]!=="--fill-plover"))
  throw Error("Expected [--fill-plover] to request only missing delayed Plover blocks");
const fill=args.length===1;
const now=()=>new Date().toISOString();
const blocks=[days.slice(0,7),days.slice(7)];
const path=resolve(folder,"daily-comparison-v1.json");

async function summaryBlock(symbol:RangeFund, window:string[]) {
  const start=window[0], end=window.at(-1)!;
  const file=resolve(root,".consensus/private-plover/daily-reconciliation",`${symbol}-${start}-${end}.json`);
  const prior=await readResearchReceipt<PloverCapture>(file);
  if (!prior && !fill) throw Error("No Plover block for "+symbol+" through "+end);
  if (!prior) await pause(1000);
  const receipt=prior??await capturePlover(symbol,start,end);
  const bars=decodePlover(receipt,symbol,start,end,now()).map(({date,open,close})=>({session:date,open,close}));
  if (bars.length!==window.length || bars.some((r,i)=>r.session!==window[i]))throw Error("Incomplete summary window");
  if (!prior) await durableJSON(file,receipt,true);
  return {bars,proof:digest(receipt)};
}

async function run() {
  const asOf=now();
  const proof: {sha256:string;funds:number;sessions:number;windows:number;verifiedCash:Record<RangeFund,CashDistribution[]>}
    =JSON.parse(execFileSync("python3",["-B","scripts/verify-december-prices.py","--with-verified-cash"],
        {cwd:root,encoding:"utf8",timeout:60_000,maxBuffer:8192}));
  const original=await readResearchReceipt<{checked:{proof:{canonical:string;splitControl:string}}[]}>(
    resolve(folder,"report.json"));
  if (!original || proof.sha256!==digest(original) || proof.funds!==5 || proof.sessions!==21 || proof.windows!==195 ||
      Object.keys(proof.verifiedCash).sort().join()!==[...RANGE_FUNDS].sort().join())
    throw Error("Original action or share-basis checks changed");
  const {chosenAt}=JSON.parse(await readFile(resolve(root,"scripts/december-etf-source-review.json"),"utf8"));
  const daily=await readVerifiedPrivateRegularDaily(root,chosenAt);
  const checks=[];
  for(const [i,fund] of RANGE_FUNDS.entries()){
    const ref=daily[i], control=await loadDailySplits(root,fund,from,through,{live:false,asOf});
    if (ref.fund!==fund || ref.receiptSha256!==original.checked[i].proof.canonical ||
        !control || control.sha256!==original.checked[i].proof.splitControl)
      throw Error("Changed regular or split source for "+fund);
    const name=resolve(root,".consensus/private-sentisense/review-2026-12-13","chart-"+fund);
    const meta=await readResearchReceipt<ChartReceipt>(name+".json");
    const stat=await lstat(name+".bin");
    if(!meta || !stat.isFile() || (stat.mode&0o077) || !stat.size || stat.size>2_000_000)
      throw Error("Missing secure daily chart original");
    const chart=decodeChartReceipt(fund,meta,await readFile(name+".bin"),days,asOf);
    const pages=[];
    for(const block of blocks)pages.push(await summaryBlock(fund,block));
    const listing=(fund==="QQQ" || fund==="TLT")?await loadListingCloses(root,fund,"2026-11-19",through,{live:false,asOf}):null;
    const vols=listing ? await checkSavedCrossVolumes(root,listing) : [];
    if (listing && (vols.length!==1 || vols[0].session!=="2026-11-27" || vols[0].status!=="matched"))
      throw Error("Missing short-day execution volume for "+fund);
    const result=compareSourceAgreement(fund,days,{regular:ref.bars.filter(r=>r.session>=from),split:control.bars,
      chart,summary:pages.flatMap(p=>p.bars)},proof.verifiedCash[fund],
      listing ? {...listing,shortVolumeMatched:vols[0].status==="matched"} : null);
    checks.push({result,evidence:{chart:digest(meta),summary:pages.map(p=>p.proof),
      listing:listing?.sha256??null,shortCross:listing?digest(vols):null}});
  }
  const report={method,from,through,original:proof.sha256,checks};
  if (fill && !await readResearchReceipt(path)) await durableJSON(path,report,true);
  if (digest(await readResearchReceipt(path))!==digest(report)) throw Error("Daily comparison differs from its original");
  const stamp={method,sha256:digest(report),checkedAt:now()};
  privatePriceSummary(report,stamp,stamp.checkedAt);
  const mark=resolve(folder,"last-daily-replay.json");
  const saved=await readResearchReceipt<{method:string;sha256:string;checkedAt:string}>(mark);
  if (!saved) await durableJSON(mark,stamp,true);
  else privatePriceSummary(report,saved,stamp.checkedAt);
  return {method,from,through,privateOnly:true,approvedOutcomes:0,checks:checks.map(x=>x.result),sha256:stamp.sha256};
}

const release=await acquirePublicationLock(root,"compare-private-daily-sources");
let failure:{error:unknown}|undefined;
try {console.log(JSON.stringify(await run(),null,2));}
catch(error){failure={error};throw error;}
finally {await finishPublicationLock(release,failure);}
