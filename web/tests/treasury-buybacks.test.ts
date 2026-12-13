import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {directionalPanel} from "../lib/consensus/directional-panel.ts";
import {safeURL} from "../lib/consensus/public-source.ts";
import {renderJapanTest} from "../lib/consensus/private-study-board.ts";
import {buybackIndex,buybackPlan,parseBuybacks,type BuybackFile} from "../lib/consensus/treasury-buybacks-source.ts";
import {buybackChange,replaceBuyback,validateBuyback} from "../lib/consensus/treasury-buybacks.ts";
import type {Snapshot} from "../lib/consensus/types.ts";

const cutoff="2026-12-13T09:30:00.000Z";
const days=["2026-12-08","2026-11-17"];
const sha=(s:string)=>createHash("sha256").update(s).digest("hex");
const file=(url:string,text:string)=>({url,text,sha256:sha(text),retrievedAt:cutoff});
const from=(d:string)=>d.replaceAll("-","")+"184000.xml";
const pay=(d:string)=>d===days[0]?"2026-12-09":"2026-11-18";
function api(data:Record<string,string>[]){
  return JSON.stringify({meta:{count:data.length,"total-count":data.length,"total-pages":1},data});
}
const index=file(buybackIndex("2026-12-11"),api(days.map((d,i)=>({
  operation_date:d,settlement_date:pay(d),operation_start_time_est:"01:40 PM",operation_close_time_est:"02:00 PM",
  operation_type:"Liquidity Support",security_type:"Nominal Coupons",maturity_bucket:"20Y to 30Y",special_ann_pdf:"null",
  par_amt_per_offer:"1000000.00",final_ann_xml:"BBA_"+from(d),results_xml:"BBR_"+from(d),
  nbr_issues_eligible:"2",nbr_issues_accepted:"1",total_par_amt_offered:i?"50000000.00":"120000000.00",
  total_par_amt_accepted:"10000000.00",max_par_amt_redeemed:"20000000",
}))));
const issues=["912810AB1","912810AC2"];
const details=api(days.flatMap(d=>issues.map((cusip_nbr,i)=>({
  operation_date:d,operation_start_time_est:"01:40 PM",cusip_nbr,coupon_rate_pct:"3.000",maturity_date:"2051-05-15",
  par_amt_accepted:i?"0.00":"10000000.00",weighted_avg_accepted_price:i?"null":"92.500",
}))));
function announcement(d:string,result:boolean){
  const lines=(record:Record<string,string>)=>Object.entries(record).map(([k,v])=>v?"<"+k+">"+v+"</"+k+">":"<"+k+"/>").join("\n");
  return ["<buyback>",lines({
    announcementType:result?"":"Final",operationStatus:result?"Results":"Released",
    announcementDTM:d+"T11:00:00-05:00",operationStartDTM:d+"T13:40:00-05:00",operationCloseDTM:d+"T14:00:00-05:00",
    finalAnnouncementXML:"BBA_"+from(d),resultsXML:result?"BBR_"+from(d):"",settlementDT:pay(d),
    numberIssuesEligible:"2",numberIssuesAccepted:result?"1":"",minOfferAmountAndMultiples:"1000000",maxParAmountRedeemed:"20000000",
    totalParAmountOffered:result?(d===days[0]?"120000000":"50000000"):"",totalParAmountAccepted:result?"10000000":"",
    maturityDateRangeBegin:"2047-02-15",maturityDateRangeEnd:"2056-11-15",
  }),...issues.flatMap((cusipNumber,i)=>["<securityDetails>",lines({
    cusipNumber,couponRate:"3.000",maturityDate:"2051-05-15",parAmountAccepted:result?(i?"0":"10000000"):"",
    weightedAverageAcceptedPrice:result&&!i?"92.500":"",
  }),"</securityDetails>"]),"</buyback>"].join("\n");
}
function pair(){
  const {urls}=buybackPlan(index,cutoff);
  const texts=[details,...days.flatMap(d=>[announcement(d,false),announcement(d,true)])];
  return [index,...texts.map((s,i)=>file(urls[i],s))];
}
function change(at:number,a:string,b:string){
  const set=pair(),before=set[at],text=before.text.replace(a,b);
  assert.notEqual(text,before.text);
  set[at]=file(before.url,text);
  return set;
}

test("same cap and complete records produce a TLT-only observation without a published vote",async()=>{
  const s=parseBuybacks(pair(),cutoff);
  assert.equal(s.series[0].value,-11.67);
  assert.deepEqual(s.directionalInstruments,[]);
  assert.equal(s.source.releasedAt,null);
  assert.equal(s.metrics[13].date,pay(days[0]));
  const old:Snapshot=JSON.parse(await readFile(new URL("../public/consensus/2026-12-13T05-19-25-787Z.json",import.meta.url),"utf8"));
  const base={...old,issuedAt:cutoff,cutoff};
  const current=replaceBuyback(base,s);
  const cell=directionalPanel(current,"TLT").find(r=>r.id==="liquidity");
  assert.equal(cell?.kind,"observed");
  assert.equal(cell?.score,-1);
  assert.deepEqual(directionalPanel(base,"IWM"),directionalPanel(current,"IWM"));
  assert.deepEqual(replaceBuyback(current,null).signals,base.signals);
});
test("reject an earlier packet, the wrong scope, duplicates and incomplete evidence",()=>{
  for(const input of [pair().slice(0,-1),[...pair(),index],change(0,"20Y to 30Y","10Y to 20Y"),
    change(0,"Liquidity Support","Cash Management"),change(0,"184000.xml","174000.xml"),
    change(0,"01:40 PM","12:40 PM"),change(1,'"total-count":4','"total-count":5'),
    change(1,issues[0],issues[1]),change(1,"2026-11-17","2026-11-18")])
    assert.throws(()=>parseBuybacks(input,cutoff));
  assert.throws(()=>parseBuybacks(pair(),"2026-12-15T12:00:00.000Z"));
});
test("match all accepted and unaccepted securities to both official XML files",()=>{
  for(const set of [change(2,"Final","Preliminary"),change(3,"2026-12-09","2026-12-10"),
    change(3,"2026-12-08T14:00:00-05:00","2026-12-08T14:00:00-04:00"),
    change(3,"120000000","120000001"),change(5,"92.500","92.501"),change(2,"3.000","3.125"),
    change(2,"2051-05-15","2051-06-15"),change(4,issues[1],issues[0]),change(1,'"weighted_avg_accepted_price":"null"','"weighted_avg_accepted_price":"1.000"'),
    change(3,"<buyback>","<!DOCTYPE buyback>\n<buyback>"),change(4,"<buyback>","<buyback>\n<announcementType>Final</announcementType>")])
    assert.throws(()=>parseBuybacks(set,cutoff));
});
test("require delivery after the operation and identical original content",()=>{
  for(const changed of [{retrievedAt:"2026-12-08T18:58:00.000Z"},{retrievedAt:"2026-12-13T10:00:00.000Z"},
    {url:pair()[5].url},{sha256:"9".repeat(64)}]){
    const f:BuybackFile[]=pair();
    f[3]={...f[3],...changed};
    assert.throws(()=>parseBuybacks(f,cutoff));
  }
  const s=parseBuybacks(pair(),cutoff);
  assert.throws(()=>validateBuyback([s,s],cutoff));
  s.metrics[1].value++;
  assert.throws(()=>validateBuyback([s],cutoff));
});
test("reject future settlement, zero take-up, stale comparisons and changed limits",()=>{
  const first={date:days[1],settled:pay(days[1]),offered:30e6,accepted:10e6,cap:20e6,eligible:2,count:1};
  const second={...first,date:days[0],settled:pay(days[0])};
  const stamp={retrievedAt:cutoff,sha256:sha("s")};
  for(const diff of [{settled:"2026-12-14"},{accepted:0},{cap:19e6},{accepted:21e6},{count:3}])
    assert.throws(()=>buybackChange(first,{...second,...diff},stamp,cutoff));
  assert.throws(()=>buybackChange(first,second,stamp,"2027-02-10T10:00:00.000Z"));
});
test("only intended public buyback resources are allowed",()=>{
  for(const f of pair())assert.equal(safeURL(f.url),f.url);
  for(const url of [index.url+"&token=none",index.url.replace("buybacks_operations","other"),
    pair()[2].url.replace("announcement/","prelim/"),pair()[2].url+"?x=1"])assert.throws(()=>safeURL(url));
});
test("owner research board withholds unverified bond results",()=>{
  assert.equal(renderJapanTest(null),"");
  assert.doesNotMatch(renderJapanTest("review"),/<table/);
  assert.match(renderJapanTest({control:0.24,international:0.26,improvement:-0.02,researchPass:false,
    samples:200,train:120,validation:40,test:40}),/−0.020000|-0.020000/);
});
