import assert from "node:assert/strict";
import test from "node:test";
import { expressedPosition } from "../lib/consensus/expressed-position.ts";
import { AUTHOR_CHECK, authorLanguageCheck, checkedLanguageTrial, languageViews,
  type LanguageTrial } from "../lib/consensus/private-author-language.ts";

test("a whole first-person exposure or an explicit target relative to the author's level names one fund", () => {
  for (const fund of ["SPY", "QQQ", "IWM", "DIA", "TLT"] as const) {
    const cases = {
      upward: ["I'm long $F", "I opened a long position in $F today.", "$F: I'm currently long",
        "I’m adding to my long $F now", "Buying more shares of $F", "$F is at $81.42, my target is 84 by Friday",
        "I expect $F to move from 93 to $95.25 this week", "$F will move from 99.99 to 100!"],
      downward: ["I just went short $F.", "I am short $F today", "shorting $F", "$F: I'm still short!",
        "I think $F will move from 100 to 89.5", "$F at 94.20, I expect it to hit 90 tomorrow",
        "$F is trading at $106.01, my price target is $100.75 by the close"]
    };
    for (const [side, examples] of Object.entries(cases)) {
      for (const text of examples) {
        assert.equal(expressedPosition(text.replace("$F", "$" + fund), fund), side, text);
      }
    }
  }
});

test("qualifiers, uncertain attribution, an absent anchor and derivatives all force abstention", () => {
  for (const text of [
    "short $SPY?", "avoid going short $SPY", "I'm not long $SPY", "$SPY if 450 holds I'm long", "$SPY is long overdue",
    "$SPY holding my short calls", "I'm buying puts $SPY", "I'm long $SPY with a hedge", "I sold $SPY",
    "I covered my short $SPY", "I'm short $SPY $QQQ", "Some say short $SPY", "short $SPY short $SPY",
    "I was buying $SPY", "$SPY at 505", "$SPY my target is $510", "$SPY should hit $1000",
    "I think $QQQ will move from 512 to 560", "$SPY at 526.50, my target is 526.5",
    "$SPY will move from 0 to 2", "$SPY will move from 631 to 632 if we're lucky",
    "$SPY will move from 100 to 99999.01", "$SPY will move from 210 to 220 or 200",
    "I'm $SPY short", "going long$SPY", "short $SPY.B", "$SPY: long https://example.com/puts",
    "short $SPY USDT", "short $SPY /s", "$SPY will move from ten to 20", "short $SPY&#63;"
  ]) assert.equal(expressedPosition(text, "SPY"), "unclassified", text);
});

const base = { strict:"unclassified", tone:"unclassified", outlook:"unclassified", claim:"unclassified",
  position:"unclassified", finance:"neutral", affect:"neutral" } as const;
test("an estimate of the author's sentiment is a separate task from their explicit stance", () => {
  const mood=languageViews({...base,finance:"negative",affect:"negative"});
  assert.deepEqual(mood, {strict:"unclassified",direct:"unclassified",words:"downward",sentiment:"downward"});
  const mixed=languageViews({...base,strict:"downward",position:"upward",tone:"upward",finance:"positive"});
  assert.equal(mixed.direct,"mixed");
  assert.equal(mixed.sentiment,"mixed");
  assert.equal(languageViews({...base,finance:"negative",affect:"positive"}).sentiment,"mixed");
  assert.equal(languageViews({...base,claim:"mixed",tone:"upward"}).sentiment,"mixed");
  assert.equal(languageViews({...base,tone:"downward",position:"upward",finance:"negative"}).sentiment,"upward");
});

const cutoff = "2026-12-14T15:00:00.000Z";
function counts(n:number) {
  const check=authorLanguageCheck();
  for(let i=0;i<n;i++) {
    const bull=i%2===0;
    const features=languageViews({...base,finance:bull?"positive":"negative",
      position:i%5===0?"unclassified":bull?"downward":"upward",affect:"neutral"});
    check.add(features,bull?"upward":"downward");
  }
  return check.finish();
}
test("agreement uses the same people and majority, with independent suppression on the latest hour",()=>{
  assert.equal(counts(9),null);
  const all=counts(30)!;
  const trial:LanguageTrial={method:AUTHOR_CHECK,cutoff,all,hour:counts(10)};
  const read=(value:LanguageTrial)=>checkedLanguageTrial(value,cutoff,30,0,all.words);
  const result=read(trial)!;
  assert.equal(result.lastHour?.explicitOrPosition,null);
  assert.equal(result.lastHour?.tagEstimate?.matched,2);
  assert.equal(result.lastHour?.strict,null);
  assert.deepEqual(result.all.shared,{covered:30,finance:30,matched:6,majority:15});
  assert.equal(result.all.explicitOrPosition?.agreementPct,0);
  assert.equal(result.all.tagEstimate?.coveragePct,100);
  assert.equal(read({...trial,hour:null})?.lastHour,null);
  for(const corrupt of [
    {...trial,method:"changed"}, {...trial,cutoff:"later"}, {...trial,author:"bad"},
    {...trial,hour:counts(40)}, {...trial,all:{...all,tagged:31}},
    {...trial,all:{...all,strict:{...all.strict,matched:0}}},
    {...trial,all:{...all,words:{...all.words,matched:29}}},
    {...trial,all:{...all,common:{...all.common,finance:12}}},
    {...trial,all:{...all,direct:{...all.direct,matched:9}}},
    {...trial,hour:{...trial.hour!,sentiment:{...trial.hour!.sentiment,matched:9}}},
    {...trial,hour:{...trial.hour!,common:{...trial.hour!.common,majority:4}}}
  ])assert.equal(read(corrupt),null);
});
