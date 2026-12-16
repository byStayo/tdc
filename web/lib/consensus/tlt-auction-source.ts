import { isDeepStrictEqual } from "node:util";
import { resolve } from "node:path";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { readVerifiedPrivateRegularDaily } from "./free-regular-daily.ts";
import { digest } from "./history.ts";
import { completedListingWindow } from "./listing-comparison.ts";
import { firstRateIssuerActionProof, marketHistoryActionCachePath, type MarketHistoryActionCapture } from "./market-history-actions.ts";
import { loadListingCloses, loadTltDailySplits } from "./market-history-auctions.ts";
import { readTltObservationIssuer } from "./tlt-observation-issuer.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { checkSavedCrossVolumes } from "./short-cross-volumes.ts";
import { auctionTrendSignal, TLT_AUCTION_TREND, tltAuctionChanges } from "./tlt-auction-trend.ts";
import { newYorkDate } from "./time.ts";
import type { Signal } from "./types.ts";

const now=()=>new Date().toISOString();
const method="tlt-listing-21-close-v1";
type Source = {schemaVersion:number;capture:MarketHistoryActionCapture;sha256:string};
type TltCash = NonNullable<Awaited<ReturnType<typeof readTltObservationIssuer>>>;
type Settings = {live:boolean; signal?:AbortSignal};

async function inputs(root:string,at:string) {
  const daily=(await readVerifiedPrivateRegularDaily(root,at)).find(r=>r.fund==="TLT");
  if(!daily || daily.bars.length<21)throw Error("Expected the last 21 TLT regular sessions");
  const through=daily.bars.at(-1)!.session;
  const week=completedListingWindow(through);
  // A complete week already has an independently captured 16-day review.
  // Use exactly that block, with no duplicate request or mixed vintages.
  const weekly=week.through===through;
  const bars=daily.bars.slice(weekly?-16:-21);
  const from=bars[0].session;
  if(weekly && from!==week.from)throw Error("Misaligned listing week");
  const issuer=await readTltObservationIssuer(root,through,at);
  if(!issuer || issuer.capturedAt<=exchangeSession(through)!.closeAt || issuer.cash[0].session>from)
    throw Error("TLT needs the post-close issuer history");
  return {daily,bars,issuer,from,through,weekly};
}

async function cashProof(root:string,issuer:TltCash,start:string,end:string,asOf:string){
  const proof=await firstRateIssuerActionProof(root,"TLT",start,end,issuer.cash,true,{asOf});
  const events=issuer.cash.filter(r=>r.session>=start && r.session<=end);
  const path=marketHistoryActionCachePath(root,"TLT",start,end);
  const stored=await readResearchReceipt<Source>(path);
  if(!stored || stored.schemaVersion!==1 || stored.sha256!==digest(stored.capture) ||
      proof.primaryCount!==events.length || proof.issuerMirrorCount!==0 ||
      proof.sha256!==digest({symbol:"TLT",from:start,through:end,source:stored.sha256,
        issuerCash:events.map(c=>[c.session,c.amount])}))
    throw Error("TLT cash records need an independent, unrevised action check");
  return {sha256:proof.sha256,receivedAt:stored.capture.receivedAt};
}

// Called under the existing preparation lock. A failed transport cannot spend
// another allowance in a loop. The normal publisher only replays originals.
export async function prepareTltAuctionTrend(root:string,settings:Settings) {
  const at=now();
  const p=await inputs(root,at);
  if(settings.live && !p.weekly) {
    const path=resolve(root,".consensus/private-market-history",method);
    const file=resolve(path,newYorkDate(at)+".json");
    await durableDirectory(path,0o700);
    if(!await readResearchReceipt(file)){
      await durableJSON(file,{at,method,through:p.through},true);
      await loadListingCloses(root,"TLT",p.from,p.through,{live:true,signal:settings.signal});
      await firstRateIssuerActionProof(root,"TLT",p.from,p.through,p.issuer.cash,false,
        {signal:settings.signal,reserveForBars:true});
      await loadTltDailySplits(root,p.from,p.through,{live:true,signal:settings.signal});
    }
  }
  const result=await fromOriginals(root,p,now());
  return {status:"checked",sessions:p.bars.length,through:p.through,observedAt:result.source.observedAt,receipt:result.source.sha256};
}

async function fromOriginals(root:string,p:Awaited<ReturnType<typeof inputs>>,cutoff:string){
  const {daily,bars,from,through,issuer}=p;
  const split=await loadTltDailySplits(root,from,through,{asOf:cutoff});
  if(!split)throw Error("Missing TLT split controls");
  const times=[daily.retrievedAt,split.receivedAt,issuer.capturedAt];
  const short:string[]=[];
  const block=await loadListingCloses(root,"TLT",from,through,{asOf:cutoff});
  if(!block)throw Error("Missing TLT execution history");
  const verified=await checkSavedCrossVolumes(root,block);
  for(const v of verified){
    if(v.status!=="matched" || !("receivedAt" in v) || v.receivedAt>cutoff)
      throw Error("Missing dated Nasdaq short-session size confirmation");
    short.push(v.session);
    times.push(v.receivedAt);
  }
  const action=await cashProof(root,issuer,from,through,cutoff);
  times.push(block.receivedAt,action.receivedAt);
  const stamps={listing:block.sha256,action:action.sha256,verified};
  const cash=issuer.cash.filter(row=>row.session>=from && row.session<=through);
  const metrics=tltAuctionChanges(bars,split.bars,block.rows,cash,short);
  const fingerprint=digest({method,from,through,regular:daily.receiptSha256,split:split.sha256,issuer:issuer.sha256,stamps});
  return auctionTrendSignal(metrics,times.sort().at(-1)!,fingerprint);
}

export async function loadTltAuctionTrend(root:string,cutoff:string) {
  return fromOriginals(root,await inputs(root,cutoff),cutoff);
}

export async function verifyTltAuctionOriginals(root:string,signals:Signal[],cutoff:string) {
  const declared=signals.find(s=>s.id===TLT_AUCTION_TREND);
  if (declared && !isDeepStrictEqual(declared,await loadTltAuctionTrend(root,cutoff)))
    throw Error("TLT auction observation differs from the retained sources");
}
