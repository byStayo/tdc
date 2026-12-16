
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readFundDelivery, runPrivateBluesky } from "../lib/bluesky-private.ts";
import { privateIdentifier, type Exclusions } from "../lib/consensus/bluesky.ts";
import { collectFundDelivery, collectFundFeedDay, verifiedFundDelivery } from "../lib/consensus/bluesky-market-feeds.ts";
import { currentDigest } from "../lib/consensus/current-digest.ts";
import { currentDigestTable } from "../lib/consensus/current-digest-table.ts";
import { renderFundDelivery } from "../lib/consensus/private-study-board.ts";

const funds = ["SPY","QQQ","IWM","DIA","TLT"];
const ex: Exclusions = {actors:[], records:[]};
const now = Date.parse("2026-12-14T15:35:00.000Z");
const time = (ago=0) => new Date(now-ago*1000).toISOString();
const generator = (fund:string) => "at://did:web:generator.invalid/app.bsky.feed.generator/"+fund;
const pins = Object.fromEntries(funds.map(f=>[f,[privateIdentifier(generator(f))]]));
const leaks = /bafyre|at:\/\/|did:|fixture|\.invalid|bullish|bearish|["'](?:uri|cid|actor|stamp|participants|readings|language|direction|upward|downward)["']/i;

function view(id:number, fund:string, i:number, seconds=60, message="bullish") {
  const did = "did:web:fixture"+id+".invalid";
  return {uri:"at://"+did+"/app.bsky.feed.post/"+seconds, author:{did}, cid:"bafyre"+"a".repeat(53),
    indexedAt:time(seconds), record:{$type:"app.bsky.feed.post",text:"$"+fund+" "+message+" on example "+i,
      langs:["en"],createdAt:time(seconds)}};
}
function delivery(options:{removed?:number;invalid?:boolean;cur?:boolean;empty?:boolean;skip?:string}={}) {
  const groups=new Map(funds.map((fund,j)=>[fund,Array.from({length:10},(_,i)=>view(100*j+i,fund,i))]));
  // The first page also has ten views of a different fund. Its own generator is empty.
  groups.get("SPY")!.push(...groups.get("TLT")!);
  groups.get("QQQ")!.push(view(101,"QQQ",1,45,"comment"));
  // A copied text on two accounts must be omitted in full.
  groups.get("IWM")!.push(view(3000,"IWM",0));
  groups.get("DIA")!.push(view(300,"DIA",0,40),view(304,"DIA",20,86480));
  if(!options.cur)groups.set("TLT",[]);
  const checked: string[]=[];
  const load:typeof fetch=async(input,init)=>{
    const u=new URL(String(input));
    assert.equal(u.origin,"https://public.api.bsky.app");
    assert.equal(init?.credentials,"omit");
    assert.equal(init?.redirect,"error");
    if(u.pathname.endsWith(".getPopularFeedGenerators")){
      const q=u.searchParams.get("query")!;
      return Response.json({feeds:q===options.skip?[]:[{uri:generator(q),creator:{did:"did:web:generator.invalid"}}]});
    }
    if(u.pathname.endsWith(".getFeed")){
      const f=u.searchParams.get("feed")!.split("/").at(-1)!;
      assert.ok(funds.includes(f));assert.equal(u.searchParams.has("cursor"),false);
      checked.push(f);
      const rows=options.empty?[]:groups.get(f)!;
      return Response.json({feed:rows.map(post=>({post})),...(rows.length||options.invalid?{cursor:"next"}:{})});
    }
    assert.ok(u.pathname.endsWith(".getPosts"));
    const uris=u.searchParams.getAll("uris");
    assert.ok(uris.length<=25);
    const records=new Map([...groups.values()].flat().map(r=>[r.uri,r]));
    return Response.json({posts:uris.filter(uri=>!uri.includes("fixture"+options.removed+".invalid")).map(uri=>records.get(uri))});
  };
  return {load,checked};
}

test("five separate sources keep attribution and the minimum, even if one feed is empty",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const {load,checked}=delivery();
  const report=await collectFundDelivery(ex,load,pins);
  assert.deepEqual(checked,funds);
  assert.equal(report.endedAt,time(15));
  assert.equal(report.privateOnly,true);
  assert.equal(report.published,false);
  assert.deepEqual(report.rows.map(r=>[r.fund,r.delivered,r.authors,r.clear]),[
    ["SPY",true,true,true],["QQQ",true,true,false],["IWM",true,false,false],
    ["DIA",true,true,true],["TLT",false,false,false],
  ]);
  assert.doesNotMatch(JSON.stringify(report),leaks);
  assert.equal(verifiedFundDelivery(report,report.expiresAt),null);
  assert.equal(verifiedFundDelivery(report,time(1)),null);
  assert.equal(verifiedFundDelivery({...report,published:true},time()),null);
  const bad=structuredClone(report);
  bad.rows[4].clear=true;
  assert.equal(verifiedFundDelivery(bad,time()),null);
  assert.equal(verifiedFundDelivery({...report,rows:report.rows.reverse()},time()),null);
  const weaker=await collectFundDelivery({actors:[privateIdentifier("did:web:fixture0.invalid")],records:[]},
    delivery({removed:301}).load,pins);
  assert.equal(weaker.rows[0].authors,false);
  assert.equal(weaker.rows[3].authors,false);
  assert.ok((await collectFundDelivery(ex,delivery({empty:true}).load,pins)).rows.every(r=>!r.delivered));
  await assert.rejects(collectFundDelivery(ex,delivery({skip:"QQQ"}).load,pins),{reason:"stream_schema"});
  await assert.rejects(collectFundDelivery(ex,delivery({invalid:true}).load,pins),{reason:"stream_schema"});
  await assert.rejects(collectFundDelivery(ex,async()=>new Response(null,{status:429}),pins),{reason:"provider_rejected"});
  // The ordinary sampling route still refuses every substituted generator.
  await assert.rejects(collectFundFeedDay(ex,delivery().load),{reason:"stream_schema"});
});

test("only delivery flags reach the private board and digest, with expiry and opt-out replay",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const root=await mkdtemp(join(tmpdir(),"fund-delivery-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,".consensus","bluesky-private"), file=join(dir,"fund-delivery.json");
  const collect=()=>runPrivateBluesky(root,{kind:"fund-coverage"},undefined,undefined,undefined,
    (exclusions:Exclusions)=>collectFundDelivery(exclusions,delivery().load,pins));
  const result=await collect();
  assert.equal(result.status,"incomplete");
  assert.equal((await stat(file)).mode&0o777,0o600);
  const report=await readFundDelivery(root,time());
  assert.ok(report);
  assert.equal(await readFundDelivery(root,report.expiresAt),null);
  const board=renderFundDelivery(report);
  assert.match(board,/4 of 5 ETF feeds/);
  assert.match(board,/Empty/);
  const digest=await currentDigest(root,time());
  const table=currentDigestTable(digest,time());
  assert.equal(digest.firstExpiry,report.expiresAt);
  assert.match(table,/TLT +Empty +n\/a +n\/a/);
  const saved=await readFile(file,"utf8");
  assert.doesNotMatch(saved+JSON.stringify(result)+board+table.slice(table.indexOf("Bluesky")),leaks);
  const forged=JSON.parse(saved);
  forged.report.rows[4].delivered=true;
  await writeFile(file,JSON.stringify(forged));
  assert.equal(await readFundDelivery(root,time()),null);
  await writeFile(file,saved);
  await writeFile(join(dir,"exclusions.json"),JSON.stringify({actors:[privateIdentifier("did:web:other.invalid")],records:[]}),{mode:0o600});
  assert.equal(await readFundDelivery(root,time()),null);
  await collect();
  await runPrivateBluesky(root,{kind:"invalidate"});
  assert.equal(await readFundDelivery(root,time()),null);
});
