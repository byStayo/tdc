import assert from "node:assert/strict";
import test from "node:test";
import {mkdtemp,rm,readFile,stat,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {sentisenseCredential,sentisenseResponse,recognizeKeptAccess} from "../lib/consensus/sentisense.ts";

test("preview credentials can graduate only with verified responses for the same active key and no temporary headers",async t=>{
 const folder=await mkdtemp(join(tmpdir(),"tdc-test-access-"));
 const file=join(folder,"temporary-access.json");
 const env=process.env.SENTISENSE_API_KEY;
 delete process.env.SENTISENSE_API_KEY;
 t.after(async()=>{if(env!==undefined)process.env.SENTISENSE_API_KEY=env;await rm(folder,{force:true,recursive:true});});
 const key="ss_live_not_a_real_credential";
 const expiresAt=Math.trunc(Date.now()/1000)+2000;
 const set=async(apiKey:string,expiresAt:number)=>writeFile(file,JSON.stringify({apiKey,expiresAt}),{mode:0o600});
 await set(key,expiresAt);
 const seen:string[]=[];
 t.mock.method(globalThis,"fetch",async(u:string)=>{
   assert.equal(u,"https://app.sentisense.ai/api/v1/stocks/SPY/sentiment");
   const h=new Headers();
   if(seen.length)h.set(seen.pop()!,"temporary");
   return Response.json({ok:true},{headers:h});
 });
 const flags=[];
 for(const header of ["X-SentiSense-Key-Status","X-SentiSense-Key-Expires-At","X-SentiSense-Keep-Url"]){
   seen.push(header);
   const result=await sentisenseResponse("stocks/SPY/sentiment",key);
   flags.push(result.temporary);
   assert.equal(result.temporary,true);
 }
 const clean=await sentisenseResponse("stocks/SPY/sentiment",key);
 assert.equal(clean.temporary,false);
 const all=Array<boolean>(5).fill(false);
 assert.equal(await recognizeKeptAccess(folder,key,flags.concat([false,false])),false);
 assert.equal(await recognizeKeptAccess(folder,key,all.slice(1)),false);
 assert.equal(await recognizeKeptAccess(folder,key+"changed",all),false);
 assert.equal((await sentisenseCredential(folder)).access,"temporary");
 assert.equal(await recognizeKeptAccess(folder,key,all),true);
 assert.equal((await sentisenseCredential(folder)).access,"configured");
 const mark=join(folder,"kept-receipt.json");
 assert.equal((await stat(mark)).mode&0o777,0o600);
 assert.ok(!(await readFile(mark,"utf8")).includes(key));
 await set(key+"changed",expiresAt-4000);
 assert.deepEqual(await sentisenseCredential(folder),{access:"temporary-credential-expired"});
 assert.equal(await recognizeKeptAccess(folder,key+"changed",all),false);
 await writeFile(join(folder,"credentials.json"),JSON.stringify({apiKey:"ss_live_earlier"}),{mode:0o600});
 assert.equal((await sentisenseCredential(folder)).apiKey,"ss_live_earlier");
 assert.equal(await recognizeKeptAccess(folder,key,all),false);
});
