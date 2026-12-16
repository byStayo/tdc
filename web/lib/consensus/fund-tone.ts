import { MINIMUM_PARTICIPANTS, type CueCounts, type LanguageCue } from "./bluesky.ts";
import { xDisplayText } from "./x-post-text.ts";
import type { Instrument } from "./types.ts";

// Exploratory, single-fund discourse only. No platform tag, account,
// market price, fitted parameters or outcome enters the text function.
export const FUND_TONE_METHOD="single-fund-tone-v1";
type Fund=Exclude<Instrument,"MARKET">;
const unknown="unclassified" as const;
const context=/["“”«»?¿？@]|(?:^|\s)\/s\b|\b(?:sarcasm|satire|kidding|joking|just kidding|rt|via|says?|said|expects|predicts|reports?|according|allegedly|rumou?rs?|heard|he|she|their|they|analysts?|advisers?|brokers?|fake|opposite)\b|[🙄🤡]/u;
const uncertainty=/\b(?:not|no|nor|neither|never|cannot|\w+n't|unlikely|doubt|wish|if|unless|otherwise|would|might|could|maybe|perhaps|either|depends?|assuming|provided|hope|hoping|waiting for|only when|as long as|used to|i was|i thought|wrong|disagree|changed my mind)\b/;
const collision=/\b(?:spy|qqq|iwm|dia|tlt|spx|ndx|rut|dji|vix|es|nq|dxy|btc|eth|gold|silver|oil|bitcoin|yields?|dollar|usd|interest rates?|bonds?|crypto|futures?|options?|puts?|calls?|expiry|straddles?|strangles?|strike|short interest|(?:[0-9]+[cp]|[0-9]+dte)|pe ratio|sentiment|poll|volume|revenue|earnings|unemployment|gdp|inflation|pce|cpi)\b/;
const positive=/\b(?:bullish|bullishly|uptrend|upside|breakouts?|breaks? out|breaking out|new (?:all time )?highs?|higher highs?|buy(?:ing)? (?:the|this|every) dips?|bought (?:the|this) dip|(?:go|going|went|i am|i'm|staying|still|adding|holding) long|moon(?:ing)?|rall(?:y|ies|ying)|rip(?:s|ping)?|surge[sd]?|surging|soar(?:s|ing)?|bounc(?:e|ing)|rebound(?:s|ing)?|squeez(?:e|ing)|buyers? in control|bears? (?:are )?(?:toast|cooked|trapped|dead|rekt)|bulls? (?:are )?(?:back|winning|in control)|green (?:day|week|open|close)|(?:open|close|finish|gap|go|move|push|march|grind|trend|head|heading|going|be|end) (?:green|up|higher)|(?:rise|ris(?:es|ing)|climb(?:s|ing)?|pump(?:s|ing)?|gains?|recover(?:s|ing)?)|all time high|ath)\b|[📈🐂🚀⬆]/u;
const negative=/\b(?:bearish|bearishly|downtrend|downside|breakdowns?|breaks? down|breaking down|new lows?|lower lows?|sell(?:ing)? (?:the|this|every) (?:rip|rally|bounce)|(?:go|going|went|i am|i'm|staying|still|adding|holding) short|crash(?:es|ing)?|dump(?:s|ing)?|sell ?offs?|selling off|drop(?:s|ping)?|tank(?:s|ing)?|plung(?:e|ing)|collaps(?:e|ing)|tumble[sd]?|tumbling|bloodbath|pullbacks?|free fall|rug pull|correction|sellers? in control|bulls? (?:are )?(?:toast|cooked|trapped|dead|rekt)|bears? (?:are )?(?:back|winning|in control)|red (?:day|week|open|close)|(?:open|close|finish|gap|go|move|push|march|grind|trend|head|heading|going|be|end) (?:red|down|lower)|falls?|falling|declin(?:e|es|ing)|flush(?:es|ing)?|loss(?:es)?)\b|[📉🐻⬇]/u;

// This estimates the tone expressed about the ETF, including descriptions
// of current moves. It deliberately makes no claim about forecast direction.
export function fundTone(input:string,fund:Fund):LanguageCue {
  if (!input || input.length>3000) return unknown;
  if (/\$[a-z]+[-/][a-z]+\b/i.test(input)) return unknown;
  const text=xDisplayText(input).normalize("NFKC").toLowerCase().replace(/’/g,"'")
    .replace(/https?:\/\/\S+/g," ").replace(/[\s–—-]+/g," ").trim();
  if (context.test(text) || uncertainty.test(text) || /&[#\w]+;|\bwww\.|(?:^|\s)'|'(?:$|\s)/.test(text)) return unknown;
  // Reject other cashtags, embedded tickers, class suffixes and derivatives.
  const names=text.match(/\$[\p{L}][\p{L}\p{N}_]*(?:[.][\p{L}\p{N}]+)?/gu);
  if (!names?.length || names.some(n=>n!=="$"+fund.toLowerCase()) ||
      /[\p{L}\p{N}_$]\$\p{L}/u.test(text)) return unknown;
  const subject=text.replace(/\$[a-z]+\b/g," ");
  if (collision.test(subject)) return unknown;
  const up=positive.test(subject),down=negative.test(subject);
  return up && down ? "mixed" : up ? "upward" : down ? "downward" : unknown;
}

type Side="upward"|"downward";
type Pair=Record<Side,Record<Side,number>>;
const clear=(r:LanguageCue):r is Side=>r==="upward"||r==="downward";
const pair=():Pair=>({upward:{upward:0,downward:0},downward:{upward:0,downward:0}});

// The caller has removed copies and selected the newest eligible original
// per contributor. Freeze both classifications before comparing any label.
export function toneCheck() {
  const text:CueCounts={upward:0,downward:0,mixed:0,unclassified:0};
  const tags=pair();
  let eligible=0,tagged=0,paired=0,prior=0;
  return {
    add(tone:LanguageCue,strict:LanguageCue,tag:Side|null) {
      eligible++;
      text[tone]++;
      if (!tag) return;
      tagged++;
      if (clear(strict)) prior++;
      if (clear(tone)) { tags[tag][tone]++;paired++; }
    },
    finish(complete:boolean){
      if (!complete||eligible<MINIMUM_PARTICIPANTS) return null;
      return {text,comparison:tagged>=MINIMUM_PARTICIPANTS ?
        {tagged,strictCovered:prior,toneCovered:paired,
          // Do not report agreement for a small matched subgroup.
          tagVsTone:paired>=MINIMUM_PARTICIPANTS ? tags : null} : null};
    }
  };
}

type Check = ReturnType<ReturnType<typeof toneCheck>["finish"]>;
export type SavedToneCheck = { complete?:boolean;state:string;participants?:number|null;taggedParticipants:number|null;
  tone?:Check;tagVsText:object|null };
const integer=(n:unknown):n is number=>typeof n==="number" && Number.isSafeInteger(n) && n>=0;
const cues=["upward","downward","mixed","unclassified"] as const;
const sides=["upward","downward"] as const;

// The board receives only checked aggregate rates from a fresh digest.
// No individual label, number of posts by direction or raw text is exported.
export function toneResult(r:SavedToneCheck|null,method?:string) {
  const withheld="Withheld";
  if (!r || r.complete!==true || !["window","end"].includes(r.state)) return withheld;
  if (method!==FUND_TONE_METHOD) return "No check";
  const n=r.participants,tagged=r.taggedParticipants;
  if (!integer(n) || !integer(tagged) || tagged>n) return withheld;
  if (n<MINIMUM_PARTICIPANTS || tagged<MINIMUM_PARTICIPANTS) return "Below minimum";
  const t=r.tone?.text,p=r.tone?.comparison,baseline=r.tagVsText as Record<Side,CueCounts>|null;
  if (!t || !p || !baseline || !cues.every(c=>integer(t[c])) ||
    cues.reduce((v,c)=>v+t[c],0)!==n || p.tagged!==tagged ||
    !integer(p.toneCovered) || !integer(p.strictCovered) || p.toneCovered>tagged ||
    p.toneCovered>t.upward+t.downward || t.upward+t.downward-p.toneCovered>n-tagged ||
    !sides.every(s=>cues.every(c=>integer(baseline[s]?.[c])))) return withheld;
  const total=(s:Side)=>cues.reduce((v,c)=>v+baseline[s][c],0);
  if (total("upward")+total("downward")!==tagged ||
    sides.reduce((v,s)=>v+baseline[s].upward+baseline[s].downward,0)!==p.strictCovered) return withheld;
  const m=p.tagVsTone;
  if (p.toneCovered<MINIMUM_PARTICIPANTS) return m===null ? "Too few paired views" : withheld;
  if (!m || !sides.every(s=>sides.every(c=>integer(m[s]?.[c]))) ||
      !sides.every(s=>m[s].upward+m[s].downward<=total(s) && m.upward[s]+m.downward[s]<=t[s]) ||
      sides.reduce((v,s)=>v+m[s].upward+m[s].downward,0)!==p.toneCovered) return withheld;
  const covered=Math.round(100*p.toneCovered/tagged);
  const agreement=Math.round(100*(m.upward.upward+m.downward.downward)/p.toneCovered);
  return {tagged,strictCovered:p.strictCovered,toneCovered:p.toneCovered,coveragePct:covered,agreementPct:agreement};
}

export function toneStatus(r:SavedToneCheck|null,method?:string) {
  const result=toneResult(r,method);
  return typeof result==="string" ? result : "Tag comparison available";
}
