/** Estimate self-tags for a private, current comparison. Never a production stance. */
import {createHash} from "node:crypto";
import {MINIMUM_PARTICIPANTS as floor,type LanguageCue} from "./bluesky.ts";
import {latestTagged,type TaggedCheck,type Original} from "./stocktwits-tagged.ts";
import type {Instrument} from "./types.ts";

export const contextStart="2026-12-15T18:15:00.000Z";
const method="fund-subject-comparison-v1";
type Fund=Exclude<Instrument,"MARKET">;
type Side="upward"|"downward";
const skip="unclassified" as const;
const clear=(x:LanguageCue):x is Side=>x==="upward"||x==="downward";

const caveat=/[?@"“”«»🙄🤡]|(?:^|\s)\/s\b|\b(?:if|unless|would|could|should|may|might|perhaps|maybe|depending|wish|hoping|no|never|not|nor|cannot|\w+n't|either|versus|instead|used to|was|were|said|says?|think[s]|their|they|she|he|report(?:s|ed)?|analysts?|according|polls?|everyone|sentiment|apparently|yesterday|earlier|last week|last month|lol|sarcasm|sarcastic|kidding|joke)\b/u;
const derivative=/\b(?:calls?|puts?|options?|futures?|derivatives?|hedg(?:e[ds]?|ing)|covered|strikes?|expir\w*|short interest|spreads?|straddles?|strangles?|iron condor|\d+\s*dte|\d+(?:\.\d+)?\s*[cp])\b/;
const other=/\b(?:vix|tmf|tmv|ief|tbt|sqqq|tqqq|upro|spxu|spx|ndx|rut|dji|btc|eth|bitcoin|crypto|oil|gold|silver|dxy|forex|inverse)\b/;
const macro=/\b(?:fed|fomc|rates?|yield(?:s|ing)?|dividends?|distributions?|coupon|treasur(?:y|ies)|mortgage|bonds?|inflation|cpi|pce|unemployment|gdp|jobs?|dollar|usd|dollar index|earnings|volatility)\b/;
const longYield=/^(?:i (?:expect|think|believe) )?(?:the )?(?:u\.?s\.? )?(?:(?:20|30)[ -]?(?:year|yr|y)|long[ -]end) (?:treasury |treasury bond |bond )?yields? (?:(?:will|to) (?:move |go |head )?|(?:is |are )?(?:heading |going |moving ))(up|higher|climb|rise|increase|down|lower|drop|fall|decrease)(?: today| tomorrow| this week| next week)?$/;
const taggedFund=/\$?\b(spy|qqq|iwm|dia|tlt)\b/g;
const explicit=/^(?:(?:i'm |i am |still |i remain |i feel |feeling |i'm still )?(bullish|bearish)(?: on)? fund|fund (?:is |looks |still |i am |i'm )?(bullish|bearish))(?:$|[,.!: ]+(?:as|because|due to|given|with|on account of|since)\b)/;

export function contextTag(fund:Fund,text:string,cues:{direct:LanguageCue;tone:LanguageCue;words:LanguageCue}):LanguageCue{
  if(!text||text.length>3000)return skip;
  const line=text.normalize("NFKC").toLowerCase().replace(/’/g,"'").replace(/\s+/g," ").trim();
  const tickers=[...line.matchAll(taggedFund)];
  if(!tickers.length||tickers.some(m=>m[1]!==fund.toLowerCase())||caveat.test(line)||
    derivative.test(line)||other.test(line)||/\$[a-z]/.test(line.replace(taggedFund," ")))return skip;
  if(cues.direct==="mixed"||cues.tone==="mixed"||(/\bbullish\b/.test(line)&&/\bbearish\b/.test(line)))return "mixed";
  const subject=line.replace(taggedFund,"fund").replace(/^fund[\s:,–—-]+/,"fund ").replace(/[!.,\s]+$/,"");
  const claim=explicit.exec(subject);
  const agree=(v:Side)=>[cues.direct,cues.tone].some(c=>clear(c)&&c!==v)?"mixed" as const:v;
  if(claim)return agree((claim[1]??claim[2])==="bullish"?"upward":"downward");
  if(macro.test(line)) {
    if(fund!=="TLT"||tickers.length!==1)return skip;
    const yieldCall=longYield.exec(subject.replace(/^fund |[ ,:]+fund$/g,"").replace(/[!.,\s]+$/,""));
    if(!yieldCall)return skip;
    return agree(["up","higher","climb","rise","increase"].includes(yieldCall[1])?"downward":"upward");
  }
  if(clear(cues.direct))return agree(cues.direct);
  if(clear(cues.tone))return cues.tone;
  return cues.words;
}

type Comparison={paired:number;matched:number;majority:number};
type Result={context:Comparison; common:(Comparison&{original:number})|null}|null;
export type ContextCheck={method:string;result:Result;sha256:string};
const seal=(fund:string,at:string,result:Result)=>
  createHash("sha256").update(JSON.stringify([method,fund,at,result])).digest("hex");

export function contextCheck<T extends Original>(fund:Fund,at:string,originals:readonly T[],owners:ReadonlyMap<string,number>,
  predict:(input:Omit<T,"author"|"at"|"id"|"tag">)=>{original:LanguageCue;context:LanguageCue}):ContextCheck{
  let paired=0,matched=0,up=0,both=0,first=0,second=0,upBoth=0;
  for(const {author:_author,at:_at,id:_id,tag,...body} of latestTagged(originals,owners).values()){
    const {original,context}=predict(body);
    if(!clear(context))continue;
    paired++;
    if(context===tag)matched++;
    if(tag==="upward")up++;
    if(!clear(original))continue;
    both++;
    if(original===tag)first++;
    if(context===tag)second++;
    if(tag==="upward")upBoth++;
  }
  const result=paired<floor?null:{context:{paired,matched,majority:Math.max(up,paired-up)},
    common:both<floor?null:{paired:both,matched:second,original:first,majority:Math.max(upBoth,both-upBoth)}};
  return {method,result,sha256:seal(fund,at,result)};
}

const exact=(v:object,expected:string)=>!!v&&Object.keys(v).sort().join()===expected;
const count=(v:number,limit:number)=>Number.isSafeInteger(v)&&v>=0&&v<=limit;
const valid=(v:Comparison,n:number)=>count(v.paired,n)&&v.paired>=floor&&count(v.matched,v.paired)&&
  count(v.majority,v.paired)&&2*v.majority>=v.paired;
const subset=(c:Comparison,all:Comparison,hits:number)=>c.paired<=all.paired&&hits<=all.matched&&
  c.paired-hits<=all.paired-all.matched&&c.majority<=all.majority&&c.paired-c.majority<=all.paired-all.majority;

export function validContext(record:ContextCheck,fund:string,at:string,tagged:TaggedCheck){
  if(!exact(record,"method,result,sha256")||record.method!==method||at<contextStart||
    record.sha256!==seal(fund,at,record.result))return false;
  const r=record.result;
  if(r===null)return true;
  const old=tagged.result;
  if(!old||!exact(r,"common,context")||!exact(r.context,"majority,matched,paired")||
    !valid(r.context,old.selected))return false;
  const common=r.common,original=old.agreement;
  const minimumOverlap=r.context.paired+(original?.paired??0)-old.selected;
  if(common===null)return minimumOverlap<floor;
  return !!original&&exact(common,"majority,matched,original,paired")&&valid(common,old.selected)&&
    count(common.original,common.paired)&&common.paired>=minimumOverlap&&
    subset(common,r.context,common.matched)&&subset(common,original,common.original);
}
