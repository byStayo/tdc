import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { archiveArguments, archivePaths, canonicalDeployment, checkBinding, deliveryState, deploymentUrl, host, listedDeployments,
  markSubmission, project, releaseArgs, releaseWitness, team, verifyAction } from "../lib/consensus/release-checks.ts";
import { verify, verifyBeforeOpening } from "../scripts/verify-live-consensus.ts";

const commit="3".repeat(40);
const issue="2026-12-13T18-22-01-797Z";
const url="https://"+project+"-release1-"+team+".vercel.app";
const cli="Vercel CLI 50.4.8\nFetching deployments in "+team+"\n";
const start=cli+"> Deployments for "+team+"/"+project+" [162ms]\n";
const empty=cli+"> No deployments found.\n";
const binding={projectName:project,orgId:"different",projectId:"different"};
const base={id:"dpl_123a",target:"production",readyState:"READY",aliases:[host],name:project,
  contextName:team,url:new URL(url).host};
const prior={id:"2026-12-12T18-22-01-797Z",issuedAt:"2026-12-12T18:22:01.797Z",engineVersion:"existing",sha256:"e".repeat(64)};
const next={...prior,id:issue,issuedAt:"2026-12-13T18:22:01.797Z",sha256:"d".repeat(64)};
const history=[prior,next];
const paths=[".vercelignore","package.json","package-lock.json","lib/consensus/current.json","lib/community-current.json",
  "lib/consensus/evaluation-state.json","public/consensus/index.json"];
const entry=(p:string,mode="100644")=>mode+" blob "+commit+"\t"+p+"\0";
const tree=paths.map(p=>entry(p)).join("");

test("importing the live verifier leaves pre-open enrollment to explicit callers",()=>{
  assert.equal(typeof verify,"function");
  assert.equal(typeof verifyBeforeOpening,"function");
});

test("an explicit action, full pin and actual timestamp are required",()=>{
  assert.deepEqual(releaseArgs(["--preflight"]),{mode:"--preflight"});
  for (const mode of ["--deploy","--verify","--check"])
    assert.deepEqual(releaseArgs([mode,commit,issue]),{mode,commit,edition:issue});
  for(const args of [[],["--preflight",issue],["deploy",commit,issue],["--deploy",commit.slice(0,8),issue],
    ["--check",commit,"../"+issue],["--deploy",commit,issue.replace("T18","T25")],
    ["--deploy",commit,issue.replace("12-13","02-30")],["--deploy",commit,issue,"--yes"]])
    assert.throws(()=>releaseArgs(args));
});

test("an unrelated binding, account override and nested app root fail closed",()=>{
  assert.throws(()=>checkBinding(JSON.stringify(binding)));
  assert.throws(()=>checkBinding(JSON.stringify(binding),"wrong-team"));
  assert.throws(()=>checkBinding(JSON.stringify({...binding,settings:{rootDirectory:"web"}})));
});

test("require affirmative provider evidence for empty and nonempty deployment listings",()=>{
  assert.deepEqual(listedDeployments("",empty),[]);
  assert.deepEqual(listedDeployments(url+"\n",start),[url]);
  assert.equal(listedDeployments(url+"\n"+url.replace("release1","release2"),start).length,2);
  for (const [stdout,stderr] of [["",cli],[url,empty],["",start],[url,cli],[url,start.replace(project,"other")],
    [url+"\ninvalid",start],["access denied",""]]) assert.throws(()=>listedDeployments(stdout,stderr));
});

test("one existing production URL and a ready canonical domain are mandatory",()=>{
  assert.equal(deploymentUrl(url+"\n"),url);
  for (const bad of [url+"/stream",url.replace("https","http"),url.replace(project,"other"),
    url.replace("release1","other/@"),url+"\n"+url,url.replace(team,"other"),url.replace("release1","")])
    assert.throws(()=>deploymentUrl(bad));
  assert.deepEqual(canonicalDeployment(JSON.stringify(base)),{id:base.id,url});
  for (const delta of [{target:"preview"},{readyState:"QUEUED"},{aliases:[]},{id:"unknown"},{contextName:"z"},
    {name:"different"},{url:"elsewhere.vercel.app"}])
    assert.throws(()=>canonicalDeployment(JSON.stringify({...base,...delta})));
});

test("an omitted alias list requires exact independent evidence for the same ready production deployment",()=>{
  const inspect=JSON.stringify({...base,aliases:undefined});
  const row="  "+base.url+"    "+host+"  42d\n";
  const listing={stdout:row,stderr:"> aliases found under "+team+" [942ms]\n"};
  assert.deepEqual(canonicalDeployment(inspect,listing),{id:base.id,url});
  assert.throws(()=>canonicalDeployment(inspect));
  for(const stdout of ["",row+row,row.replace(host,"www."+host),row.replace("release1","release2"),
    row.replace(host,host+".example"),row.replace("42d",""),row+"  other.vercel.app "+host+" 1d\n"])
    assert.throws(()=>canonicalDeployment(inspect,{...listing,stdout}));
  for(const stderr of ["",listing.stderr.replace(team,"other"),listing.stderr.replace(team,team+"-other")])
    assert.throws(()=>canonicalDeployment(inspect,{...listing,stderr}));
  for(const aliases of [[],null,["www."+host]])
    assert.throws(()=>canonicalDeployment(JSON.stringify({...base,aliases}),listing));
  for(const delta of [{contextName:"other"},{target:"preview"},{id:"bad"},{readyState:"BUILDING"}])
    assert.throws(()=>canonicalDeployment(JSON.stringify({...base,aliases:undefined,...delta}),listing));
});

test("preserve every archive and refuse simultaneous changes, rewrites, backlogs or reordering",()=>{
  assert.equal(deliveryState(history,[{...prior}],issue),"one_new_issue");
  assert.equal(deliveryState(history,structuredClone(history),issue),"already_live");
  for (const live of [[],[next,prior],[{...prior,sha256:"different"}],[next],[prior,next,next]])
    assert.throws(()=>deliveryState(history,live,issue));
  assert.throws(()=>deliveryState([prior,{...prior,id:"extra"},next],[prior],issue));
  assert.throws(()=>deliveryState([prior,next,next],history,issue));
  assert.throws(()=>deliveryState(history,history,"old"));
});

test("an already-live issue cannot be resubmitted and an unrelated commit cannot be verified",()=>{
  verifyAction("--check","already_live",[],url);
  verifyAction("--verify","already_live",[url],url);
  verifyAction("--deploy","one_new_issue",[],url);
  assert.throws(()=>verifyAction("--verify","already_live",[],url));
  assert.throws(()=>verifyAction("--verify","one_new_issue",[url],url));
  assert.throws(()=>verifyAction("--deploy","already_live",[],url));
  assert.throws(()=>verifyAction("--deploy","one_new_issue",[url],url));
});

test("bundle inventory permits regular tracked files and rejects hidden work, links and truncated exports",()=>{
  assert.equal(archivePaths(tree+entry("scripts/check.sh","100755")).size,paths.length+1);
  for (const name of [".consensus/private.json","nested/.editorial/report",".env.production","nested/.ENV","node_modules/x",
    ".git/config",".vercel/project.json","../outside","/absolute","nested\\private","package.json"])
    assert.throws(()=>archivePaths(tree+entry(name)));
  for (const invalid of [tree.slice(1),tree.slice(0,-1),tree+entry("link","120000"),tree+entry("module","160000"),
    tree.replace("package-lock.json","lock-file")])
    assert.throws(()=>archivePaths(invalid));
});

test("from the web checkout Git exports the web subtree at the deployment root",t=>{
  const git="/usr/bin/git";
  if (process.env.VERCEL==="1" || !process.cwd().endsWith("/web")) return t.skip("requires the source checkout");
  const revision=execFileSync(git,["rev-parse","HEAD"],{encoding:"utf8"}).trim();
  const tar=execFileSync(git,[...archiveArguments(revision),"package.json","lib/consensus/current.json"],{maxBuffer:8_000_000});
  const files=execFileSync("/usr/bin/tar",["-tf","-"],{input:tar,encoding:"utf8"});
  assert.deepEqual(files.trim().split("\n").filter(name=>!name.endsWith("/")).sort(),["lib/consensus/current.json","package.json"]);
});

test("a lost response leaves an immutable receipt blocking both restarts and a changed commit for the same edition",async()=>{
  const home=await mkdtemp(join(tmpdir(),"tdc-submit-test-"));
  try {
    const dir=join(home,"receipts");
    const send=()=>markSubmission(dir,issue,commit,base.id);
    const race=await Promise.allSettled([send(),send()]);
    assert.equal(race.filter(result=>result.status==="fulfilled").length,1);
    await assert.rejects(send(),/already started/);
    await assert.rejects(markSubmission(dir,issue,"1".repeat(40),base.id),/already started/);
    await assert.rejects(markSubmission(dir,"../invalid",commit,base.id),/Invalid/);
    const name=issue+".submission.json";
    assert.deepEqual(await readdir(dir),[name]);
    const saved=JSON.parse(await readFile(join(dir,name),"utf8"));
    assert.equal(saved.commit,commit);
    assert.equal(saved.baseDeployment,base.id);
    assert.equal((await stat(join(dir,name))).mode & 0o077,0);
  } finally {await rm(home,{recursive:true,force:true});}
});

test("preflight or build delays cannot erase an intended pre-open check",()=>{
  const open="2026-12-14T14:30:00.000Z",before="2026-12-14T14:29:59.999Z",later="2026-12-14T14:30:03.100Z";
  const evening="2026-12-13T23:30:00.000Z";
  assert.equal(releaseWitness("--deploy",evening,open,before),"check");
  assert.equal(releaseWitness("--deploy",before,open,open),"missed");
  assert.equal(releaseWitness("--deploy",evening,open,later),"missed");
  assert.equal(releaseWitness("--deploy",open,open,later),"after_open");
  assert.equal(releaseWitness("--deploy",later,open,later),"after_open");
  for (const mode of ["--verify","--preflight","--check"] as const)
    assert.equal(releaseWitness(mode,before,open,later),"none");
  assert.equal(releaseWitness("--deploy",before,null,later),"none");
  assert.throws(()=>releaseWitness("--deploy",before,open,evening),/clock/);
  assert.throws(()=>releaseWitness("--deploy",evening,"invalid",before),/clock/);
});
