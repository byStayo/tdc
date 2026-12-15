import { MINIMUM_PARTICIPANTS as minimum,type LanguageCue } from "./bluesky.ts";
import { latestTagged,type Original } from "./stocktwits-tagged.ts";
import { otherAssetContext } from "./social-asset.ts";

// Optional in-memory tag diagnostic. It is never a trade call. Keep the
// ordinary digest, the strict parser and the earlier subject check frozen.
export const bondWordingMethod = "stocktwits-tlt-subject-pairs-v1";
export const bondWordingStart = "2026-12-15T23:35:00.000Z";
type Side="upward"|"downward";
const clear=(v:LanguageCue):v is Side=>v==="upward"||v==="downward";
const uncertain=/[?@"“”«»🤡🙄]|(?:^|\s)\/s\b|\b(?:never|not|nor|no|without|cannot|\w+n't|if|unless|hope|wish|possibly|probably|maybe|would|should|may|might|could|says?|said|according|apparently|report(?:s|ed)?|yesterday|previously|last (?:week|month)|earlier|lol|sarcasm|joke|kidding|opposite|inverse|except|instead|fake|rumou?r|unsure|doubt|uncertain)\b/u;
const other=/\b(?:tbt|tm[vf]|tbf|spx|qqq|iwm|dia|spy|vix|gold|btc|ief|agg|z[bnt]|edv|bnd|govt|shy|currency|bitcoin|hedg(?:e[ds]?|ing)|covered|puts?|calls?|spreads?|strikes?|options?|swaps?|futures?|short interest|[0-9]+(?:\.[0-9]+)?[cp]|\d+\s*dte)\b/;
const unrelated=/\b(?:rates?|dividends?|distributions?|coupon|inflation|fed|jobs?|cpi|dollar|growth|recession|fomc|auction|treasur(?:y|ies)|bonds?|yield(?:s|ing)?|us\d{1,2}y|mortgages?|duration|debt|interest|yld|bps?)\b|%/;
const term=String.raw`(?:(?:20|30)[ -]?(?:year|yr|y)|long[ -]end)`;
const treasury=new RegExp(String.raw`^(?:(?:the )?u\.?s\.? )?(?:the )?(?:${term} (?:u\.?s\.? )?(?:treasury |treasury bond |bond )?yields?|us(?:20|30)y(?: yield)?|yields? on (?:the )?${term}(?: treasury| treasury bond| bond)?) `);
const movement=/^(?:will |to |(?:is |are )?going to |(?:are |is )?headed |(?:are |is )?heading |(?:are |is )?moving )(?:(?:go|head|move|trend) )?(up|higher|rise|rally|climb|break out|surge|gain|increase|fall|lower|down|decline|decrease|drop|sell off|dump|crash|sink)(?: again| from here)?(?: today| tomorrow| this week| next week| by friday)?$/;
const up=/^(?:up|higher|rise|rally|climb|break out|surge|gain|increase)$/;

function interpret(clause:string):LanguageCue{
  const body=clause.replace(/^(?:i (?:believe|think|expect|see|predict|anticipate)(?: that)? )/,"");
  if(/^(?:i'm |i am |i remain |still )?(?:very |still )?(?:bullish|bearish)(?: on)? tlt(?: today| tomorrow| this week| next week)?$/.test(body) ||
     /^tlt (?:(?:is|looks|i am|i'm) )?(?:still |very )?(?:bullish|bearish)(?: today| tomorrow| this week| next week)?$/.test(body))
    return body.includes("bullish")?"upward":"downward";
  const isYield=treasury.test(body);
  if(!isYield && !body.startsWith("tlt "))return "unclassified";
  const move=movement.exec(isYield ? body.replace(treasury,"") : body.slice(4));
  if(isYield && move && /^(rally|sell off|break out)$/.test(move[1]))return "unclassified";
  return !move?"unclassified":up.test(move[1])!==isYield?"upward":"downward";
}

export function bondWordingTag(text:string,original:LanguageCue):LanguageCue{
  if(!text || text.length>3000 || otherAssetContext(text))return "unclassified";
  const normalized=text.normalize("NFKC").toLowerCase().replace(/’/g,"'").replace(/[‐‑–—]/g,"-").replace(/\s+/g," ").trim();
  if(!/(?:^|[\s(:,])\$tlt(?=$|[\s,.:!;-])/.test(normalized) ||
     /\$[\p{L}]/u.test(normalized.replace(/\$tlt\b/g,"")) || uncertain.test(normalized) ||
     other.test(normalized) || /\$tlt\.[a-z]/.test(normalized))return "unclassified";
  if(original==="mixed")return original;
  const clean=normalized.replace(/\$tlt\b/g,"tlt").replace(/[!., ]+$/,"");
  const statement=clean.replace(/\bu\.s\.(?= )/g,"us").replace(/^tlt[\s:,-]+(?=(?:(?:the|i|us(?:20|30)y|u\.?s\.?|yields?|long|(?:20|30)[ -]?(?:year|yr|y))\b))/,"")
    .replace(/(?<!\bon)[ ,:-]+tlt$/,"");
  const clauses=statement.split(/\s*(?:[,;!]|[.]\s+| (?:as|since|because|so|and|but) )\s*/);
  const calls=clauses.map(interpret).filter(clear);
  if(new Set(calls).size>1)return "mixed";
  if(calls.length===clauses.length&&calls.length>0)return calls[0];
  if(unrelated.test(normalized))return "unclassified";
  return original;
}

// Keep the comparison blind to account, timestamps and native tag. Report
// only matched text and tag counts, and compare the exact common set.
export function bondWordingComparison<T extends Original>(rows:readonly T[],owners:ReadonlyMap<string,number>,
  score:(body:Omit<T,"author"|"id"|"at"|"tag">)=>LanguageCue) {
  let paired=0,matched=0,bullish=0,common=0,sameBullish=0,baseline=0,revised=0;
  let changes=0,fixed=0;
  for(const {author:_author,id:_id,at:_at,tag,...body} of latestTagged(rows,owners).values()){
    const old=score(body);
    const fresh=bondWordingTag(body.text,old);
    if(!clear(fresh))continue;
    paired++;
    if(tag===fresh)matched++;
    if(tag==="upward")bullish++;
    if(!clear(old))continue;
    common++;
    if(tag==="upward")sameBullish++;
    if(tag===old)baseline++;
    if(tag===fresh)revised++;
    if(old!==fresh){
      changes++;
      if(fresh===tag)fixed++;
    }
  }
  return paired<minimum?null:{
    method:bondWordingMethod,paired,matched,majority:Math.max(bullish,paired-bullish),
    common:common<minimum?null:{paired:common,baseline,revised,majority:Math.max(sameBullish,common-sameBullish),
      changed:changes<minimum?null:{fixed,spoiled:changes-fixed}},
  };
}
