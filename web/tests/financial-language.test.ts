import assert from "node:assert/strict";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {financialLexicon,financialLexiconRevision} from "../lib/consensus/financial-lexicon.ts";
import {financialCheck,financeComparison,financeLanguage} from "../lib/consensus/fund-finance-language.ts";

const words=new Map([["bullish",-350],["buy",350],["sell",150],["short",-200],["hard",0],
  ["growth",700],["losses",-400],["fragile",-450],["stable",150]]);
test("trading context takes precedence over word scores, repeated words, names and URLs",()=>{
  for(const message of ["$SPY bullish!","$QQQ bear trap","$IWM buying the dip", "$DIA short squeeze",
    "$TLT going long","$SPY amazing growth","$SPY 📈"])
    assert.equal(financeLanguage(message,words),"positive",message);
  for(const message of ["$SPY going short","$QQQ SELL","$IWM selling the rip", "$DIA bull trap",
    "$TLT dead cat bounce","$SPY fragile","$SPY 📉"])
    assert.equal(financeLanguage(message,words),"negative",message);
  for(const message of ["$TLT not bullish","$DIA bullish?","$SPY if we see growth","$SPY sell / buy",
    "$SPY bullish and bearish","$SPY, @growth www.example.org/bearish","$QQQ stable stable stable",
    "$IWM short-term chart","$DIA https://example.org/bullish","$TLT “sell”","$SPY "+"bullish ".repeat(500)])
    assert.equal(financeLanguage(message,words),"neutral",message);
});

test("the shared set has its own author minimum and majority",()=>{
  const c=financeComparison();
  for(let i=0;i<9;i++)c.add("positive","negative","upward");
  c.add("negative","neutral","downward");
  c.add("neutral","negative","downward");
  const general={covered:10,matched:1,majority:9};
  const small=c.finish();
  assert.deepEqual(small.paired,{covered:9,finance:null,general:null,majority:null});
  const first=financialCheck(11,small,general);
  assert.ok(first&&typeof first==="object");assert.equal(first.paired,null);
  c.add("negative","positive","downward");
  const result=c.finish(),baseline={covered:11,matched:1,majority:9};
  assert.deepEqual(financialCheck(12,result,baseline),{
    tagged:12,covered:11,matched:11,majority:9,coveragePct:92,agreementPct:100,majorityPct:82,
    paired:{covered:10,finance:10,general:0,majority:9}});
  for(const patch of [{method:"v0"},{matched:-1},{majority:5},{covered:12},{paired:{...result.paired,finance:8}},
    {paired:{...result.paired,majority:10}},{paired:{...result.paired,general:1.5}},{paired:{...result.paired,covered:9}}])
    assert.equal(financialCheck(12,{...result,...patch},baseline),null);
  assert.equal(financialCheck(11,result,baseline),null);
  assert.equal(financialCheck(12,result,{...baseline,matched:3}),null);
  assert.equal(financialCheck(12,small,{...general,matched:11}),null);
  assert.equal(financialCheck(8,small,general),null);
});

test("a corrupt vocabulary cannot be executed or silently changed",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"tdc-lexicon-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,"financial-vocabulary-"+financialLexiconRevision+".json");
  assert.equal(await financialLexicon(dir),null);
  const urls:string[]=[];
  await assert.rejects(financialLexicon(dir,async (u,options)=>{
    assert.equal(options?.credentials,"omit");
    assert.equal(options?.redirect,"error");
    urls.push(String(u));
    return new Response("not a vocabulary");
  }),/vocabulary/);
  assert.equal(urls.length,2);
  assert.ok(urls.every(s=>s.startsWith("https://raw.githubusercontent.com/consose/SentiBigNomics/"+financialLexiconRevision+"/")));
  await writeFile(path,JSON.stringify({revision:financialLexiconRevision,source:"bad",license:"bad"}),{mode:0o600});
  await assert.rejects(financialLexicon(dir,async()=>{throw Error("No replacement")}),/pinned/);
});
