import type { LanguageCue } from "./bluesky.ts";
import type { Instrument } from "./types.ts";
import { xDisplayText } from "./x-post-text.ts";

// A second private comparison. The input is text and a verified single
// instrument. No account, self-tag, market price or outcome enters the rules.
export const OUTLOOK_METHOD = "single-etf-forward-clauses-v2";
export function outlookGroups() {
  return { stance:0, forecast:0, timed:0, opposed:0, guarded:0, subject:0, ambiguous:0, noView:0 };
}
export type Outlook = { cue: LanguageCue; group: keyof ReturnType<typeof outlookGroups> };
const skip = (group:Outlook["group"]):Outlook => ({cue:"unclassified",group});
const guarded = /["“”‘«»?¿？@<>~]|&[#\w]+;|(?:^|\s)\/s\b|(?:^|\s)'|'(?:$|\s)|\b(?:rt|sarcasm|not|no|never|nor|n't|[a-z]+n't|cannot|neither|unlikely|doubt|except|if|unless|otherwise|when|assuming|provided|below|above|but|maybe|perhaps|hope|hoping|wish|may|might|could|would|depends?|or|fake|joke|sarcastic|yesterday|ago|last (?:week|month|year)|previously|said|says?|according|thinks|expects|reports?|predicts|he|she|someone|they|traders?|analysts?|everyone|everybody|news|rumou?rs?)\b/i;
const differentSubject = /\b(?:futures?|options?|calls?|puts?|strikes?|expir(?:y|es)|[0-9]{1,5}(?:\.[0-9]+)?[cp]|0dte|vix|spx|ndx|dji|rut|es|nq|spy|qqq|iwm|dia|tlt|nasdaq|dow|russell|crypto|bitcoin|btc|eth|oil|gold|silver|rates?|yields?|dollar|bonds?|fed|apple|tesla|nvidia|earnings|stocks?|equities|market|stockmarket|portfolio)\b|s\s*&\s*p\b/i;
const directions = /\b(?:bullish|bearish|rally|rip|tank|dump|sell ?off|crash|higher|lower|decline|bounce|recover|rises?|falls?|drops?|red|green|up|down|plunge|moon)\b/;
const schedule = "(?:(?:for|on|into|by|heading into|at) )?(?:today|tomorrow|tonight|this (?:week|morning|afternoon)|next (?:week|session)|(?:the )?(?:close|open)|monday|tuesday|wednesday|thursday|friday)(?: (?:morning|afternoon|evening))?";
const before = new RegExp("^"+schedule+"(?:,)? ");
const after = new RegExp(" "+schedule+"$");
const start = /^(?:i think |i believe |i predict |i see |i expect |i am expecting |i'm expecting |my prediction |my forecast )/;
const stance = /^(?:(?:i'm|i am|i remain|i'm feeling|it looks|looks|is|remains|my (?:outlook|view|bias) is) )?(?:(?:still|very|now|strongly|leaning|extremely|feeling) ){0,2}(bullish|bearish)$/;
const up = /^(?:rise|rally|rip|pop|surge|climb|bounce|recover|break out|moon|pump|go higher|(?:go|move|head|push|break|gap|open|close|finish|end) (?:up|higher|green)|(?:a )?green(?: (?:day|open|close|week))?|higher|up|a (?:rally|bounce|gap up|move higher))$/;
const down = /^(?:fall|drop|tank|dump|crash|plunge|decline|sell ?off|break down|roll over|go lower|(?:go|move|head|push|break|gap|open|close|finish|end) (?:down|lower|red)|(?:a )?red(?: (?:day|open|close|week))?|lower|down|a (?:drop|sell ?off|gap down|move lower))$/;
const future = /^(?:(?:we|it) )?(?:will |should |(?:are |is )?(?:gonna |going to )|(?:are |is )?(?=(?:going|heading) (?:higher|lower|up|down)$))/;
const inMotion = /^(?:going|heading|goes|heads) /;

type Explicit = {cue:"upward"|"downward"; group:"forecast"|"stance"|"timed"};
function clause(raw:string, heading:boolean):Explicit|null {
  let value=raw.replace(/^(?:~ )|(?: (?:on |for )?~)$/g,"");
  const linked=raw!==value || value.includes("~");
  // A separated ticker can govern a complete short forecast. Other prose
  // must name the instrument directly or mark the writer's own view.
  const timed=before.test(value) || after.test(value);
  value=value.replace(before,"").replace(after,"").replace(/ (?:on |for )?~$/,"");
  const lead=start.exec(value)?.[0] ?? "";
  value=value.slice(lead.length).replace(/^~ (?:to )?/,"").replace(before,"");
  if (!heading && !linked && !lead && !/^i(?:'m| am| remain) |^my /.test(value)) return null;
  const view=stance.exec(value);
  if (view) return {cue:view[1]==="bullish"?"upward":"downward",group:"stance"};
  value=value.replace(/ \d+(?:\.\d+)?%$/,"").replace(/^(?:will be|it's going to be|is going to be) /,"will ");
  value=value.replace(/^we're /,"we are ").replace(/^it's /,"it is ");
  // A description of a move in progress is insufficient, especially with
  // an explicit present-day time. Do not turn an observation into a call.
  if (/^(?:(?:we|it) )?(?:(?:are|is) )?(?:going |heading )?(?:up|down|green|red)$/.test(value) &&
      (!lead || lead==="i see " || lead==="i think ") &&
      !/\b(?:tomorrow|next|monday|tuesday|wednesday|thursday|friday|into the close)\b/.test(raw))
    return null;
  const aux=future.exec(value)?.[0];
  const forecast=aux!==undefined || !!lead;
  if (!forecast && !timed) return null;
  // "up today" can be a result. Color alone only qualifies with a future
  // time expression, an explicit prediction or a forward verb.
  if (!forecast && (!/\b(?:tomorrow|next|monday|tuesday|wednesday|thursday|friday|into the close)\b/.test(raw)
      || /^(up|down|higher|lower)$/.test(value))) return null;
  const move=value.slice(aux?.length ?? 0).replace(/^(?:we|it) /,"").replace(inMotion,"go ");
  const direction=up.test(move) ? "upward" : down.test(move) ? "downward" : undefined;
  return direction ? {cue:direction,group:forecast?"forecast":"timed"} : null;
}

export function fundOutlook(text:string, fund:Exclude<Instrument,"MARKET">): Outlook {
  if (!text || text.length>750) return skip("guarded");
  const body=xDisplayText(text).normalize("NFKC").replace(/https?:\/\/\S+/gi," ")
    .replace(/’/g,"'").toLowerCase().trim();
  if (guarded.test(body)) return skip("guarded");
  const tickers=body.match(/\$[a-z][a-z0-9.]*(?<!\.)/g);
  if (!tickers?.length || tickers.some(t=>t!=="$"+fund.toLowerCase())) return skip("subject");
  const rest=body.replace(/\$[a-z]+\b/g," ~ ");
  if (differentSubject.test(rest) || /[#$/]/.test(rest)) return skip("subject");
  const parts=rest.replace(/[–—:|=]|(?:^|\s)-(?:\s|$)|~\s*,/g,t=>t.startsWith("~")?" ~ ":" ")
    .split(/[!\n;]|\.(?![0-9])/).map(p=>p.replace(/\s+/g," ").trim()).filter(Boolean);
  const heading=parts[0]?.startsWith("~") || parts.at(-1)?.endsWith("~") || false;
  let selected:Explicit|undefined;
  for (const part of parts) {
    if (part==="~") continue;
    const result=clause(part,heading);
    if (!result) {
      if (directions.test(part)) return skip("ambiguous");
      continue;
    }
    if (selected && result.cue!==selected.cue) return {cue:"mixed",group:"opposed"};
    selected=result;
  }
  return selected ?? skip("noView");
}
