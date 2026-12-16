import assert from "node:assert/strict";
import test, {type TestContext} from "node:test";
import {mkdtemp, readFile, rm, stat} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {zernioReader} from "../lib/consensus/instagram-zernio.ts";
import {credential, metaIssue} from "../lib/consensus/instagram-reader.ts";
import {checkInstagramSetup, collectInstagram, instagramOnly} from "../scripts/collect-following-feeds.ts";
import {currentDigest} from "../lib/consensus/current-digest.ts";
import {currentDigestTable} from "../lib/consensus/current-digest-table.ts";
import {socialStatus} from "../lib/consensus/private-social-status.ts";
import {durableJSON} from "../lib/publication-storage.ts";

const key = "sk_" + "e".repeat(64), registration = "7".repeat(32);
const names = Array.from({length:10}, (_, i) => "example" + i);
const settings = {provider:"zernio", username:"research_feed", handles:names, keyRef:"2".repeat(32)};
const account = {platform:"instagram", username:"@Research_Feed", id:"c".repeat(24), profileId:"9".repeat(24),
  platformUserId:"1784100000001", isActive:true, isEnabled:true, parkedAt:null,
  needsReconnection:false, status:"connected", requestedScopeAreas:["analytics","messaging_read","comments_read"]};
const pagination = {hasMore:false,nextCursor:null};
const list = (selected: unknown[] = [account]) => ({data:selected,pagination});
const tag = ["SPY","QQQ","IWM","DIA","TLT"];
function lookup(i:number) {
  return {platform:"instagram",profile:{username:names[i], id:"1000"+i, biography:"private extra"},
    media:tag.map((symbol,j)=>({id:"887"+i+j, caption:"Unretained #" + symbol + " will rise.",
      mediaUrl:"https://example.invalid/ignored", timestamp:new Date(Date.now()-90_000).toISOString()})), pagination};
}
const base = "/v2/accounts", detail = base+"/"+account.id, discovery = detail+"/profile-lookups";
function sample(t:TestContext, override?: (url:URL,i:number)=>Response|undefined) {
  const urls:URL[]=[], errors:string[]=[];
  const reader=zernioReader(async ref => {
    if(ref!==settings.keyRef) errors.push("wrong reference");
    return key;
  }, async (address,init)=>{
    const u=new URL(String(address)), headers=new Headers(init?.headers);
    if(u.origin!=="https://api.zernio.com" || u.href.includes(key) || u.href.includes(settings.keyRef) ||
        init?.method!=="GET" || init.redirect!=="error" || init.cache!=="no-store" || init.credentials!=="omit" ||
        !init.signal || init.body || headers.get("Authorization")!=="Bearer "+key) errors.push("request");
    urls.push(u);
    const i=names.indexOf(u.searchParams.get("username")??"");
    if(u.pathname===base ? u.search!=="?platform=instagram&status=connected&excludeHidden=true&search=research_feed" :
      u.pathname===detail ? !!u.search : u.pathname!==discovery || i<0 || u.search!=="?username="+names[i]+"&limit=10")
      errors.push("unexpected route");
    return override?.(u,i)??Response.json(u.pathname===base ? list() : u.pathname===detail ? account : lookup(i));
  });
  t.after(()=>assert.deepEqual(errors,[]));
  return {urls,reader};
}

async function project(t:TestContext) {
  const root=await mkdtemp(join(tmpdir(),"tdc-zernio-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const at=(n:string)=>join(root,".editorial",n+".json");
  return {root, at, async save(input:unknown){
    await durableJSON(at("following-config"),{instagram:input});
    await durableJSON(at("instagram-weekday"),{schemaVersion:1,registration});
  }};
}

test("API v2 enrollment and weekday read verify the account, pin profile IDs and deliver five private, expiring summaries",async t=>{
  const {root,save,at}=await project(t);
  const {reader,urls}=sample(t,(u,i)=>u.pathname===base ? Response.json(list([{...account,username:"research_feed_alt"},account])) :
    i===0 ? Response.json({...lookup(i),pagination:{hasMore:true,nextCursor:"unretained"}}) : undefined);
  const setup=await checkInstagramSetup(root,settings,reader);
  assert.equal(setup.status,"verified");
  assert.ok("panel" in setup && setup.panel?.length===64);
  assert.equal(setup.funds,5);
  assert.equal(urls.length,11);
  const {status,funds,...binding}=setup;
  await save({...settings,...binding,registration});
  const receipt=await instagramOnly(root,reader);
  assert.equal(receipt.status,"ok");
  assert.equal(urls.length,22);
  assert.equal(urls[11].pathname,detail);
  const file=at("instagram-current"), raw=await readFile(file,"utf8");
  assert.equal((await stat(file)).mode&0o777,0o600);
  const data=JSON.parse(raw);
  assert.equal(data.provider,"zernio");
  assert.deepEqual(data.sample,tag);
  assert.equal(data.truncated,true);
  const report=await currentDigest(root,data.cutoff);
  assert.equal(report.voting,false);
  assert.ok(report.nativeInstagram?.rows.every(r=>r.capped && r.counts?.upward===10));
  assert.match(currentDigestTable(report,data.cutoff),/via Zernio/);
  assert.equal((await currentDigest(root,data.expiresAt)).nativeInstagram,null);
  for(const secret of [key,settings.username,settings.keyRef,names[0],account.id,account.platformUserId,
    binding.panel,"88700","10000","private extra","Unretained","example.invalid","unretained"])
    assert.ok(![raw,JSON.stringify(report),JSON.stringify(receipt)].join("").includes(secret!));
});

test("only a complete panel enrolls, while a valid sample with nine contributors publishes no counts",async t=>{
  const {root,at}=await project(t);
  const {reader}=sample(t,(u,i)=>i===9?Response.json({error:"unretained"},{status:403}):undefined);
  const result=await checkInstagramSetup(root,settings,reader);
  assert.deepEqual(result,{status:"unavailable",issue:"permissions"});
  await assert.rejects(stat(at("instagram-current")),{code:"ENOENT"});
  const ok=await checkInstagramSetup(root,{...settings,handles:names.slice(0,9)},reader);
  assert.ok("funds" in ok && ok.funds===0);
  const data=JSON.parse(await readFile(at("instagram-current"),"utf8"));
  assert.ok(data.readings.every((x:{counts:unknown})=>x.counts===null));
});

test("scope escalation, ambiguous accounts, unresolved cursors and mixed grants stop before a profile read",async t=>{
  for(const change of [{requestedScopeAreas:null},{requestedScopeAreas:["analytics","posting"]},
      {requestedScopeAreas:["comments_read"]},{isEnabled:false},{status:"parked"},{needsReconnection:true},
      {platform:"x"},{platformUserId:"non-numeric"},{username:"research_feed_2"}]) {
    const {reader,urls}=sample(t,()=>Response.json(list([{...account,...change}])));
    assert.equal((await reader(settings,true)).proof,undefined);
    assert.equal(urls.length,1);
  }
  for(const wrong of [list([account,account]),{...list(),pagination:{hasMore:true,nextCursor:"never"}}]) {
    const {reader,urls}=sample(t,()=>Response.json(wrong));
    assert.equal((await reader(settings,true)).delivery.issue,"profile");
    assert.equal(urls.length,1);
  }
  const never=zernioReader(async()=>{throw Error("unexpected key read")});
  for(const bad of [{...settings,token:"unexpected"},{...settings,handles:names.concat(names[0])},
    {...settings,handles:["../wrong"]},{...settings,keyRef:"other-service"},{...settings,graphVersion:"v1.0"}])
    await assert.rejects(never(bad,true),e=>metaIssue(e)==="configuration");
  assert.throws(()=>credential({...settings,graphVersion:"v27.0",accountId:"123",token:"test"}));
  await assert.rejects(never(settings),e=>metaIssue(e)==="configuration");
});

test("lookup rejects duplicate IDs, unusable timestamps and malformed data without retaining partial posts",async t=>{
  const first=lookup(0);
  for(const invalid of [{...first,profile:{username:names[1],id:"10001"}},{...first,profile:{username:names[0],id:"10001"}},
    {...first,platform:"linkedin"},{...first,media:[{...first.media[0],timestamp:"2026-02-30T18:00:00Z"}]},
    {...first,media:[{...first.media[0],timestamp:null}]},{...first,media:Array(11).fill(first.media[0])},
    {...first,media:[first.media[0],first.media[0]]},{...first,pagination:{nextCursor:"bad",hasMore:false}},
    {...first,media:[{...first.media[0],caption:4}]},{...first,media:[{...first.media[0],extra:"a".repeat(512001)}]}]){
    const {reader}=sample(t,(u,i)=>i===0?Response.json(invalid):undefined);
    const r=await reader(settings,true);
    assert.ok(r.delivery.issue);
    assert.equal(r.proof,undefined);
    assert.deepEqual(r.delivery.posts,[]);
  }
});

test("no identity drift, no native annotation capture, no delivery after local revocation",async t=>{
  const {root,save,at}=await project(t);
  const {reader}=sample(t);
  const {proof}=await reader(settings,true);
  assert.ok(proof);
  const config={...settings,...proof,registration};
  const now=new Date().toISOString();
  let native=0;
  const capture={acceptsInstagramHandle:()=>true,observe:()=>{native++},finish:async()=>"complete" as const};
  const ok=await collectInstagram(config,now,capture,reader);
  assert.equal(ok.status,"ok");
  assert.equal(native,0);
  for (const changed of [{...config,profileId:"5".repeat(24)}, {...config,platformUserId:"1"},
    {...config,panel:"8".repeat(64)},{...config,handles:[...names].reverse()}]) {
    const report=await collectInstagram(changed,now,undefined,reader);
    assert.equal(report.status,"unavailable");
    assert.deepEqual(report.readings,[]);
    assert.equal(report.issue,"profile");
  }
  assert.equal((await instagramOnly(root,reader)).status,"off");
  await save({...config,registration:"4".repeat(32)});
  assert.equal((await instagramOnly(root,reader)).status,"unavailable");
  await save(config);
  const moved:typeof reader=async(...args)=>{
    const value=await reader(...args);
    await save({...config,handles:[...names].reverse()});
    return value;
  };
  assert.equal((await instagramOnly(root,moved)).status,"unavailable");
  await assert.rejects(stat(at("instagram-current")),{code:"ENOENT"});
});

test("Keychain, provider and allowance failures expose only short operational states and never retry",async t=>{
  const {root,save,at}=await project(t);
  const {proof}=await sample(t).reader(settings,true);
  await save({...settings,...proof,registration});
  const warn="private provider text";
  for(const status of [401,402,403,404,409,429,503]){
    const {reader,urls}=sample(t,()=>new Response(warn,{status}));
    const result=await instagramOnly(root,reader);
    assert.equal(result.status,"unavailable");
    assert.equal(urls.length,1);
    const raw=await readFile(at("instagram-current"),"utf8");
    assert.ok(!raw.includes(warn));
    const label=(await socialStatus(root,JSON.parse(raw).cutoff)).instagram;
    if(status===402||status===409)assert.match(label,/allowance/);
    if(status===401||status===403)assert.match(label,/Zernio/);
  }
  let sent=0;
  for(const keyFor of [async()=>"other-vendor",async()=>{throw Error(warn)}]){
    const reader=zernioReader(keyFor,async()=>{sent++;throw Error(warn)});
    const {delivery}=await reader(settings,true);
    assert.equal(delivery.issue,"authorization");
    assert.ok(!JSON.stringify(delivery).includes(warn));
  }
  assert.equal(sent,0);
});
