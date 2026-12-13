import { MINIMUM_PARTICIPANTS } from "./bluesky.ts";
import type { Polarity } from "./financial-lexicon.ts";
import type { Affect } from "./fund-affect.ts";

// Private language check only. Author sentiment and actual ETF direction
// are different questions. No return, account or self-tag enters scoring.
export const FINANCIAL_LANGUAGE_METHOD="sbn-a2ff8e2-etf-language-v1";
const unclear=/["“”«»?¿？]|\b(?:if|unless|whether|either|not|nothing|no|never|cannot|\w+n't|neither|unlikely|doubt|sarcasm|satire|according|reports?|rumou?rs?|allegedly|he says|she says|they say|retweet|rt)\b|(?:^|\s)\/s\b/;
const positionUp=/\b(?:bullish(?:ly)?|bulls? (?:win|winning|in control)|bear trap|bears? (?:are )?(?:trapped|toast|wrong)|short squeeze|go(?:ing)? long|i(?:'m| am) long|stay(?:ing)? long|buy(?:ing)? (?:the |this )?dip|bought (?:the |this )?dip|higher highs?|break(?:ing)? out|breakout|rips|ripping|uptrend|to the moon)\b|[📈🚀]/u;
const positionDown=/\b(?:bearish(?:ly)?|bears? (?:win|winning|in control)|bull trap|bulls? (?:are )?(?:trapped|toast|wrong)|dead cat bounce|go(?:ing)? short|i(?:'m| am) short|stay(?:ing)? short|sell(?:ing)? (?:the |this )?(?:rip|bounce)|sold (?:the |this )?(?:rip|bounce)|lower lows?|break(?:ing)? down|breakdown|dumps?|dumping|downtrend|sell off)\b|📉/u;
const positive=new Set("buy buys buying bought rally rallies rallying bounce bounces bouncing gain gains gained rise rises rising higher moon mooning green surge surges soaring uptrend breakout".split(" "));
const negative=new Set("sell sells selling sold fall falls falling lower losses loss losing drop drops dropping red dump dumping collapse crash crashes crashing downtrend breakdown".split(" "));
const noContext=new Set("bear bull bears bulls short long top bottom call high low target support resistance risk volatility trade market stock bullish bearish".split(" "));

export function financeLanguage(input:string,dict:Polarity):Affect {
  if(!input||input.length>3000)return "neutral";
  const line=input.normalize("NFKC").toLowerCase().replace(/’/g,"'")
    .replace(/https?:\/\/\S+|www\.\S+|[@$][\p{L}\p{N}_.]+/gu," ")
    .replace(/\b(?:spy|qqq|iwm|dia|tlt|long[ -]term|short[ -]term)\b/g," ")
    .replace(/[–—-]/g," ").replace(/\s+/g," ").trim();
  if(!line || unclear.test(line))return "neutral";
  const up=positionUp.test(line),down=positionDown.test(line);
  if(up||down)return up===down?"neutral":up?"positive":"negative";
  const words=new Set(line.match(/[a-z]+(?:'[a-z]+)?/g)??[]);
  let score=0;
  for(const token of words){
    if(noContext.has(token))continue;
    score+=positive.has(token)?700:negative.has(token)?-700:(dict.get(token)??0);
  }
  return Math.abs(score)<200?"neutral":score>0?"positive":"negative";
}

type Side="upward"|"downward";
type Summary={covered:number;matched:number|null;majority:number|null};
export type FinanceResult=Summary & {
  method:string; paired:{covered:number;finance:number|null;general:number|null;majority:number|null};
};
const n=MINIMUM_PARTICIPANTS;
export function financeComparison(){
  let covered=0,matched=0,bulls=0,common=0,finance=0,general=0,positive=0;
  return {
    add(value:Affect,mood:Affect|null,tag:Side){
      if(value==="neutral")return;
      ++covered;
      if(tag==="upward")++bulls;
      const same=(value==="positive")===(tag==="upward");
      if(same)++matched;
      if(mood!=="negative" && mood!=="positive")return;
      ++common;
      if(tag==="upward")++positive;
      if(same)++finance;
      if((mood==="positive")===(tag==="upward"))++general;
    },
    finish():FinanceResult{
      return {method:FINANCIAL_LANGUAGE_METHOD,covered,matched:covered<n?null:matched,
        majority:covered<n?null:Math.max(bulls,covered-bulls),paired:{
          covered:common,finance:common<n?null:finance,general:common<n?null:general,
          majority:common<n?null:Math.max(positive,common-positive)}};
    }
  };
}

// A shared comparison cannot include a success or a failure absent in the
// corresponding parent set. A narrow subset cannot inherit its parent's score.
export function financialCheck(tagged:number,report:FinanceResult|undefined|null,baseline?:Summary|null){
  const count=(v:unknown,cap:number):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0&&v<=cap;
  if(!report||report.method!==FINANCIAL_LANGUAGE_METHOD||!count(tagged,3000)||tagged<n||
     !count(report.covered,tagged)||!report.paired)return null;
  const {covered,matched,majority,paired:p}=report;
  if(!count(p.covered,covered))return null;
  const valid=(r:Summary)=>r.covered<n?r.matched===null&&r.majority===null:
    count(r.matched,r.covered)&&count(r.majority,r.covered)&&r.majority>=Math.ceil(r.covered/2);
  if(!valid(report)||!valid({covered:p.covered,matched:p.finance,majority:p.majority})||
     !valid({covered:p.covered,matched:p.general,majority:p.majority}))return null;
  const within=(parent:Summary,agree:number|null)=>{
    if(!valid(parent)||!count(parent.covered,tagged)||p.covered>parent.covered)return false;
    if(p.covered<n)return true;
    const left=parent.covered-p.covered;
    return count(agree,parent.matched!) && parent.matched!-agree<=left &&
      p.majority!<=parent.majority! && parent.majority!-p.majority!<=left;
  };
  if(!within(report,p.finance) || baseline && (!within(baseline,p.general) ||
    covered+baseline.covered-p.covered>tagged))return null;
  if(covered<n)return "Too few paired views";
  const paired=baseline && p.covered>=n ? {
      covered:p.covered,finance:p.finance,general:p.general,majority:p.majority
    }:null;
  return {tagged,covered,matched,majority,coveragePct:Math.round(100*covered/tagged),
    agreementPct:Math.round(100*matched!/covered),majorityPct:Math.round(100*majority!/covered),paired};
}

// Disjoint from the original latest-post check. The newer post has no tag.
// No supplementary count, rate or result is emitted for a thin sample.
export const EARLIER_TAG_METHOD="stocktwits-latest-tagged-original-extra-v1";
export type EarlierTagResult={
  method:string; affect:string; tagged:number;
  finance:Omit<FinanceResult,"paired"> & {paired:FinanceResult["paired"]|null};
};

export function earlierTagCheck(report:EarlierTagResult|undefined|null, remaining:number, moodMethod:string) {
  if (!report || report.method!==EARLIER_TAG_METHOD || report.affect!==moodMethod ||
      !Number.isSafeInteger(remaining) || remaining<n || report.tagged>remaining ||
      Object.keys(report).sort().join()!=="affect,finance,method,tagged" || !report.finance ||
      Object.keys(report.finance).sort().join()!=="covered,majority,matched,method,paired")return null;
  const {paired}=report.finance;
  if (paired!==null && (!paired || Object.keys(paired).sort().join()!=="covered,finance,general,majority" ||
      paired.covered<n))return null;
  // The supplement retains no smaller overlap. No general-language parent
  // population is claimed or estimated. Check the matched subset directly.
  const checked=financialCheck(report.tagged,{...report.finance,paired:paired ??
    {covered:0,finance:null,general:null,majority:null}});
  return !checked || typeof checked==="string"?null:{...checked,paired};
}
