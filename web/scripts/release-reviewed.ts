/** Operator-only handoff after editorial review and Git push. No schedule, collection, build retry or branch write. */
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, promisify } from "node:util";
import { currentCommunity } from "../lib/community.ts";
import { nextRuleTarget } from "../lib/consensus/daily-rule-window.ts";
import { exchangeSession } from "../lib/consensus/exchange-calendar.ts";
import { verifyPublicationTree } from "../lib/consensus/history.ts";
import { PUBLIC_ORIGIN } from "../lib/consensus/preopen-receipt.ts";
import { QUARTERLY_PRICE_FILE } from "../lib/consensus/quarterly-price-check.ts";
import { archiveArguments, archivePaths, canonicalDeployment, checkBinding, deliveryState, deploymentUrl,
  host, listedDeployments, markSubmission, project, releaseArgs, releaseWitness, team, verifyAction } from "../lib/consensus/release-checks.ts";
import type { HistoryEntry, Snapshot } from "../lib/consensus/types.ts";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { durableJSON } from "../lib/publication-storage.ts";
import { verify, verifyBeforeOpening } from "./verify-live-consensus.ts";

const startedAt=new Date(performance.timeOrigin).toISOString();
const root=fileURLToPath(new URL("../",import.meta.url));
const args=releaseArgs(process.argv.slice(2));
const receipts=join(root,".editorial","releases");
const command=promisify(execFile);
const git=async (...params:string[]) => (await command("/usr/bin/git",params,{cwd:root,timeout:45_000,
  maxBuffer:8_000_000,encoding:"utf8"})).stdout;
const sha=(raw:Buffer)=>createHash("sha256").update(raw).digest("hex");
const file=(name:string)=>readFile(join(root,name));
const read=async (name:string)=>JSON.parse((await file(name)).toString());
const binding=async()=>checkBinding((await file(".vercel/project.json")).toString(),
  process.env.VERCEL_ORG_ID,process.env.VERCEL_PROJECT_ID);
async function checkout() {
  await command("python3",["-B","scripts/check-publisher-checkout.py"],{cwd:root,timeout:50_000});
  const head=(await git("rev-parse","HEAD")).trim();
  if (args.mode!=="--preflight" && head!==args.commit)
    throw Error("The publishing checkout moved from the selected commit");
  return head;
}

async function vercel(params:string[],cwd=root) {
  try {
    return await command("vercel",[...params,"--scope",team,"--no-color"],{
      cwd,timeout:params[0]==="deploy"?1_200_000:40_000,encoding:"utf8",maxBuffer:12_000_000,
    });
  } catch (error) {
    // CLI messages can include account or provider details. Avoid copying them into receipts.
    throw Error("Vercel "+params[0]+" failed ("+(error as NodeJS.ErrnoException).code+
      "). Inspect the current deployment before taking another action.");
  }
}
async function listed(...filters:string[]) {
  const result=await vercel(["list",project,...filters]);
  return listedDeployments(result.stdout,result.stderr);
}
async function idle() {
  const active=await listed("--status","BUILDING,INITIALIZING,QUEUED");
  if (active.length) throw Error("Another deployment is in progress at "+active.join(", "));
}
async function canonical() {
  const {stdout}=await vercel(["inspect",host,"--json"]);
  const listing=Object.hasOwn(JSON.parse(stdout),"aliases") ? undefined :
    await vercel(["alias","list","--limit","100"]);
  return canonicalDeployment(stdout,listing);
}
const byCommit=(commit:string)=>listed("--meta","githubCommitSha="+commit);

async function published(path:string) {
  const response=await fetch(PUBLIC_ORIGIN+path,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(25_000)});
  if (!response.ok) throw Error("Public "+path+" returned HTTP "+response.status);
  if (path==="/api/community" && !response.headers.get("cache-control")?.includes("no-store"))
    throw Error("The community sample may be cached");
  return Buffer.from(await response.arrayBuffer());
}
async function previousState(history:HistoryEntry[],id:string) {
  const index=JSON.parse((await published("/consensus/index.json")).toString()) as HistoryEntry[];
  const state=deliveryState(history,index,id);
  const path="/consensus/"+index.at(-1)!.id+".json";
  if (!(await published(path)).equals(await file("public"+path)))
    throw Error("The current live archive differs from Git");
  return state;
}

async function locked<T>(digest:boolean,run:()=>Promise<T>) {
  const release=await acquirePublicationLock(root,"reviewed-release",digest?"following-digest.lock":"publish.lock");
  let failure;
  try {return await run();}
  catch(error){failure={error};throw error;}
  finally{await finishPublicationLock(release,failure);}
}

async function archive(commit:string,edition:string,destination:string) {
  const tree=commit+":web";
  const paths=archivePaths(await git("ls-tree","--full-tree","-r","-z",tree));
  const producer=spawn("/usr/bin/git",archiveArguments(commit),{cwd:root,stdio:["ignore","pipe","inherit"]});
  const consumer=spawn("/usr/bin/tar",["-xf","-","-C",destination],{cwd:root,stdio:["pipe","ignore","inherit"]});
  const success=(child:ReturnType<typeof spawn>)=>new Promise<void>((ok,fail)=>{
    child.once("error",fail);
    child.once("close",code=>code===0?ok():fail(Error("Git archive export failed")));
  });
  const transferred=await Promise.allSettled([success(producer),success(consumer),pipeline(producer.stdout,consumer.stdin)]);
  for (const t of transferred) if (t.status==="rejected") throw t.reason;
  const exported=await readdir(destination,{recursive:true,withFileTypes:true});
  const actual=exported.filter(e=>!e.isDirectory());
  if (actual.length!==paths.size || actual.some(e=>!e.isFile() || !paths.has(relative(destination,join(e.parentPath,e.name)))))
    throw Error("The exported web tree differs from the tracked file inventory");
  for (const path of ["lib/consensus/current.json","lib/consensus/evaluation-state.json","lib/community-current.json",
    "public/consensus/index.json","public/consensus/"+edition+".json","public/consensus/outcomes.json",
    "public/consensus/outcome-selection.json",".vercelignore"]) {
    if (!paths.has(path) || !(await readFile(join(destination,path))).equals(await file(path)))
      throw Error("Export is missing or differs at "+path);
  }
  const ignore=(await readFile(join(destination,".vercelignore"),"utf8")).split(/\r?\n/);
  if (![".env*",".consensus",".editorial"].every(name=>ignore.includes(name))) throw Error("Check upload exclusions");
  await mkdir(join(destination,".vercel"),{mode:0o700});
  await writeFile(join(destination,".vercel/project.json"),JSON.stringify(await binding()),{mode:0o600,flag:"wx"});
  return paths.size;
}

async function verifyPublicExtras(snapshot:Snapshot,checkQuarterly:boolean) {
  if (checkQuarterly && !(await published(QUARTERLY_PRICE_FILE)).equals(await file("public"+QUARTERLY_PRICE_FILE)))
    throw Error("The independent quarterly price check differs");
  const sample=JSON.parse((await published("/api/community")).toString()).sample;
  if (!isDeepStrictEqual(sample,currentCommunity(await read("lib/community-current.json"))))
    throw Error("The live social aggregate or its expiry differs");
  const roadmap=JSON.parse((await published("/research/roadmap.json")).toString());
  const expected=await read("public/research/roadmap.json");
  if (roadmap.edition!==snapshot.id || expected.edition!==snapshot.id ||
      ["dailyRules","views","settled","due","targets","selected","directions","issued"].some(
        key=>!isDeepStrictEqual(roadmap[key],expected[key]))) throw Error("Roadmap differs from reviewed release");
  const chart=(await published("/research/connections.html")).toString();
  if (!chart.includes(snapshot.id) && !chart.includes(snapshot.issuedAt)) throw Error("Wrong public feed chart");
  return {views:roadmap.views.length,aggregate:sample?.method??null,connections:"matched",quarterly:"matched"};
}

async function run() {
  const pin=await checkout();
  await binding();
  return locked(false,()=>locked(true,async()=>{
    await idle();
    const {current,history}=await verifyPublicationTree(root);
    const before=await canonical();
    const state=await previousState(history,current.id);
    if (args.mode==="--preflight") {
      if (state!=="already_live") throw Error("One issue is awaiting delivery. Reconcile it before collecting another");
      return {status:"checked",commit:pin,edition:current.id,state,live:before.id};
    }
    if (current.id!==args.edition) throw Error("Selected edition differs from the latest immutable issue");
    const path="public/consensus/"+current.id+".json";
    const bytes=await file(path);
    if (!bytes.equals(await file("lib/consensus/current.json"))) throw Error("Current and immutable bytes differ");
    const selected=await byCommit(pin);
    verifyAction(args.mode,state,selected,before.url);
    const identity={commit:pin,edition:current.id,archiveSha256:sha(bytes),issues:history.length};
    const session=nextRuleTarget(current.issuedAt);
    const opening=session && exchangeSession(session)?.openAt;
    let url=before.url;
    if (args.mode!=="--verify") {
      const stage=await mkdtemp(join(tmpdir(),"tdc-reviewed-"));
      try {
        const files=await archive(pin,current.id,stage);
        if (args.mode==="--check")
          return {status:"preview",...identity,state,files,live:before.id,priorDeployments:selected.length};
        if ((await read("public/research/roadmap.json")).edition!==current.id)
          throw Error("Generate the reviewed connection chart before deployment");
        await checkout();
        await idle();
        if ((await canonical()).id!==before.id) throw Error("Production moved while the bundle was prepared");
        await markSubmission(receipts,current.id,pin,before.id);
        console.log(JSON.stringify({status:"submitting",...identity,baseDeployment:before.id,files}));
        const response=await vercel(["deploy","--prod","--yes","--meta","githubCommitSha="+pin,
          "--meta","githubCommitRef=codex/daily-consensus-relaunch","--meta","consensusEdition="+current.id],stage);
        url=deploymentUrl(response.stdout);
        console.log(JSON.stringify({status:"submitted",url}));
      } finally {await rm(stage,{recursive:true,force:true});}
    }
    const live=args.mode==="--verify"?before:await canonical();
    if (live.url!==url || (args.mode==="--deploy" && !(await byCommit(pin)).includes(live.url)))
      throw Error("The canonical production deployment differs from the submitted commit. Reconcile without resubmitting");
    await checkout();
    const witness=releaseWitness(args.mode,startedAt,opening,new Date().toISOString());
    const capture=witness==="check";
    if (witness==="missed") {
      console.error("The release crossed the opening. No pre-open receipt can be recorded");
      process.exitCode=2;
    }
    if (capture) await verifyBeforeOpening(current,session!);
    else await verify(current);
    const extra=await verifyPublicExtras(current,!!capture);
    if ((await canonical()).id!==live.id) throw Error("The canonical site moved during live checks");
    const status=process.exitCode?"opening_needs_attention":"verified";
    const receipt={...identity,...extra,status,deployment:live.id,url,startedAt,witness,checkedAt:new Date().toISOString(),
      preopenTarget:capture?session:null};
    const name=args.mode==="--verify"?pin+".verification":pin+".delivery";
    await durableJSON(join(receipts,name+".json"),receipt,args.mode==="--deploy");
    return receipt;
  }));
}

try {
  console.log(JSON.stringify(await run()));
} catch(error) {
  console.error(error instanceof Error ? error.message : "Release failed");
  process.exitCode=1;
}
