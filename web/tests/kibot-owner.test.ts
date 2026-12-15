import assert from "node:assert/strict";
import childProcess from "node:child_process";
import {mkdtemp, readFile, rm, stat, symlink} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test, {type TestContext} from "node:test";
import {acquirePublicationLock} from "../lib/publication-lock.ts";
import {durableJSON} from "../lib/publication-storage.ts";
import {kibotPrimaryPolicy, registerKibotPrimary, kibotSelectedTarget, type PrimaryPolicy} from "../lib/consensus/kibot-eod-primary.ts";
import {kibotSubscriberCredentials} from "../lib/consensus/kibot-subscriber.ts";
import {connectKibotOwner,kibotChoiceSummary,type KeychainSetup} from "../lib/consensus/kibot-owner.ts";
import {isKibotBinding,type KibotBinding} from "../lib/consensus/kibot-keychain.ts";

const packages=["SPY","QQQ","IWM","DIA","TLT"];
const authorized=(funds:string[])=>"200 OK\nAuthorizations\n=====================\n"+funds.map(f=>f+",1/1/1998,1\n").join("");
const login={user:"demo-enrollment-fixture",password:"not a production password"};
async function sample(t:TestContext,body=authorized(packages)){
  const root=await mkdtemp(join(tmpdir(),"tdc-kibot-owner-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  for(const key of ["KIBOT_PRODUCTION_USER","KIBOT_PRODUCTION_PASSWORD"]){
    const prior=process.env[key];delete process.env[key];
    t.after(()=>{if(prior!==undefined)process.env[key]=prior;else delete process.env[key]});
  }
  const file=join(root,".consensus/private-kibot/production-credentials.json");
  const created:string[]=[],removed:string[]=[],reads:string[]=[],actions:string[]=[],unexpected:string[]=[];
  let ref:string|undefined;
  const keychain:KeychainSetup={
    create(binding,slot){ref??=binding.reference;assert.equal(binding.reference,ref);created.push(slot);},
    remove(binding,slot){assert.equal(binding.reference,ref);removed.push(slot);}
  };
  // Test doubles only. Never contact the local keychain or a paid account.
  t.mock.method(childProcess,"execFileSync",(command:string,args:string[],options:{stdio:string[]})=>{
    const slot=args[2]?.split(".").at(-1);
    if(command!=="/usr/bin/security" || args.length!==6 || args[0]!=="find-generic-password" ||
      args[1]!=="-s" || args[2]!=="com.bystayo.daily-consensus.kibot."+slot || args[3]!=="-a" ||
      args[4]!==ref || args[5]!=="-w" || !slot || !Object.hasOwn(login,slot) ||
      options.stdio.join()!=="ignore,pipe,pipe")unexpected.push("Keychain");
    reads.push(slot!);
    return login[slot as keyof typeof login]+"\n";
  });
  t.mock.method(globalThis,"fetch",async(address:string,options:RequestInit)=>{
    const u=new URL(address);
    if(u.origin!=="https://api.kibot.com" || u.pathname!=="/" || u.searchParams.get("user")!==login.user ||
      u.searchParams.get("password")!==login.password || options.redirect!=="error" || options.cache!=="no-store")
      unexpected.push("request");
    actions.push(u.searchParams.get("action")!);
    return new Response(body);
  });
  t.after(()=>assert.deepEqual(unexpected,[]));
  return {root,file,created,removed,actions,reads,keychain};
}

test("an owner setup verifies all five funds once, never requests a price and reuses only the dedicated binding",async t=>{
  const s=await sample(t);
  const status=await connectKibotOwner(s.root,s.keychain);
  assert.ok(status.selected && status.decisionAt);
  assert.deepEqual(s.actions,["login"]);
  assert.deepEqual(s.created,["user","password"]);
  assert.deepEqual(s.reads,s.created);
  assert.deepEqual(s.removed,[]);
  const file=await readFile(s.file,"utf8"),policy=await kibotPrimaryPolicy(s.root);
  assert.ok(isKibotBinding(JSON.parse(file)));
  assert.equal((await stat(s.file)).mode&0o777,0o600);
  assert.ok(policy && status.decisionAt===policy.registeredAt);
  assert.equal(kibotSelectedTarget(policy,"2026-11-19T12:45:00.000Z","daily"),null);
  for(const value of Object.values(login))assert.ok(!(file+JSON.stringify(policy)+JSON.stringify(status)).includes(value));
  await assert.rejects(connectKibotOwner(s.root,s.keychain),/existing subscriber/);
  assert.deepEqual(await kibotSubscriberCredentials(s.root),login);
  assert.equal(s.reads.length,4);
  assert.equal(s.actions.length,1);
  const resumed=await registerKibotPrimary(s.root,"resume-default");
  assert.equal(kibotChoiceSummary(resumed,new Date().toISOString()).selected,false);
  assert.equal(s.actions.length,1);
});

test("an incomplete subscription cannot select any fund and cleanup is restricted to the fresh pair",async t=>{
  const s=await sample(t,authorized(packages.slice(0,4)));
  await assert.rejects(connectKibotOwner(s.root,s.keychain),/all five ETFs/);
  assert.deepEqual(s.removed,["password","user"]);
  assert.deepEqual(s.actions,["login"]);
  await assert.rejects(stat(s.file),{code:"ENOENT"});
  assert.equal(await kibotPrimaryPolicy(s.root),null);
});

test("a refused Keychain prompt or concurrent publisher cannot replace prior settings or create a decision",async t=>{
  const s=await sample(t);
  const stopped={...s.keychain,create:(binding:KibotBinding,slot:"user"|"password")=>{
    if(slot==="password")throw Error("cancelled");
    s.keychain.create(binding,slot);
  }};
  await assert.rejects(connectKibotOwner(s.root,stopped),/cancelled/);
  assert.deepEqual(s.removed,["user"]);
  process.env.KIBOT_PRODUCTION_USER="owner-supplied";
  await assert.rejects(connectKibotOwner(s.root,s.keychain),/existing subscriber/);
  assert.deepEqual(s.actions,[]);
  assert.deepEqual(s.reads,[]);
  assert.deepEqual(s.created,["user"]);
});

test("busy publication lock returns both fresh slots without touching the ledger or provider",async t=>{
  const s=await sample(t);
  const release=await acquirePublicationLock(s.root,"test-owner-busy");
  try {await assert.rejects(connectKibotOwner(s.root,s.keychain),/lock is busy/);}
  finally {await release();}
  assert.deepEqual(s.removed,["password","user"]);
  assert.deepEqual(s.actions,[]);
  await assert.rejects(stat(s.file),{code:"ENOENT"});
  assert.equal(await kibotPrimaryPolicy(s.root),null);
});

test("reject a mixed or redirected configuration before accessing Keychain",async t=>{
  const s=await sample(t);
  const target=s.file+".fixture";
  await durableJSON(target,login);
  await symlink(target,s.file);
  await assert.rejects(kibotSubscriberCredentials(s.root),/Invalid private/);
  await assert.rejects(connectKibotOwner(s.root,s.keychain),/existing subscriber/);
  await rm(s.file);
  await durableJSON(s.file,{...login,storage:"macos-keychain-v1",reference:"4".repeat(32)});
  await assert.rejects(kibotSubscriberCredentials(s.root),/Invalid private/);
  assert.deepEqual(s.created,[]);
  assert.deepEqual(s.reads,[]);
  assert.deepEqual(s.actions,[]);
});

test("status is honest about strictly later ordinary openings, holidays, unresolved dates and choices",()=>{
  assert.equal(kibotChoiceSummary(null,"2026-11-25T14:29:59.999Z").nextOpening,"2026-11-25");
  assert.equal(kibotChoiceSummary(null,"2026-11-25T14:30:00.000Z").nextOpening,"2026-11-30");
  assert.equal(kibotChoiceSummary(null,"2026-12-24T12:30:00.000Z").nextOpening,"2026-12-28");
  assert.equal(kibotChoiceSummary(null,"2028-07-02T22:00:00.000Z").nextOpening,null);
  const future={registeredAt:"2026-12-16T13:00:00.000Z",changes:[]} as unknown as PrimaryPolicy;
  assert.throws(()=>kibotChoiceSummary(future,"2026-12-15T10:00:00.000Z"),/clock/);
});
