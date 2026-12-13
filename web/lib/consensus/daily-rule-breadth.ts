import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { dailyPoint, equityBreadth, growthRevisionId, isDailyBreadth, nextRuleTarget } from "./daily-rule-features.ts";
import { dailyRules, equities } from "./daily-rule-protocol.ts";
import { bondFxAnchor } from "./daily-bond-point.ts";
import { fxInputSet } from "./tlt-currency.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import type { Signal,Snapshot } from "./types.ts";

type Rule = keyof typeof equityBreadth;
const titles:Record<Rule,string>={
  "market-tone":"Fund news across four equity ETFs",
  "market-turnover":"Relative put trading across four equity ETFs",
  "market-creation":"Net creations across four equity ETFs",
};
const labels:Record<Rule,[string,string,string]>={
  "market-tone":["Positive tone","Negative tone","Balanced tone"],
  "market-turnover":["Lower put share","Higher put share","Middle fifth"],
  "market-creation":["Net creations","Net redemptions","Flat flows"],
};

function breadth(snapshot:Snapshot,rule:Rule,target:string):Signal|null {
  const p=dailyPoint(snapshot,rule,"MARKET",target);
  if(!p)return null;
  const rows=p.inputs.map(id=>snapshot.signals.find(s=>s.id===id)!);
  if(rows.length!==4 || p.anchor!==equityBreadth[rule] ||
      !rows.every((s,i)=>s.instruments.join()===equities[i] && s.source.url===rows[0].source.url))
    throw Error("Unexpected equity breadth constituents");
  const signs=rows.map(s=>Math.sign(rule==="market-turnover"?3-s.metrics[0].value:s.series[0].value));
  const values=[1,-1,0].map(n=>signs.filter(s=>s===n).length);
  if(Math.sign(values[0]-values[1])!==p.candidate)throw Error("Inconsistent daily breadth");
  const metrics=values.map((value,i)=>({label:labels[rule][i],unit:"ETFs",date:p.sourceDate,value}));
  const spec=dailyRules[rule];
  const hash=createHash("sha256").update(JSON.stringify(rows.map(s=>[s.id,s.source.sha256,s.series,s.metrics]))).digest("hex");
  const expires=exchangeSession(target)!.openAt;
  const observedAt=p.sourceDate;
  return {
    id:p.anchor,family:spec.family,title:titles[rule],shortLabel:titles[rule],
    instruments:["MARKET"],directionalInstruments:[],status:"available",
    scores:{daily:null,weekly:null,monthly:null},unit:"ETFs",metrics,
    series:[{date:p.sourceDate,value:values[0]-values[1]}],
    staleAfterDays:(Date.parse(expires)-1-Date.parse(observedAt))/86_400_000,
    source:{name:spec.provider,url:rows[0].source.url,observedAt,releasedAt:null,retrievedAt:p.observedThrough,
      sha256:hash,frequency:"completed exchange sessions",attribution:rows[0].source.attribution,
      usage:"Computed from four fund observations by The Daily Consensus. Original deliveries stay private."},
    summary:metrics.map(m=>m.label+" · "+m.value).join(" / ")+".",
    methodology:spec.input+" The counts cover SPY, QQQ, IWM and DIA once each.",
    limitation:"These four equity funds overlap. The counts measure the funds and do not represent four independent forecasts.",
  };
}

// Do not change the instruments or semantics of the issuer observation.
function growthAnchor(snapshot:Snapshot,target:string):Signal|null {
  const p=dailyPoint(snapshot,"bond-growth-revisions","TLT",target);
  if(!p)return null;
  const original=snapshot.signals.find(s=>s.id===p.inputs[0])!;
  const [higher,lower,flat]=original.metrics.map(m=>m.value);
  const date=p.sourceDate,net=lower-higher;
  const sha256=createHash("sha256").update(JSON.stringify([growthRevisionId,original.source.sha256,original.metrics])).digest("hex");
  const title="Company target cuts and long Treasuries";
  return {
    id:growthRevisionId,family:"analysts",title,shortLabel:"Company target cuts",
    instruments:["TLT"],directionalInstruments:[],status:"available",scores:{daily:null,weekly:null,monthly:null},
    series:[{date,value:net}],unit:"companies",
    metrics:[{label:"Cuts less increases",unit:"companies",date,value:net},
      {label:"Matched analyst counts",unit:"companies",date,value:higher+lower+flat}],
    // The issuer clock includes time of day. A half millisecond puts the
    // boundary strictly between the last pre-open instant and the bell.
    staleAfterDays:(Date.parse(exchangeSession(target)!.openAt)-0.5-Date.parse(original.source.observedAt!))/86_400_000,
    source:{...original.source,sha256},
    summary:"Across "+(higher+lower+flat)+" companies with comparable coverage, analysts lowered "+lower+
      " average price targets and raised "+higher+" over five sessions.",
    methodology:dailyRules["bond-growth-revisions"].input,
    limitation:"The companies are outside TLT’s holdings. Equal analyst counts can mask changes in contributors.",
  };
}

function currencyAnchor(snapshot:Snapshot,target:string):Signal|null {
  const p=dailyPoint(snapshot,"bond-currency","TLT",target);
  const effect=snapshot.tltCurrencyEffect;
  if(!p || !effect)return null;
  const [,reference]=fxInputSet(snapshot.signals);
  if(p.anchor!==bondFxAnchor || p.sourceDate!==effect.through || Math.sign(effect.medianPoints)!==p.candidate)
    throw Error("Unexpected currency effect");
  const expires=exchangeSession(target)!.openAt, date=effect.through;
  const title="TLT · Unhedged currency effect";
  const hash=createHash("sha256").update(JSON.stringify(effect)).digest("hex");
  return {
    id:p.anchor,family:"fx",title,shortLabel:title,instruments:["TLT"],directionalInstruments:[],status:"available",
    scores:{daily:null,weekly:null,monthly:null},unit:"pp",
    metrics:[{label:"Median change in return",unit:"pp",date,value:effect.medianPoints},
      {label:"Currencies that raised the return",unit:"currencies",date,value:effect.helped},
      {label:"Currencies that reduced the return",unit:"currencies",date,value:effect.hurt}],
    series:[{date,value:effect.medianPoints}],
    staleAfterDays:(Date.parse(expires)-1-Date.parse(date))/86_400_000,
    source:{name:"ECB and Market History",url:reference.source.url,observedAt:date,releasedAt:null,
      retrievedAt:p.observedThrough,sha256:hash,frequency:"completed exchange sessions",
      attribution:"Sources: ECB reference rates, Market History Nasdaq closing auctions and iShares TLT distributions. Conversion by The Daily Consensus.",
      usage:"Computed differences only. The price series remains private."},
    summary:"Across seven currencies the median effect on the TLT return was "+effect.medianPoints.toFixed(3)+" percentage points.",
    methodology:"For each currency convert the TLT closing return using consecutive ECB fixes, subtract the dollar return and take the median.",
    limitation:"The reference rates and U.S. close are observed at different times. Individual results depend on the investor’s currency and hedging.",
  };
}

// Source rows keep their original scope and values. MARKET gets a distinct
// calculation with a four-member commitment, never a renamed single-fund quote.
export function withDailyBreadth(snapshot:Snapshot):Snapshot {
  const base={...snapshot,signals:snapshot.signals.filter(s=>!isDailyBreadth(s))};
  const target=nextRuleTarget(base.issuedAt);
  if(!target)return base;
  const extra=(Object.keys(equityBreadth) as Rule[]).map(rule=>breadth(base,rule,target))
    .filter((s):s is Signal=>!!s);
  const growth=growthAnchor(base,target);
  if(growth)extra.push(growth);
  const fx=currencyAnchor(base,target);
  if(fx)extra.push(fx);
  return {...base,signals:[...base.signals,...extra]};
}

export function validateDailyBreadth(snapshot:Snapshot) {
  const present=snapshot.signals.filter(isDailyBreadth);
  if(!present.length)return;
  const expected=withDailyBreadth(snapshot).signals.filter(isDailyBreadth);
  if(!isDeepStrictEqual(present,expected))throw Error("Daily summary differs from the original inputs");
}
