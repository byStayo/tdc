/** Diagnostic for five outstanding fund dates. Read only, no price output. */
import {execFileSync} from "node:child_process";
import {readFile} from "node:fs/promises";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {readVerifiedPrivateRegularDaily} from "../lib/consensus/free-regular-daily.ts";
import {loadListingCloses,loadDailySplits} from "../lib/consensus/market-history-auctions.ts";
import {exchangeSession} from "../lib/consensus/exchange-calendar.ts";
import {readResearchReceipt} from "../lib/consensus/research-price-capture.ts";
import {verifiedShortCrossCounts} from "../lib/consensus/short-cross-volumes.ts";
import {REVIEW_FOLDER} from "../lib/consensus/private-price-status.ts";
import {digest} from "../lib/consensus/history.ts";
import {RANGE_FUNDS} from "../lib/consensus/regular-session-range.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const short="2026-11-27",through="2026-12-11";
const asOf=new Date().toISOString();
type Dates={fund:"TLT"|"QQQ"; session:string};
type Reading=Dates & {open:string;close:string};
type Row={proof:{canonical:string;splitControl:string}};
type Stats=Parameters<typeof verifiedShortCrossCounts>[0];

async function run(){
  if(process.argv.length!==2) throw Error("No arguments expected");
  // Reproduce the post-close issuer files and regular and split series. The
  // analyst cannot hand-enter either the reference or the cash adjustment.
  const proof=JSON.parse(execFileSync("python3",["-B","scripts/verify-december-prices.py","--with-verified-cash"],
    {cwd:root,encoding:"utf8",timeout:90_000,maxBuffer:8192,stdio:["ignore","pipe","ignore"]}));
  const report=await readResearchReceipt<{checked:Row[]}>(resolve(root,REVIEW_FOLDER,"report.json"));
  if (!report || proof.sha256!==digest(report) || proof.funds!==5 || proof.sessions!==21 || proof.windows!==195)
    throw Error("Changed independent review");
  const {chosenAt}=JSON.parse(await readFile(resolve(root,"scripts/december-etf-source-review.json"),"utf8"));
  const daily=await readVerifiedPrivateRegularDaily(root,chosenAt);
  const stats=await readResearchReceipt<Stats>(resolve(root,".consensus/private-nasdaq-crosses/volumes-"+short+".json"));
  if(!stats) throw Error("Missing short-day evidence");
  const controls=[];
  for(const fund of ["TLT","QQQ"] as const) {
    const ref=daily.find(r=>r.fund===fund);
    const expected=report.checked[RANGE_FUNDS.indexOf(fund)].proof;
    const listing=await loadListingCloses(root,fund,"2026-11-19",through,{asOf,live:false});
    const split=await loadDailySplits(root,fund,"2026-11-12",through,{asOf,live:false});
    if(!ref || !listing || !split || ref.receiptSha256!==expected.canonical || split.sha256!==expected.splitControl)
      throw Error("Different daily or split controls");
    const sizes=verifiedShortCrossCounts(stats,listing,short,asOf);
    if(!sizes.closingVolumeMatches) throw Error("Size conflict");
    for(const session of fund==="TLT"?["2026-11-23","2026-11-24","2026-11-25",short]:[short]) {
      const clock=exchangeSession(session)!;
      const regular=ref.bars.find(r=>r.session===session);
      const basis=split.bars.find(r=>r.session===session);
      const close=listing.rows.find(r=>r.session===session);
      if(!regular || !close || regular.open!==basis?.open || regular.close!==basis.close ||
          close.earlyClose!==(session===short) || clock.openAt.slice(11,19)!=="14:30:00" ||
          clock.closeAt.slice(11,19)!==(close.earlyClose?"18:00:00":"21:00:00") ||
          !Array.isArray(proof.verifiedCash[fund]) || proof.verifiedCash[fund].some((r:{session:string})=>r.session===session))
        throw Error("Unverified session or ex-date");
      controls.push({fund,session,open:regular.open,close:regular.close,openingShares:session===short?sizes.opening:null,
        closingShares:close.shares,listingClose:close.price});
    }
  }
  const verified:Reading[]=JSON.parse(execFileSync("python3",["-B","scripts/verify_trade_window.py"],{
    cwd:root,encoding:"utf8",input:JSON.stringify(controls),timeout:60_000,maxBuffer:4096,stdio:["pipe","pipe","ignore"]}));
  if(!Array.isArray(verified)||verified.length!==controls.length)throw Error("Wrong set of sessions");
  const known=new Set(["matched_window","unverified","missing","regular_difference","listing_difference"]);
  const dates=controls.map(({fund,session,open,close,listingClose,openingShares},i)=>{
    const r=verified[i];
    if(r.fund!==fund || r.session!==session || !known.has(r.open)|| !known.has(r.close)) throw Error("Wrong session");
    return {fund,session,splitMatches:true,issuerCashChecked:true,closingPrintChecked:true,
      shortCrossCountsChecked:openingShares!==null,regularEqualsListingClose:close===listingClose,
      sameDirectionFromRegularOpen:Math.sign(close-open)===Math.sign(listingClose-open),
      openingWindow:r.open,closingWindow:r.close};
  });
  return {scope:"private_windows_only",dates,finalCorrectionsVerified:false,approvedOutcomes:0};
}

try {
  const report=await run();
  console.log(JSON.stringify(report));
  if(report.dates.some(r=>r.openingWindow!=="matched_window"||r.closingWindow!=="matched_window"))process.exitCode=2;
} catch {
  console.error("Private trade checks withheld. Review the original issuer, daily, split, listing and trade files.");
  process.exitCode=1;
}
