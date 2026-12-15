import {test} from "node:test";
import assert from "node:assert/strict";
import {chmod,link,mkdir,mkdtemp,readFile,rm,stat,symlink,unlink,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {createHash} from "node:crypto";
import {calendarFolder,fundCalendarStatus,renderFundCalendar,renderFundCalendarSummary} from "../lib/consensus/private-fund-calendar.ts";
import {priceCheckMarkup,readPriceCheck} from "../lib/consensus/private-fund-price.ts";
import {installReplay,privateReplayMarkup,reportMatches} from "../lib/consensus/private-replay-file.ts";

test("offline calendar has one hashed script, escapes embedded data and bounds the report",async()=>{
  const template=await readFile("lib/consensus/fund-calendar-report.html","utf8");
  const marker="</script><script>wrong()</script>";
  const html=privateReplayMarkup(template,{value:marker});
  const code=html.match(/<script>([\s\S]*?)<\/script>/)![1];
  assert.doesNotThrow(()=>new Function(code));
  assert(html.includes("script-src 'sha256-"+createHash("sha256").update(code).digest("base64")+"'"));
  assert(!html.includes(marker));
  assert.deepEqual(JSON.parse(html.match(/id="data">(.+?)<\/script>/)![1]),{value:marker});
  assert(!html.match(/https?:\/\/|<script src|%%DATA%%|%%HASH%%/));
  for(const src of [template+"<script>extra()</script>",template+"%%HASH%%",template.replace("%%DATA%%","")])
    assert.throws(()=>privateReplayMarkup(src,{}));
  assert.throws(()=>privateReplayMarkup(template,{big:"x".repeat(1_000_000)}));
});

test("partial or unverified records cannot put results on the board or replace existing work",async()=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-calendar-test-"));
  try{
    const folder=join(root,calendarFolder);
    assert.equal(await fundCalendarStatus(root),null);
    assert.equal(renderFundCalendarSummary(null),"");
    await mkdir(folder,{mode:0o700,recursive:true});
    const path=join(folder,"report.html");
    await writeFile(path,"kept",{mode:0o600});
    for(const incomplete of ["","comparison","prices"]){
      if(incomplete)await writeFile(join(folder,incomplete+".json"),"{}",{mode:0o600});
      const status=await fundCalendarStatus(root);
      assert.equal(status,"review");
      assert.doesNotMatch(renderFundCalendarSummary(status),/href|cf-top/);
      await assert.rejects(renderFundCalendar(root,false),/independently verified/);
      assert.equal(await readFile(path,"utf8"),"kept");
    }
  }finally{await rm(root,{recursive:true,force:true});}
});

test("owner file preserves other reports, rejects shared paths and checks without writing",async()=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-owner-html-"));
  try{
    const path=join(root,"report.html"),second=join(root,"other.html");
    const name="Fixture";
    const html="<!doctype html>\n<!-- Fixture -->\n<section>1</section>";
    const next=html.replace(">1<",">2<");
    const install=(body:string,check=false)=>installReplay(path,body,name,check);
    await assert.rejects(install(html,true));
    await assert.rejects(stat(path));
    await install(html);
    assert.equal((await stat(path)).mode&0o777,0o600);
    await install(html,true);
    await assert.rejects(install(next,true));
    assert.equal(await reportMatches(path,html),true);
    await install(next);
    assert.equal(await reportMatches(path,next),true);
    await link(path,second);
    assert.equal(await reportMatches(path,next),false);
    await assert.rejects(install(html));
    await unlink(path);
    await symlink(second,path);
    await assert.rejects(install(html));
    assert.equal(await readFile(second,"utf8"),next);
    await unlink(path);
    await writeFile(path,"unrelated",{mode:0o600});
    await assert.rejects(install(html));
    assert.equal(await readFile(path,"utf8"),"unrelated");
    await writeFile(path,next);
    await chmod(path,0o644);
    await assert.rejects(install(html));
    assert.equal(await reportMatches(path,next),false);
    await chmod(path,0o600);
    await chmod(root,0o755);
    await assert.rejects(install(html));
  }finally{await rm(root,{recursive:true,force:true});}
});

test("a price check stays hidden until the independently verified packet is complete",async()=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-second-feed-"));
  try{
    const folder=join(root,".consensus/private-research/fund-price-check-v1");
    assert.equal(await readPriceCheck(root,[]),null);
    assert.equal(priceCheckMarkup(null),"");
    await mkdir(folder,{mode:0o700,recursive:true});
    await writeFile(join(folder,"scores.json"),'{"results":[{"fund":"invented"}]}',{mode:0o600});
    const view=await readPriceCheck(root,[]);
    assert.equal(view,"review");
    assert.doesNotMatch(priceCheckMarkup(view),/invented|provider-fund|<table/);
  }finally{await rm(root,{recursive:true,force:true});}
});
