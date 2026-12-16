import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { acquirePublicationLock, finishPublicationLock } from "../publication-lock.ts";
import { durableJSON } from "../publication-storage.ts";
import { marketInstruments, MINIMUM_PARTICIPANTS, X_STANCE_METHOD, xStanceAnalysis, FROZEN_X_METHOD, frozenStance,
  type CueCounts, type LanguageCue, type XAbstentionReason } from "./bluesky.ts";
import { CLAIM_METHOD, directFundClaim } from "./direct-fund-claims.ts";
import { cachedFinancialLexicon, financialLexicon, type Polarity } from "./financial-lexicon.ts";
import { financeLanguage, financeComparison, EARLIER_TAG_METHOD, type EarlierTagResult } from "./fund-finance-language.ts";
import { AFFECT_METHOD, fundAffect } from "./fund-affect.ts";
import { fundTone, FUND_TONE_METHOD, toneCheck } from "./fund-tone.ts";
import { languageAudit, languageShape } from "./language-audit.ts";
import { fundOutlook, OUTLOOK_METHOD, outlookGroups, type Outlook } from "./fund-outlook.ts";
import { addRecent, comparisonSize, comparisonScope, discussionReport, hour, maxLookback, startRecent, summarizeDiscussion, type Recent } from "./stocktwits-discussion.ts";
import { expressedPosition } from "./expressed-position.ts";
import { AUTHOR_CHECK, authorLanguageCheck, languageViews, type LanguageTrial } from "./private-author-language.ts";
import { authorTagCheck } from "./author-tag-check.ts";
import { compareTagged, nativeTagCounts, taggedCheck, taggedStart } from "./stocktwits-tagged.ts";
import { fundLanguageCheck } from "./stocktwits-views.ts";
import { currentFixedSample, fixedDelivery } from "./stocktwits-reader.ts";
import { bondWordingComparison, bondWordingStart } from "./bond-wording.ts";
import {contextCheck,contextStart,contextTag} from "./fund-context.ts";
import { readResearchReceipt } from "./research-price-capture.ts";

// The provider's public MCP uses /streams/symbol/{symbol}.json with
// limit=30. Never use the commercial Firestream, API credentials or cookies.
const listings = {
  SPY: [7271,"NYSEArca"], QQQ: [9581,"NASDAQ"], IWM: [5930,"NYSEArca"],
  DIA: [4979,"NYSEArca"], TLT: [7428,"NASDAQ"],
} as const;
type Fund=keyof typeof listings;
const funds=Object.keys(listings) as Fund[];
const day=86_400_000, limit=30, requestLimit=100;
const method="stocktwits-native-single-fund-v2";
type Stance="upward"|"downward";
type Contribution={ author:number; at:number; id:number; text:string; position:LanguageCue; affect:ReturnType<typeof fundAffect>; tag:Stance|null; cue:LanguageCue; reference:LanguageCue; tone:LanguageCue; comparison:LanguageCue; claim:LanguageCue; outlook:Outlook; reason:XAbstentionReason|null };
type State="window"|"end"|"page_limit"|"timeout"|"transport"|"access"|"rate_limited"|"invalid"|"skipped";
type Rejection = "shape"|"listing"|"identity"|"tag"|"sequence"|"duplicate"|"timestamp"|"future"|
  "reversed_second"|"reversed_time"|"boundary"|"header"|"stale"|"size"|"encoding"|"processing";
class RejectedPage extends Error {
  reason:Rejection;
  constructor(reason:Rejection){super("Invalid Stocktwits page");this.reason=reason;}
}
// Standalone diagnostic. Fix all cutoffs before reading any content. At
// 30 posts per page this uses 94 full pages, leaving six for partial pages.
const depthByFund = { SPY:240, QQQ:240, IWM:780, DIA:960, TLT:600 } as const;
type Frame={ symbol:Fund; depth?:number; normalizedPages?:number; rejected?:Rejection; bounded:boolean; hourSkipped?:boolean; cursor:number|null; received:number; pages:number; inside:number;
  observations:Contribution[]; state:State|null; lastAt:number; recent:Recent };
const counts=():CueCounts=>({upward:0,downward:0,mixed:0,unclassified:0});
const fail=(reason:Rejection="shape"):never=>{throw new RejectedPage(reason);};
function reject(frame:Frame,error:unknown){
  frame.state="invalid";
  frame.rejected=error instanceof RejectedPage?error.reason:"processing";
}
function diagnostic(frame:Frame){
  if(frame.state==="invalid" && frame.rejected)return {rejection:{reason:frame.rejected,page:frame.pages+1}};
  return frame.normalizedPages ? {normalizedPages:frame.normalizedPages} : {};
}
function object(x:unknown):Record<string,unknown>{
  return x && typeof x==="object" && !Array.isArray(x) ? x as Record<string,unknown> : fail();
}
function id(x:unknown) {
  return typeof x==="number" && Number.isSafeInteger(x) && x>0 ? x : fail("identity");
}
function verifyListing(item:unknown, ticker:Fund) {
  const s=object(item), [value,exchange]=listings[ticker];
  if (s.symbol!==ticker || s.id!==value || s.instrument_class!=="ExchangeTradedFund" ||
      s.exchange!==exchange || s.region!=="US") fail("listing");
}
// Private comparison only. Match the whole statement, not an isolated word.
// This runs on text before aggregation. It never receives a user, tag, price,
// score or realized outcome and cannot advance the registered X benchmark.
const comparisonMethod="single-etf-explicit-call-v1";
function explicitCall(text:string,fund:Fund):LanguageCue {
  const line=text.replace(/https?:\/\/\S+/gi," ").trim();
  if (!line || line.length>240 || /[?"“”<>()[\]{};#@]/.test(line)) return "unclassified";
  const tickers=line.match(/\$[a-z]+/gi);
  if (tickers?.length!==1 || tickers[0].toUpperCase()!=="$"+fund || line.includes("~")) return "unclassified";
  const phrase=line.toLowerCase().replace(/\$[a-z]+\b/,"~")
    .replace(/’/g,"'").replace(/\s+/g," ").replace(/[.!]+$/,"").trim()
    .replace(/^~\s*[:,–—-]\s*/,"~ ")
    .replace(/ (?:today|tomorrow|next (?:week|session)|this week|into the close|(?:on |for )?(?:monday|tuesday|wednesday|thursday|friday|tomorrow))$/,"");
  const view=phrase.match(/^~ (?:(?:i'm|i am|i remain|i'm feeling|it looks|looks|is|remains) )?(?:(?:still|very|now|strongly|leaning) )?(bullish|bearish)$/)?.[1]
    ?? phrase.match(/^(?:(?:i'm|i am|i remain|i'm feeling) )?(?:(?:still|very|now|strongly|leaning) )?(bullish|bearish)(?: on| for)? ~$/)?.[1];
  if (view) return view==="bullish" ? "upward" : "downward";
  const trend=phrase.match(/^(?:i (?:see|think|believe|expect) )?~ (?:is )?(?:going|heading|moving|going to move|goes|heads|will move|will go|will push|to go) (higher|lower|up|down)$/)?.[1];
  if (trend) return trend==="higher" || trend==="up" ? "upward" : "downward";
  const move=phrase.match(/^(?:(?:i (?:think|believe) )?~ (?:will|should|is going to)|i expect ~ to) (?:(rise|rally|climb|bounce|recover|break out|go up|(?:finish|close) green)|(fall|drop|decline|sell off|break down|go down|(?:finish|close) red))$/);
  return move ? move[1] ? "upward":"downward" : "unclassified";
}

function original(row:Record<string,unknown>,fund:Fund,post:number,at:number):Contribution|null{
  if (row.reshare_message || row.reshare_message_id || row.discussion || row.in_reply_to_message_id ||
      row.retweeted_status || row.quoted_message || row.is_sponsored || row.promoted) return null;
  if (row.conversation) {
    const thread=object(row.conversation);
    if (thread.parent_message_id!==post || thread.in_reply_to_message_id) return null;
  }
  if (!Array.isArray(row.symbols) || row.symbols.length!==1) return null;
  verifyListing(row.symbols[0],fund);
  const text=row.body;
  if (typeof text!=="string" || text.length>25000 || !text.trim() || /^\s*(?:@|RT\s)/i.test(text)) return null;
  // Require the native single-instrument field and the independent text
  // parser to agree. A bullish basket or option is not a fund label.
  const names=marketInstruments(text,"x").filter(t=>t!=="MARKET");
  if (names.length!==1 || names[0]!==fund || /\b(?:put[s]?|call options?|options?|calls|expiry|straddles?|strangles?)\b/i.test(text)) return null;
  const account=id(object(row.user).id);
  const value=object(row.entities).sentiment;
  const tag=value==null ? undefined : object(value).basic;
  if (tag!==undefined && tag!==null && tag!=="Bullish" && tag!=="Bearish") fail("tag");
  const normalized=text.toLowerCase().replace(/https?:\/\/\S+/g," ").replace(/\s+/g," ").trim();
  // The text parser never gets the platform's own label.
  const result=xStanceAnalysis(text);
  const cue=result.cues[fund] ?? "unclassified";
  // Registered comparisons still use their original, frozen text reference.
  const reference=frozenStance(text).cues[fund] ?? "unclassified";
  // An explicit market-wide view may coexist with no call on this fund.
  const reason=cue==="unclassified" ? (result.abstentionReason ?? "noAttachedDirection") : null;
  return { author:account,at,id:post,text:normalized,position:expressedPosition(text,fund),affect:fundAffect(text),tag:tag==="Bullish"?"upward":tag==="Bearish"?"downward":null,cue,reference,reason,
    tone:fundTone(text,fund),comparison:explicitCall(text,fund),claim:directFundClaim(text,fund),outlook:fundOutlook(text,fund) };
}

function accept(frame:Frame,data:unknown,cutoff:number,observedAt:number,cache:Map<number,Contribution|null>) {
  const payload=object(data), rows=payload.messages, cursor=object(payload.cursor);
  verifyListing(payload.symbol,frame.symbol);
  if (object(payload.response).status!==200 || typeof cursor.more!=="boolean" ||
      !Array.isArray(rows) || rows.length>limit || (!rows.length && cursor.more)) return fail();
  let previous=frame.cursor, lastAt=frame.lastAt, reorder=false;
  const accepted:Contribution[]=[];
  let inside=0;
  for (const item of rows) {
    const row=object(item), post=id(row.id);
    if (previous!==null && post>=previous) return fail(post===previous?"duplicate":"sequence");
    previous=post;
    const raw=row.created_at;
    if (typeof raw!=="string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(raw)) return fail("timestamp");
    const at=Date.parse(raw);
    if (!Number.isFinite(at) || new Date(at).toISOString()!==raw.replace("Z",".000Z"))
      return fail("timestamp");
    if (at>observedAt) return fail("future");
    // The provider paginates by descending message ID, with second-resolution
    // timestamps. Preserve that exact cursor and raw depth. A one-second
    // inversion cannot change any cutoff or the complete-window decision.
    // Compare with the oldest time seen, never with a moved wall clock.
    if (at>lastAt) {
      if (at-lastAt!==1000) return fail("reversed_time");
      if ([0,hour,day,maxLookback].some(span=>lastAt<=cutoff-span && at>cutoff-span))
        return fail("reversed_second");
      reorder=true;
    } else lastAt=at;
    if (at>cutoff) continue;
    // This cache lasts only for one validated provider page. A post seen
    // by multiple windows gets one language pass and the same disposition.
    const read=()=>{
      if(!cache.has(post))cache.set(post,original(row,frame.symbol,post,at));
      return cache.get(post) ?? null;
    };
    if (frame.bounded) {
      addRecent(frame.recent,at,cutoff,read);
      // Count all raw messages toward the same depth before filtering. Check
      // the rest of the page for clock and cursor continuity, even at the cap.
      if (at<=cutoff-maxLookback) continue;
      if (frame.inside+inside>=(frame.depth??comparisonSize)) {
        if(at>cutoff-hour)frame.hourSkipped=true;
        continue;
      }
      inside++;
      const entry=read();
      if (entry) accepted.push(entry);
      continue;
    }
    if (at<=cutoff-day) {
      addRecent(frame.recent,at,cutoff,read);
      continue;
    }
    inside++;
    const entry=read();
    if (entry) accepted.push(entry);
    addRecent(frame.recent,at,cutoff,()=>entry);
  }
  if (cursor.more && (!previous || cursor.max!==previous)) return fail("boundary");
  frame.pages++;
  frame.received+=rows.length;
  frame.inside+=inside;
  frame.cursor=previous;
  frame.lastAt=lastAt;
  frame.observations.push(...accepted);
  if (reorder) {
    // Latest eligible row per author is chronological, even across pages.
    // Never change which posts consumed the first 120 or 480 raw slots.
    frame.observations.sort((a,b)=>b.at-a.at || b.id-a.id);
    // Recent uses the same contributions with a narrower public type. The
    // stable sort retains descending provider id for equal timestamps.
    frame.recent.posts.sort((a,b)=>b.at-a.at);
    frame.normalizedPages=(frame.normalizedPages??0)+1;
  }
  if (!cursor.more && !frame.recent.state) frame.recent.state="end";
  const reached=frame.bounded ? frame.inside===(frame.depth??comparisonSize) || lastAt<=cutoff-maxLookback : lastAt<=cutoff-day;
  frame.state=reached ? "window" : !cursor.more ? "end" : null;
}

// `rows` is already ordered newest first across all funds. Once the
// first eligible tag is selected, even an ambiguous text ends the search.
// Exclude every author whose most recent original was already tagged.
function earlierTags(rows:Contribution[], byText:Map<string,number>, dictionary:Polarity):EarlierTagResult|null {
  const reached=new Set<number>(),selected=new Set<number>();
  const scores=financeComparison();
  let tagged=0;
  for(const r of rows) {
    if (byText.get(r.text)!==r.author || selected.has(r.author)) continue;
    const latest=!reached.has(r.author);
    reached.add(r.author);
    if (!r.tag) continue;
    selected.add(r.author);
    if (latest) continue;
    tagged++;
    scores.add(financeLanguage(r.text,dictionary),r.affect,r.tag);
  }
  const result=scores.finish();
  if(result.covered<MINIMUM_PARTICIPANTS)return null;
  return {method:EARLIER_TAG_METHOD,affect:AFFECT_METHOD,tagged,
    finance:{...result,paired:result.paired.covered>=MINIMUM_PARTICIPANTS?result.paired:null}};
}

// This compares language with an author's own tag across all five streams.
// Only tag agreement is pooled. Combining fund directions would change the
// question, especially for TLT. Never pool partial streams or stored counts.
function pooledAgreement(frames:Frame[],dictionary:Polarity|null,trialCutoff?:string) {
  if (frames.some(f=>f.state!=="window" && f.state!=="end")) return null;
  const rows=frames.flatMap(f=>f.observations);
  if (new Set(rows.map(r=>r.id)).size!==rows.length) return null;
  const byText=new Map<string,number>();
  for(const r of rows) {
    const seen=byText.get(r.text);
    byText.set(r.text,seen===undefined || seen===r.author ? r.author : -1);
  }
  const people=new Set<number>();
  const finance=financeComparison();
  const whole=authorLanguageCheck(), current=authorLanguageCheck();
  const recent = trialCutoff ? authorTagCheck(trialCutoff) : null;
  const hourStart=trialCutoff?Date.parse(trialCutoff)-hour:0;
  let tagged=0,covered=0,matched=0,strict=0;
  let affected=0,agree=0,firstTag=0,failed=false;
  for (const r of rows.sort((a,b)=>b.at-a.at || b.id-a.id)) {
    if (byText.get(r.text)!==r.author || people.has(r.author)) continue;
    people.add(r.author);
    const marketLanguage=dictionary?financeLanguage(r.text,dictionary):null;
    const scores=trialCutoff && marketLanguage && r.affect?languageViews({
      strict:r.reference,claim:r.claim,outlook:r.outlook.cue,position:r.position,
      finance:marketLanguage,affect:r.affect,tone:r.tone
    }):null;
    if (!r.tag) continue;
    if(scores) {
      whole.add(scores,r.tag);
      recent?.add(r.at, scores.sentiment, r.tag);
      if(r.at>hourStart)current.add(scores,r.tag);
    }
    if(marketLanguage)finance.add(marketLanguage,r.affect,r.tag);
    tagged++;
    const mood=r.affect;
    if (mood===null) failed=true;
    if (mood==="positive" || mood==="negative") {
      affected++;
      if (r.tag==="upward") firstTag++;
      if ((r.tag==="upward")===(mood==="positive")) agree++;
    }
    if (r.reference==="upward" || r.reference==="downward") strict++;
    if (r.tone==="upward" || r.tone==="downward") {
      covered++;
      if (r.tone===r.tag) matched++;
    }
  }
  if (tagged<MINIMUM_PARTICIPANTS) return null;
  const all=whole.finish();
  const language:LanguageTrial|null=trialCutoff&&all&&!failed&&all.tagged===tagged ? {
    method:AUTHOR_CHECK,cutoff:trialCutoff,all,
    hour:frames.every(f=>!f.hourSkipped && (f.state==="end" || f.lastAt<=hourStart))?current.finish():null
  }:null;
  const tagCheck = language && recent?.finish();
  return {method:"stocktwits-latest-author-v1",participants:people.size,tagged,strict,covered,
    ...(language?{language}:{}), ...(tagCheck?{tagCheck}:{}),
    matched:covered>=MINIMUM_PARTICIPANTS ? matched : null,
    ...(dictionary?{finance:finance.finish(),earlierTags:earlierTags(rows,byText,dictionary)}:{}),
    affect:failed ? null : {method:AFFECT_METHOD,covered:affected,
      matched:affected>=MINIMUM_PARTICIPANTS ? agree : null,
      majority:affected>=MINIMUM_PARTICIPANTS ? Math.max(firstTag,affected-firstTag) : null}
  } as const;
}

function originalOwners(frame:Frame){
  const byText=new Map<string,number>();
  for (const r of frame.observations) {
    const seen=byText.get(r.text);
    byText.set(r.text,seen===undefined || seen===r.author ? r.author : -1);
  }
  return byText;
}

function score(r: Omit<Contribution,"author"|"id"|"at"|"tag">, dictionary: Polarity) {
  return languageViews({
    strict:r.reference,claim:r.claim,outlook:r.outlook.cue,position:r.position,tone:r.tone,
    finance:financeLanguage(r.text,dictionary),affect:r.affect ?? "neutral"
  });
}

function summarize(frame:Frame, compare?: {cutoff:string; dictionary:Polarity}, byText=originalOwners(frame)) {
  const perFund=compare ? fundLanguageCheck(frame.symbol,compare.cutoff) : null;
  const state=frame.state ?? "skipped";
  const complete=state==="window" || state==="end";
  const usable=complete || state==="page_limit";
  const taggedSample = complete && compare && compare.cutoff >= taggedStart
    ? taggedCheck(frame.symbol, compare.cutoff, frame.observations, byText,
        body => score(body,compare.dictionary).sentiment) : null;
  const fundContext = complete && compare && compare.cutoff >= contextStart
    ? contextCheck(frame.symbol,compare.cutoff,frame.observations,byText,body=>{
        const {direct,words,sentiment}=score(body,compare.dictionary);
        return {original:sentiment,context:contextTag(frame.symbol,body.text,{direct,words,tone:body.tone})};
      }) : null;
  const people=new Set<number>();
  const tone=toneCheck();
  const predicted=counts(), cross={upward:counts(),downward:counts()};
  const compared=counts(), taggedComparison={upward:counts(),downward:counts()};
  const outlook=counts(), taggedOutlook={upward:counts(),downward:counts()}, groups=outlookGroups();
  const direct={upward:0,downward:0};
  const matched={upward:{upward:0,downward:0},downward:{upward:0,downward:0}};
  let paired=0;
  const change={additional:0,dropped:0,same:0,opposite:0};
  const clear=(cue:LanguageCue)=>cue==="upward" || cue==="downward";
  const reasons:Record<XAbstentionReason,number>={guardedContext:0,noSingleSubject:0,noAttachedDirection:0};
  let tagged=0,duplicates=0;
  if (usable) for (const r of frame.observations) {
    // Preserve the latest eligible row per author, even if untagged.
    // Reject copied language across authors, including URL variants.
    if (byText.get(r.text)!==r.author) { duplicates++;continue; }
    if (people.has(r.author)) continue;
    people.add(r.author);
    if (perFund && compare) {
      const scores=score(r,compare.dictionary);
      perFund.add(scores.direct,scores.words,r.tag ?? null);
    }
    tone.add(r.tone,r.cue,r.tag);
    predicted[r.cue]++;
    compared[r.comparison]++;
    if (clear(r.claim)) {
      direct[r.claim]++;
      if (r.tag) {
        matched[r.tag][r.claim]++;
        paired++;
      }
    }
    const {cue,group}=r.outlook;
    outlook[cue]++;
    groups[group]++;
    if (clear(cue)) {
      if (!clear(r.cue)) change.additional++;
      else if (cue===r.cue) change.same++;
      else change.opposite++;
    } else if (clear(r.cue)) change.dropped++;
    if (r.tag) taggedOutlook[r.tag][cue]++;
    if (r.reason) reasons[r.reason]++;
    if (r.tag) { tagged++;cross[r.tag][r.cue]++;taggedComparison[r.tag][r.comparison]++; }
  }
  return { instrument:frame.symbol,state,complete,pages:frame.pages,received:frame.received,...diagnostic(frame),
    ...(perFund && complete ? { fundCheck:perFund.finish() } : {}),
    ...(taggedSample ? { taggedSample } : {}),
    ...(fundContext ? { fundContext } : {}),
    withinWindow:usable ? frame.inside : null,originals:usable ? frame.observations.length : null,
    copied:usable ? duplicates : null,participants:usable ? people.size : null,
    text:people.size>=MINIMUM_PARTICIPANTS ? predicted : null,
    // Suppress the diagnostic independently, including a small subset
    // inside an otherwise large stream. No raw phrases or tag linkage.
    abstentions:predicted.unclassified>=MINIMUM_PARTICIPANTS ? reasons : null,
    taggedParticipants:usable ? tagged : null,
    // This is disagreement with self-applied tags, never the blind benchmark.
    comparison:people.size>=MINIMUM_PARTICIPANTS
      ? {text:compared,tagVsText:tagged>=MINIMUM_PARTICIPANTS ? taggedComparison : null} : null,
    // Each matched cell is an author-supplied stance against the text-only
    // prediction from the same eligible original. Neither is a ground truth.
    tone:tone.finish(complete),
    claims:complete && direct.upward+direct.downward>=MINIMUM_PARTICIPANTS ?
      {direct,tagVsClaim:paired>=MINIMUM_PARTICIPANTS ? matched : null} : null,
    // Never compare the new method against a partially paged sample.
    language:complete && people.size>=MINIMUM_PARTICIPANTS ?
      languageAudit(frame.observations.filter(r=>byText.get(r.text)===r.author)
        .map(r=>[r.author,languageShape(r.text,frame.symbol,r.outlook)] as const)) : null,
    outlook:complete && people.size>=MINIMUM_PARTICIPANTS ? {
      text:outlook, change,
      methods:outlook.upward+outlook.downward>=MINIMUM_PARTICIPANTS ?
        {stance:groups.stance,forecast:groups.forecast,timed:groups.timed} : null,
      abstentions:outlook.unclassified>=MINIMUM_PARTICIPANTS ?
        {guarded:groups.guarded,subject:groups.subject,ambiguous:groups.ambiguous,noView:groups.noView} : null,
      tagVsText:tagged>=MINIMUM_PARTICIPANTS ? taggedOutlook : null,
    } : null,
    tagVsText:tagged>=MINIMUM_PARTICIPANTS ? cross : null };
}

async function getPage(frame:Frame,cutoff:number,fetcher:typeof fetch,deadline:AbortSignal,second?:Frame) {
  if (second && (frame.cursor!==second.cursor || frame.symbol!==second.symbol || frame.lastAt!==second.lastAt))
    throw Error("Stocktwits cursor mismatch");
  const url="https://api.stocktwits.com/api/2/streams/symbol/"+frame.symbol+".json?limit="+limit+
    (frame.cursor ? "&max="+frame.cursor : "");
  const signal=AbortSignal.any([deadline,AbortSignal.timeout(35_000)]);
  let res:Response;
  try{
    res=await fetcher(url,{redirect:"error",credentials:"omit",cache:"no-store",signal,
      headers:{Accept:"application/json","User-Agent":"TheDailyConsensus/1.0 (+https://thedailyconsensus.com)"}});
  }catch { frame.state=signal.aborted?"timeout":"transport";return; }
  if (res.status!==200 || !res.body) {
    frame.state=res.status===429?"rate_limited":res.status===401 || res.status===403?"access":"transport";
    await res.body?.cancel().catch(()=>undefined);return;
  }
  const reader=res.body.getReader();
  try{
    const served=Date.parse(res.headers.get("date")??"");
    if (signal.aborted || (res.url && res.url!==url) || res.redirected ||
        !Number.isFinite(served) || res.headers.get("content-type")?.split(";")[0].trim()!=="application/json")
      return fail("header");
    if (served>Date.now()+5_000 || Date.now()-served>300_000) return fail("stale");
    const pieces:Uint8Array[]=[];
    let length=0;
    for(;;){
      const part=await reader.read();
      if(part.done) break;
      length+=part.value.length;
      if (length>3_000_000 || signal.aborted) return fail("size");
      pieces.push(part.value);
    }
    if (signal.aborted) return fail();
    let data:unknown;
    try { data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(pieces))); }
    catch { return fail("encoding"); }
    const observedAt=Date.now(), cache=new Map<number,Contribution|null>();
    accept(frame,data,cutoff,observedAt,cache);
    if (second) {
      try { accept(second,data,cutoff,observedAt,cache); }
      catch(error) { reject(second,error); }
    }
  }catch(error) {
    if(signal.aborted) frame.state="timeout";
    else reject(frame,error);
    await reader.cancel().catch(()=>undefined);
  }
  finally{reader.releaseLock();}
}

/** Budget all attempts across the five streams. Round-robin so that a busy
 * SPY stream never starves a quieter ETF. No author, message, cursor,
 * user content, profile, price or link goes into the result. */
async function streamPages(cutoff:string,fetcher:typeof fetch,bounded:boolean,shared=false,depth=false) {
  const end=Date.parse(cutoff);
  if (!Number.isFinite(end) || new Date(end).toISOString()!==cutoff || end>Date.now() || Date.now()-end>300_000)
    throw Error("A fresh private Stocktwits cutoff is required");
  // A bounded wall clock also covers a slow local machine. Aborting mid-window suppresses that fund.
  const start=(symbol:Fund,fixed:boolean):Frame=>({symbol,bounded:fixed,cursor:null,received:0,pages:0,inside:0,
    observations:[],state:null,lastAt:Infinity,recent:startRecent()});
  if (depth && (!bounded || shared)) throw Error("Private depth comparison requires a separate visit");
  const frames:Frame[]=funds.map(symbol=>({...start(symbol,bounded),...(depth ? {depth:depthByFund[symbol]} : {})}));
  // In a joint visit each round advances a symbol exactly once. As soon as
  // either scope is complete it freezes, and only the other scope advances.
  const matched=shared?funds.map(symbol=>start(symbol,true)):[];
  const active=()=>frames.some(r=>!r.state)||matched.some(r=>!r.state);
  const started=Date.now(), deadline=AbortSignal.timeout(210_000);
  let stop=false, attempts=0, matchedAttempts=0;
  while(active()){
    for(const [i,first] of frames.entries()) {
      const other=matched[i];
      const pending=[first,other].filter((frame):frame is Frame=>!!frame&&!frame.state);
      if(!pending.length)continue;
      if(stop || deadline.aborted || attempts>=requestLimit){
        for(const frame of pending)frame.state=stop?"skipped":deadline.aborted?"timeout":"page_limit";
        continue;
      }
      const [frame,peer]=pending;
      attempts++;
      if(other && !other.state)matchedAttempts++;
      await getPage(frame,end,fetcher,deadline,peer);
      // A transport failure never advances the shared cursor. Never retry it
      // through the second scope. Only completed observations can survive.
      if(peer && frame.state && frame.state!=="window" && frame.state!=="end"){
        peer.state=frame.state;
        if(frame.rejected)peer.rejected=frame.rejected;
      }
      if(frame.state==="rate_limited" || frame.state==="access") stop=true;
      if(fetcher===fetch && !stop && attempts<requestLimit && active()) await pause(300);
    }
  }
  return {frames,matched,end,started,deadline,stop,attempts,matchedAttempts};
}

function dailyResult(frames:Frame[],cutoff:string,attempts:number,dictionary:Polarity|null,readings=frames.map(frame=>summarize(frame))) {
  const served=readings.filter(r=>r.participants!==null).length;
  const status=readings.every(r=>r.complete)?"ok":served?"partial":"unavailable";
  const end=Date.parse(cutoff);
  return {method,attempts,status,cutoff,expiresAt:new Date(end+day).toISOString(),discussion:discussionReport(frames,end),
    textMethod:X_STANCE_METHOD,toneMethod:FUND_TONE_METHOD,comparisonMethod,outlookMethod:OUTLOOK_METHOD,claimMethod:CLAIM_METHOD,
    privateOnly:true,minimum:MINIMUM_PARTICIPANTS,readings,pooledAgreement:pooledAgreement(frames,dictionary)} as const;
}

export async function collectStocktwits(cutoff:string,fetcher:typeof fetch=fetch,dictionary:Polarity|null=null) {
  const delivery=await streamPages(cutoff,fetcher,false);
  const {frames,end,started,deadline,stop}=delivery;
  let {attempts}=delivery;
  const readings=frames.map(frame=>summarize(frame));
  const complete=readings.every(r=>r.complete);
  // The full 24-hour collection always goes first. Quiet funds may use
  // leftover calls to finish a separate fixed-depth sample. Advance cloned
  // cursors only. The ordinary delivery state and its authors are frozen.
  if (complete && !stop) {
    const tails=frames.filter(f=>f.state==="window" && !f.recent.state)
      .map(f=>({...f,observations:[] as Contribution[]}));
    // Four extra pages per quiet ticker at most. Every request, failure
    // and pause shares the existing global budget and deadline.
    extra: for(let pass=0;pass<4;pass++) {
      for (const frame of tails) {
        if(frame.recent.state)continue;
        if(attempts>=requestLimit || deadline.aborted || Date.now()-started>=174_000)break extra;
        if(fetcher===fetch)await pause(300);
        if(deadline.aborted || Date.now()-started>=175_000)break extra;
        attempts++;
        await getPage(frame,end,fetcher,deadline);
        if(frame.state!=="window" && frame.state!=="end")frame.recent.state="invalid";
        if(frame.state==="rate_limited" || frame.state==="access")break extra;
      }
    }
  }
  return dailyResult(frames,cutoff,attempts,dictionary,readings);
}

// An explicit alternative visit. This never fills a missing daily window.
// If any stream is partial, no cross-fund comparison is written.
export async function collectStocktwitsSample(cutoff:string,fetcher:typeof fetch=fetch,dictionary:Polarity|null=null) {
  const {frames,attempts}=await streamPages(cutoff,fetcher,true);
  return comparisonResult(frames,cutoff,attempts,dictionary);
}

function comparisonResult(frames:Frame[],cutoff:string,attempts:number,dictionary:Polarity|null) {
  const end=Date.parse(cutoff);
  if (frames.some(f=>f.state!=="window" && f.state!=="end"))
    return {status:"incomplete",attempts,streams:frames.map(f=>({fund:f.symbol,state:f.state,...diagnostic(f)}))} as const;
  const rows=frames.map(frame=>({
    fund:frame.symbol,
    stop:frame.inside===comparisonSize ? "depth" : frame.state==="end" ? "end" : "week",
    summary:summarizeDiscussion(frame.observations),
  }));
  return {
    status:"ok",method:comparisonScope,size:comparisonSize,maxAgeDays:maxLookback/day,attempts,
    cutoff,expiresAt:new Date(end+day).toISOString(),privateOnly:true,minimum:MINIMUM_PARTICIPANTS,
    textMethod:X_STANCE_METHOD,toneMethod:FUND_TONE_METHOD,claimMethod:CLAIM_METHOD,
    readings:frames.map(frame=>summarize(frame,dictionary?{cutoff,dictionary}:undefined)),rows,
    pooledAgreement:pooledAgreement(frames,dictionary,cutoff),
  } as const;
}

/** One real visit, one shared request budget and two independent stopping rules.
 * Only the first 120 raw posts may enter the small discussion view. A quiet
 * stream can finish that view after its 24-hour observation has closed. */
export async function collectStocktwitsVisit(cutoff:string,fetcher:typeof fetch=fetch,dictionary:Polarity|null=null) {
  const {frames,matched,attempts,matchedAttempts}=await streamPages(cutoff,fetcher,false,true);
  for(const [i,frame] of frames.entries()) {
    const recent=matched[i].recent;
    if (frame.state==="window" && !frame.recent.state && recent.state && recent.state!=="invalid")
      frame.recent=recent;
  }
  const daily=dailyResult(frames,cutoff,attempts,dictionary);
  const comparison=comparisonResult(matched,cutoff,matchedAttempts,dictionary);
  return {attempts,daily,comparison};
}

// Call only with the following-digest lock held. A crashed or aborted visit
// also consumes the allowance. Both scopes share one cooldown and request cap.
async function visit<T>(folder:string,cutoff:string,collect:(dictionary:Polarity|null)=>Promise<T>,cachedOnly=false) {
  const end=Date.parse(cutoff), now=Date.now();
  if (!Number.isFinite(end) || end>now || now-end>300_000) return {status:"outside_current_window"} as const;
  const file=join(folder,"stocktwits-attempt.json");
  try {
    const last=await readResearchReceipt<{at:number}>(file);
    if (last && (!Number.isSafeInteger(last.at) || last.at<=0 || now-last.at<65*60_000))
      return {status:"cooldown"} as const;
    await durableJSON(file,{at:now});
    const dictionary=await (cachedOnly?cachedFinancialLexicon(folder):financialLexicon(folder)).catch(()=>null);
    return await collect(dictionary);
  } catch { return {status:"unavailable"} as const; }
}

export function privateStocktwits(folder:string,cutoff:string) {
  return visit(folder,cutoff,async dictionary=>{
    const {daily,comparison}=await collectStocktwitsVisit(cutoff,fetch,dictionary);
    await durableJSON(join(folder,"stocktwits-current.json"),daily);
    let fixed:"ok"|"incomplete"|"unavailable"="incomplete";
    if (comparison.status==="ok") {
      try {
        await durableJSON(join(folder,"stocktwits-sample.json"),fixedDelivery(comparison));
        fixed="ok";
      } catch { fixed="unavailable"; }
    }
    return {...daily,fixed};
  });
}

/** Evaluate a predetermined redistribution of the existing request allowance.
 * No receipt or source page survives. Suppress every aggregate below the floor.
 * The ordinary digest and same-size comparison never call this method. */
export async function compareStocktwitsDepth(cutoff:string,fetcher:typeof fetch,dictionary:Polarity) {
  if (cutoff < contextStart) throw Error("Depth diagnostic requires the current language methods");
  const {frames,attempts}=await streamPages(cutoff,fetcher,true,false,true);
  if (frames.some(f=>f.state!=="window" && f.state!=="end"))
    return {status:"incomplete",attempts,streams:frames.map(f=>({fund:f.symbol,state:f.state,...diagnostic(f)}))} as const;
  const comparison=frames.map(frame=>{
    const owners=originalOwners(frame);
    const summary=summarize(frame,{cutoff,dictionary},owners);
    const strict=compareTagged(frame.observations,owners,({reference})=>reference);
    const speaker=compareTagged(frame.observations,owners,({cue})=>cue);
    const language=summary.taggedSample?.result, context=summary.fundContext?.result;
    const enough=(n:number|null) => n!==null && n>=MINIMUM_PARTICIPANTS;
    const stage=!enough(summary.participants) ? "original authors" : !language ? "tagged authors" :
      !language.agreement && !context ? "clear language" : "compared";
    return {
      fund:frame.symbol,limit:depthByFund[frame.symbol],
      stop:frame.inside===depthByFund[frame.symbol] ? "depth" : frame.state==="end" ? "end" : "week",
      stage,eligible:enough(summary.participants) ? summary.participants : null,
      tagged:language?.selected??null, nativeTags:nativeTagCounts(frame.observations,owners),
      strict:strict?.agreement??null, speaker:speaker?.agreement??null, language:language?.agreement??null,
      context:context?.context??null, common:context?.common??null,
      ...(frame.symbol==="TLT" && cutoff>=bondWordingStart ? {
        bondWording:bondWordingComparison(frame.observations,owners,body=>score(body,dictionary).sentiment)
      } : {}),
    };
  });
  return {status:"ok",method:"stocktwits-distinct-author-depth-v1",strictMethod:FROZEN_X_METHOD,speakerMethod:X_STANCE_METHOD,privateOnly:true,cutoff,
    expiresAt:new Date(Date.parse(cutoff)+day).toISOString(),attempts,comparison} as const;
}

export async function privateStocktwitsSample(root:string,fetcher:typeof fetch=fetch,mode:"save"|"context"|"depth"="save") {
  const release=await acquirePublicationLock(root,"stocktwits-sample","following-digest.lock");
  let failure:{error:unknown}|undefined;
  try {
    const folder=join(root,".editorial");
    const cutoff=new Date(Date.now()-15_000).toISOString();
    return await visit(folder,cutoff,async dictionary=>{
      if(mode==="depth")return dictionary ? compareStocktwitsDepth(cutoff,fetcher,dictionary) :
        {status:"vocabulary_unavailable"} as const;
      if(mode==="context"&&!dictionary)return {status:"vocabulary_unavailable"} as const;
      const sample=await collectStocktwitsSample(cutoff,fetcher,dictionary);
      if (sample.status==="incomplete")return sample;
      if(mode==="context"){
        // A manual comparison must leave the pre-open sample and its original expiry intact.
        const checked=currentFixedSample(fixedDelivery(sample),new Date().toISOString());
        if(!checked?.contextFunds||!checked.taggedFunds)return {status:"context_unavailable"} as const;
        return {status:"ok",privateOnly:true,cutoff:sample.cutoff,expiresAt:sample.expiresAt,attempts:sample.attempts,
          comparison:checked.contextFunds.map(({fund,result},i)=>({fund,selected:checked.taggedFunds![i].result?.selected??null,
            original:checked.taggedFunds![i].result?.agreement?.paired??null,...result}))} as const;
      }
      await durableJSON(join(folder,"stocktwits-sample.json"),fixedDelivery(sample));
      return {status:sample.status,cutoff:sample.cutoff,expiresAt:sample.expiresAt,attempts:sample.attempts,
        funds:sample.rows.map(({fund,stop,summary})=>({fund,stop,discussion:!!summary,tags:!!summary?.tags}))};
    },mode!=="save");
  } catch (error) {
    failure={error};
    throw error;
  } finally { await finishPublicationLock(release,failure); }
}

export function stocktwitsDelivery(result: Awaited<ReturnType<typeof privateStocktwits>>) {
  if (!("readings" in result)) return {status:result.status};
  return {status:result.status,cutoff:result.cutoff,expiresAt:result.expiresAt,fixed:result.fixed,
    streams:result.readings.map(({instrument,state,rejection})=>({instrument,state,...(rejection&&{rejection})}))};
}

/** The existing weekday harvester omits account-connected following feeds.
 * This public-only endpoint neither loads their config nor writes their digest. */
export async function weekdayStocktwits(root:string) {
  const release=await acquirePublicationLock(root,"stocktwits-coverage","following-digest.lock");
  let failure:{error:unknown}|undefined;
  try {
    const result=await privateStocktwits(join(root,".editorial"),new Date(Date.now()-15_000).toISOString());
    return stocktwitsDelivery(result);
  } catch(error) {
    failure={error};
    throw error;
  } finally {
    await finishPublicationLock(release,failure);
  }
}
