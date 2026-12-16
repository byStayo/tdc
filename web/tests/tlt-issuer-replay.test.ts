import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ETF_CASH_SOURCES } from "../lib/consensus/corporate-adjustment.ts";
import { readTltIssuer } from "../lib/consensus/market-history-settlement.ts";
import { tltCashFromOriginal, withTltReport } from "../lib/consensus/tlt-issuer-replay.ts";

const sha = (s:string)=>createHash("sha256").update(s).digest("hex");
const d=sha("file 1"),next=sha("file 2");
const source=ETF_CASH_SOURCES.TLT;
const valid=(sha256=d)=>JSON.stringify({symbol:"TLT",source,sha256,cash:[{session:"2026-11-02",amount:0.343177}]});
const unavailable=(code:string)=>Object.assign(Error("decoder unavailable"),{code});

test("a private report reuses identical TLT bytes only, with a separate cash array for every caller",async()=>{
  let calls=0;
  const parse=(stamp=d)=>tltCashFromOriginal(stamp,()=>{calls++;return valid(stamp);});
  await withTltReport(async()=>{
    parse()[0].amount=99;
    await Promise.resolve();
    assert.equal(parse()[0].amount,0.343177);
    parse(next);
    assert.equal(calls,2);
    await withTltReport(async()=>{parse();});
    assert.equal(calls,3);
  });
  await withTltReport(async()=>{parse();});
  parse();parse();
  assert.equal(calls,6);
});

test("retry only a transient offline child failure once inside a read-only report",async()=>{
  for (const code of ["EAGAIN","ETIMEDOUT"]) {
    let calls=0;
    const decoder=()=>{ if (++calls===1) throw unavailable(code); return valid(); };
    assert.throws(()=>tltCashFromOriginal(d,decoder),/unavailable/);
    assert.equal(calls,1);
    calls=0;
    await withTltReport(async()=>{
      assert.equal(tltCashFromOriginal(d,decoder)[0].amount,0.343177);
      assert.equal(calls,2);
      calls=0;
      assert.throws(()=>tltCashFromOriginal(next,()=>{calls++;throw unavailable(code);}),/unavailable/);
      assert.equal(calls,2);
    });
  }
});
test("a bad or conflicting issuer result must never be retried or cached",async()=>{
  let calls=0;
  await withTltReport(async()=>{
    assert.throws(()=>tltCashFromOriginal(d,()=>{calls++;throw unavailable("ENOENT");}),/unavailable/);
    assert.throws(()=>tltCashFromOriginal(d,()=>{calls++;return valid(next);}),/reproduced/);
    assert.throws(()=>tltCashFromOriginal(d,()=>{calls++;return "invalid";}),SyntaxError);
    assert.equal(tltCashFromOriginal(d,()=>{calls++;return valid();})[0].session,"2026-11-02");
    assert.equal(calls,4);
  });
});

test("a warm report still authenticates original bytes, file permissions and observation time",async()=>{
  const root=await mkdtemp(join(tmpdir(),"dc-issuer-"));
  const session="2026-11-02",at="2026-11-02T23:30:00.000Z";
  const folder=join(root,".consensus/private-firstrate/captures",session);
  const bin=join(folder,"issuer-TLT.bin");
  const column=(name:string,n:number)=>`"${name}":{"name":"${name}","fullName":"performance.distributions.table.${name}","value":[${n}]}`;
  const body="{"+column("exDate",20261102)+","+column("totalDistribution",0.343177)+"}";
  const read=(now=at)=>readTltIssuer(root,{session,kind:"firstrate"},now);
  try {
    await mkdir(folder,{recursive:true});
    await writeFile(join(folder,"issuer-TLT.json"),JSON.stringify({url:source,capturedAt:at,sha256:sha(body)}),{mode:0o600});
    await writeFile(bin,body,{mode:0o600});
    await withTltReport(async()=>{
      assert.equal((await read())?.cash[0].amount,0.343177);
      await assert.rejects(read("2026-11-02T22:30:00.000Z"),/Invalid private/);
      await chmod(bin,0o644);
      await assert.rejects(read(),/Invalid private/);
      await chmod(bin,0o600);
      await writeFile(bin,body.replace("343177","343178"));
      await assert.rejects(read(),/differs/);
    });
    // Exercise an original larger than the child input pipe, without
    // sharing a decoded value across either read.
    const large=" ".repeat(2_500_000)+body;
    await writeFile(bin,large);
    await writeFile(join(folder,"issuer-TLT.json"),JSON.stringify({url:source,capturedAt:at,sha256:sha(large)}));
    for(let i=0;i<2;i++) assert.equal((await read())?.cash[0].amount,0.343177);
    const target=join(folder,"copy.bin");
    await writeFile(target,large,{mode:0o600});
    await rm(bin);
    await symlink(target,bin);
    await assert.rejects(read(),/Invalid private/);
  } finally { await rm(root,{recursive:true,force:true}); }
});
