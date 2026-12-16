import type { LanguageCue } from "./bluesky.ts";
import type { Instrument } from "./types.ts";
import { xDisplayText } from "./x-post-text.ts";

// A private text-only diagnostic for longer messages. Keep the whole-post
// classifier frozen. Never pass a tag, person, market price or model outcome.
export const CLAIM_METHOD="single-fund-direct-claims-v1";
type Fund=Exclude<Instrument,"MARKET">;
const unknown="unclassified" as const;
const reject=/["“”‘«»?¿？@<>~]|&[#\w]+;|(?:^|\s)\/s\b|(?:^|\s)'|'(?:$|\s)|[🙄🤡]|(?:^|\b)(?:rt|repost|sarcasm|not|no|never|nor|[a-z]+n't|cannot|neither|unlikely|doubt|except|if|unless|otherwise|assuming|assuming that|provided|maybe|perhaps|hope|hoping|wish|wishing|may|might|could|would|depends?|or|fake|joke|sarcastic|said|says?|according|thinks|expects|predicts|reported|rumou?rs?|kidding|either|jk|until|as long as|only when|used to|wrong|joking|kidding|shouldn't|opposite|despite|except|but|however|though|unless|otherwise|satire|contrary|hear|heard|apparently|quoting|quote|reports?|analysts?|brokers?|recommended|recommendation|my friend|doubts?|guess|allegedly|conditional|condition|depends?|when|wonder|pending|waiting|either|plan b)\b/u;
const other=/\b(?:spy|qqq|iwm|dia|tlt|spyx|vix|spx|ndx|dji|rut|es|nq|options?|puts?|calls?|strikes?|expir(?:y|es)|\d+(?:\.\d+)?[cp]|0dte|straddles?|strangles?|futures?|inverse|leveraged|short interest)\b|s\s*&\s*p\b/;
const context=/\b(?:traders?|analysts?|strategist|broker|investors?|everyone|anyone|everybody|he|she|his|her|their|they|somebody|someone|people|media|news|rumou?rs?|friend|yesterday|ago|last (?:day|night|week|month|year)|was|were|thought|expected|predicted|previously|earlier|already|called|told|wrong|volume|earnings|candles?|divergence|indicator|options?|sentiment|chart|stocks?|index|crypto|gold|silver|oil|bitcoin|btc|eth|bonds?|yields?|rates?|dollar|nasdaq|russell|dow)\b/;
const leads=/^(?:for me |personally |imo |imho |my take |in my opinion |my read )/;
const time=String.raw`(?:(?:on|for|into|by|at|through|heading into|going into|over|from) )?(?:here|here on (?:in|out)|tomorrow|tonight|today|the open|the close|this (?:week|morning|afternoon|month)|next (?:week|session|month)|(?:mon|tues|wednes|thurs|fri)day)(?: (?:morning|afternoon|evening))?`;
const timing=new RegExp("^(?:"+time+")[, ]+|[, ]+(?:"+time+")$","g");
const bias=/^(?:(?:i'm|i am|i remain|i'm still|still feeling|i'm currently|i'm turning|i feel|i'm feeling|i've turned|i've gone|my bias is|my view is|my outlook is|my bias|i lean|it looks|looks|i'm leaning|i am leaning|remains|is|i'm staying) )?(?:(?:still|very|pretty|super|strongly|extremely|more|so|leaning|cautiously|definitely|firmly|now) ){0,3}(bullish|bearish)(?: (?:on|for|about) ~)?(?: (?:here|now|for now|to me|as ever|from here|at these levels|short term|long term|overall))?$/;
const phase=/^(?:we |we're |it |it's |i think (?:we |it )?)?(?:will |are gonna |is gonna |are going to |is going to |going to |gonna |should |about to |is about to |are about to )(?:(?:see|get|have) )?/;
const up=/^(?:(?:a |another |a big |a strong )?(?:pop|breakout|bounce|rally|pump|green (?:day|week|open|close)|gap up)|rip|surge|rise|recover|climb|break out|moon|(?:open|close|finish|gap|move|go|push|head|end|run|grind|trend) (?:up|higher|green)|be (?:green|up|higher))$/;
const down=/^(?:(?:a |another |a big )?(?:drop|dump|crash|sell ?off|breakdown|pullback|red (?:day|week|open|close)|gap down)|tank|plunge|fall|decline|break down|sell off|(?:open|close|finish|gap|move|go|push|head|end|run|grind|trend) (?:down|lower|red)|be (?:red|down|lower))$/;
const motion=/\b(?:bullish|bearish|upside|downside|fall|drop|crash|sell ?off|dump|climb|rally|bounce|pump|decline|rip|higher|lower|rise|pullback|plunge|surge|gap (?:up|down)|(?:be|finish|close|open) (?:red|green)|break ?(?:out|down)|tank|recover|green|red|up|down|dumping|long|short|another direction|in reverse)\b/;

function claim(part:string, heading:boolean):LanguageCue {
  let v=part.replace(leads,"").replace(timing,"").trim();
  const explicit=/(^~ | ~(?: |$))/.test(v);
  const personal=/^i(?:'| )|^my |^expecting |^looking for /.test(v);
  if (!explicit && !heading) return unknown;
  if (!explicit && !personal && !/^(?:we(?: |'re )|it(?: |'s )|bullish|bearish|will |(?:a |another )?(?:green|red|gap|rally|drop|dump|bounce|crash|sell ?off)\b)/.test(v)) return unknown;
  if (context.test(v)) return unknown;
  v=v.replace(/^~ /,"").replace(/ (?:for |on )?~$/,"").replace(leads,"").replace(timing,"").trim();
  const stance=bias.exec(v);
  if (stance) return stance[1]==="bullish"?"upward":"downward";
  // A call has to contain a forward auxiliary or a forecast noun. Holdings,
  // targets without an explicit direction and changes in progress abstain.
  const prediction=/^(?:i predict |i'm predicting |i expect |i'm expecting |i am expecting |expecting |i anticipate |i forecast |my prediction |my forecast )/.exec(v)?.[0];
  v=v.slice(prediction?.length??0).replace(/^~ (?:to )?/,"") .replace(/^i (?:think|believe|feel) ~ /,"").replace(timing,"");
  v=v.replace(/^(?:i (?:think|believe) )?we'll /,"we will ").replace(/^it'll /,"it will ")
    .replace(/^i (?:think|believe|feel) (?:it|we) (?:will|should) /,"will ");
  const verb=phase.exec(v)?.[0];
  const incoming=/ (?:incoming|coming|ahead|on the way|to come)$/.test(v);
  if (!verb && !prediction && !incoming) return unknown;
  v=v.slice(verb?.length??0).replace(/ (?:incoming|coming|ahead|on the way|to come)$/,"")
    .replace(/ (?:to |by |another )?\$?\d+(?:\.\d+)?(?:%| points?)?$/,"").replace(timing,"");
  return up.test(v)?"upward":down.test(v)?"downward":unknown;
}

export function directFundClaim(input:string, fund:Fund):LanguageCue {
  if (!input || input.length>1250) return unknown;
  const text=xDisplayText(input).normalize("NFKC").toLowerCase().replace(/’/g,"'")
    .replace(/https?:\/\/\S+/gi," ").trim();
  if (/\b(?:i was|i thought|i had been|used to be|just kidding|not anymore|so called|yeah right|my bad|i take it back|last (?:night|week|month|year)|yesterday|changed my mind|reversed my view|i told|think again|they think|some think|i disagree)\b/.test(text)) return unknown;
  if (reject.test(text) || /#\w|(?:^|\s)www\.|[\\/]/.test(text)) return unknown;
  const funds=text.match(/\$[a-z][a-z0-9.]*(?<!\.)/g);
  if (!funds?.length || funds.some(t=>t!=="$"+fund.toLowerCase())) return unknown;
  if (/[\p{L}\p{N}_$]\$[a-z]|\$[a-z]{3}(?=[\p{L}\p{N}_])/u.test(text)) return unknown;
  const rest=text.replace(/\$[a-z]+\b/g," ~ ").replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu," ")
    .replace(/short-term|long-term/g,t=>t.replace("-"," "));
  if (other.test(rest)) return unknown;
  const parts=rest.replace(/\b(today|tomorrow|this week|next week|monday|tuesday|wednesday|thursday|friday),\s+/g,"$1 ").replace(/[\u2013\u2014:|]|(?:^|\s)-(?:\s|$)|~\s*,/g,t=>t.startsWith("~")?" ~ ":" ")
    .split(/[!\n;]|\.(?![0-9])/).map(s=>s.replace(/\s+/g," ").trim()).filter(Boolean);
  // Require either explicit attachment or an unambiguous standalone heading.
  // A trailing ticker does not turn several otherwise unrelated lines into a view.
  const heading=parts[0]==="~" || (parts.length===2 && parts[1]==="~");
  const seen=new Set<LanguageCue>();
  for (const part of parts) {
    if (part==="~") continue;
    // Only read the declared call before a reason. Guard the entire text
    // against conflicts and qualifications, including in the reason itself.
    const [main,...reason]=part.split(/(?:,?\s+(?:because|given that|due to|as a result of|since)\s+|,\s+)/);
    if (reason.some(r=>motion.test(r) || /\b(?:but|unless|however|except|though|yet|when)\b/.test(r))) return unknown;
    const view=claim(main,heading);
    if (view!==unknown) seen.add(view);
    else if (motion.test(part) || /\b(?:contrary|instead|but|however|though|wrong|joking|just kidding|opposite)\b/.test(part)) return unknown;
  }
  const result=seen.size===2?"mixed":seen.values().next().value??unknown;
  if (result==="downward" && /[📈🟢🐂🚀⬆]/u.test(text)) return unknown;
  if (result==="upward" && /[📉🔴🐻⬇]/u.test(text)) return unknown;
  return result;
}
