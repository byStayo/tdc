import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp,rm,writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { durableDirectory } from "../lib/publication-storage.ts";
import { checkSavedCrossVolumes,compareShortCrossVolume } from "../lib/consensus/short-cross-volumes.ts";

const data="11/27/2026,QQQ,,1000,2050,0,\r\n11/27/2026,TLT,,1200,2700,0,";
const receipt=(rows=data)=>{
  const b=Buffer.from("Date      ,Symbol,ListingMarket,OpeningCross,ClosingCross,IntradayCross,\r\n"+
    "----------,------,-------------,------------,------------,-------------,\r\n"+rows+"\r\n");
  return {source:"https://www.nasdaqtrader.com/files/crosses/CrossStats20261127.txt",
    contentType:"text/plain",status:200,date:"Fri, 27 Nov 2026 20:00:00 GMT",receivedAt:"2026-11-27T20:00:01.200Z",
    body:b.toString("base64"),sha256:createHash("sha256").update(b).digest("hex")};
};
const session="2026-11-27",asOf="2026-11-27T20:10:00.000Z";
const listing={from:session,through:session,symbol:"QQQ" as const,receivedAt:asOf,sha256:"5".repeat(64),
  rows:[{session,shares:2050,price:123,earlyClose:true,printedAt:"2026-11-27T18:00:00.002Z"}]};
test("matched lots are never opening prices, price adjustments or settlements",()=>{
 const r=compareShortCrossVolume(receipt(),listing,session,asOf);
 assert.equal(r.closingVolumeMatches,true);
 assert.deepEqual([r.fund,r.openingVolumeConfirmed,r.openingPriceVerified,r.settlement],["QQQ",true,false,false]);
 assert.doesNotMatch(JSON.stringify(r),/2050|1000|123/);
 assert.equal(compareShortCrossVolume(receipt(),{...listing,symbol:"TLT"},session,asOf).closingVolumeMatches,false);
});
test("wrong day, wrong exchange, duplicated ticker, malformed amounts, delivery or original fail closed",()=>{
 const c=receipt();
 for(const r of [receipt(data.replace("11/27","11/28")),receipt(data.replace("QQQ,,","QQQ,P,")),
   receipt(data.replace("TLT","QQQ")),receipt(data.replace("1000","99")),receipt(data.replace("2050","2e3")),
   {...c,status:403},{...c,sha256:"1".repeat(64)},{...c,source:"https://example.com/"},
   {...c,date:"Fri, 27 Nov 2026 15:00:00 GMT"},{...c,receivedAt:"2026-11-27T20:30:00.000Z"}])
   assert.throws(()=>compareShortCrossVolume(r,listing,session,asOf));
 assert.throws(()=>compareShortCrossVolume(c,listing,"2026-11-30",asOf));
 assert.throws(()=>compareShortCrossVolume(c,listing,session,c.receivedAt));
});
test("replay inspects short sessions only and distinguishes an absent file from a broken one",async t=>{
 t.mock.timers.enable({apis:["Date"],now:Date.parse(asOf)});
 const root=await mkdtemp(join(tmpdir(),"tdc-cross-"));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const directory=join(root,".consensus/private-nasdaq-crosses");
 await durableDirectory(directory,0o700);
 const file=join(directory,"volumes-"+session+".json");
 const check=async()=>(await checkSavedCrossVolumes(root,listing))[0].status;
 assert.equal(await check(),"missing");
 await writeFile(file,JSON.stringify(receipt()),{mode:0o600});
 assert.equal(await check(),"matched");
 await writeFile(file,JSON.stringify(receipt(data.replace("2050","5000"))));
 assert.equal(await check(),"difference");
 await writeFile(file,"{}");
 assert.equal(await check(),"unverified");
 assert.deepEqual(await checkSavedCrossVolumes(root,{...listing,rows:[{...listing.rows[0],earlyClose:false}]}),[]);
});
