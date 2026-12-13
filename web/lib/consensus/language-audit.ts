import { xDisplayText } from "./x-post-text.ts";
import type { Instrument } from "./types.ts";
import { MINIMUM_PARTICIPANTS } from "./bluesky.ts";
import { fundOutlook, type Outlook } from "./fund-outlook.ts";

type Fund = Exclude<Instrument, "MARKET">;
export const LANGUAGE_AUDIT = "single-fund-language-v1";
// Fixed before collection. Use a small, closed vocabulary of Boolean features so
// the output can never contain contributed text, an identifier or a price.
const patterns = {
  stance: /\b(?:bullish|bearish|bulls?|bears?|long|short|upside|downside)\b/,
  movement: /\b(?:rips?|dump(?:s|ing)?|rall(?:y|ies)|bounce|drops?|rises?|falls?|higher|lower|green|red|up|down|crash|moon|bloodbath|pump|tank|plunge|selloff|breakout|ath)\b/,
  forward: /\b(?:will|should|gonna|going to|expect|predict|target|forecast|tomorrow|next week|next session|monday|tuesday|wednesday|thursday|friday)\b/,
  qualification: /\b(?:if|when|unless|below|above|hope|wish|may|might|could|would|but|or|maybe|perhaps|depends?)\b/,
  denial: /\b(?:not|no|never|nor|[a-z]+n't|cannot|unlikely|doubt|except)\b/,
  question: /[?¿？]/,
  quoteOrReply: /["“”‘«»@]|(?:^|\s)'|'(?:$|\s)|\b(?:according|said|says?|predicts|reports?|expects|thinks|rumou?rs?)\b/,
  priceLevel: /(?:^|[^\w])\$?\d{2,4}(?:[.]\d{1,3})?(?!\w)/,
  directionSymbol: /[📈📉🟢🔴🐂🐻🚀⬇⬆]/u,
  extended: /^.{241}/s,
};
type Feature=keyof typeof patterns;
const keys=Object.keys(patterns) as Feature[];
export type LanguageShape={flags:Feature[]; explicit:boolean; outside:boolean};
export function languageShape(text:string, fund:Fund, parsed?:Outlook):LanguageShape {
  const simple=xDisplayText(text).normalize("NFKC").replace(/https?:\/\/\S+/gi," ")
    .replace(/’/g,"'").replace(/\s+/g," ").trim().toLowerCase();
  const flags=keys.filter(key=>patterns[key].test(simple));
  const cue=(parsed ?? fundOutlook(text,fund)).cue;
  return {flags,explicit:cue==="upward" || cue==="downward",
    outside:!new RegExp("\\$"+fund.toLowerCase()+"\\b").test(simple)};
}

// Input must contain verified originals only, newest first, after copy
// suppression. No grouping by native sentiment, tag, identity or outcome.
export function languageAudit<T extends string|number>(entries:Iterable<readonly [T,LanguageShape]>) {
  const latest=new Map<T,LanguageShape>();
  const ever=new Set<T>();
  for (const [person,reading] of entries) {
    if (!latest.has(person)) latest.set(person,reading);
    if (reading.explicit) ever.add(person);
  }
  if (latest.size<MINIMUM_PARTICIPANTS) return null;
  const rows=[...latest.values()];
  const floor=(count:number)=>count>=MINIMUM_PARTICIPANTS ? count : null;
  const features=keys.flatMap(key=>{
    const count=floor(rows.filter(r=>r.flags.includes(key)).length);
    return count===null ? [] : [{key,count}];
  });
  const prospective=rows.filter(r=>r.flags.includes("forward") &&
    (r.flags.includes("stance") || r.flags.includes("movement"))).length;
  return {method:LANGUAGE_AUDIT,features,prospective:floor(prospective),
    noDirectCashtag:floor(rows.filter(r=>r.outside).length),
    anyExplicit:floor(ever.size),latestExplicit:floor(rows.filter(r=>r.explicit).length)};
}
