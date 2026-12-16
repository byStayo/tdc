import { attachReviewedReleases, verifyReleaseCitations, validateReleaseCitation } from "../lib/reviewed-releases-editorial.ts";
import { laborPeriodEnd } from "../lib/consensus/review-sources.ts";
import type { EditorialEvidence } from "../scripts/collect-editorial-evidence.ts";
import { seedReleaseBook } from "./publisher-fixture.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { attachReview, type ReviewPacket } from "../lib/consensus/reviewed.ts";
import { publishSnapshot, verifyPublicationTree } from "../lib/consensus/history.ts";
import { laborCandidates, monetaryCandidates, prepareReviewSources, replayDevelopmentSource,
  verifyDevelopmentSource } from "../lib/consensus/review-sources.ts";

const cutoff = "2026-12-13T02:20:00.000Z";
const calendar = '<tr><td>Thursday, December 10, 2026</td><td>08:30 AM</td><td><strong>Consumer Price Index</strong> for November 2026</td></tr>';
const cpi = "Embargoed until 8:30 a.m. (ET) Thursday, December 10, 2026 Consumer Price Index - November 2026";
const fedCalendar = '<a href="/newsevents/pressreleases/monetary20261209a.htm">HTML</a>';
const content = "December 09, 2026 Federal Reserve issues FOMC statement For release at 2:00 p.m. EST The target range for the federal funds rate changed.";
const doc = (text:string) => ({bytes:Buffer.from(text),sha256:createHash("sha256").update(text).digest("hex"),retrievedAt:cutoff});
const packet = "lib/consensus/reviewed-developments.json";
async function setup(t: TestContext) {
  t.mock.timers.enable({ apis:["Date"], now:Date.parse(cutoff) });
  const root = await mkdtemp(join(tmpdir(),"tdc-review-"));
  t.after(() => rm(root,{recursive:true,force:true}));
  await mkdir(join(root,"lib/consensus"),{recursive:true});
  await writeFile(join(root,packet),'{"sources":[]}');
  return root;
}
const network = (fed = content, labor = cpi) => async (url:string,init?:RequestInit) => {
  assert.equal(init?.redirect, "error");
  if (url.endsWith("fomccalendars.htm")) return new Response(fedCalendar);
  if (url.endsWith("12_sched_list.htm")) return new Response(calendar);
  if (url.endsWith("cpi_12102026.htm")) return new Response(labor);
  if (url.endsWith("monetary20261209a.htm")) return new Response(fed);
  throw Error("Unexpected release URL");
};

test("seven-day discovery includes only elapsed official publications with matching New York clocks", () => {
  const candidates = laborCandidates(calendar,"2026-12",cutoff);
  const fed = monetaryCandidates(fedCalendar,cutoff);
  assert.equal(candidates.length,1);
  assert.equal(verifyDevelopmentSource(candidates[0],doc(cpi)).publishedAt,"2026-12-10T13:30:00.000Z");
  assert.equal(verifyDevelopmentSource(fed[0],doc(content)).publishedAt,"2026-12-09T19:00:00.000Z");
  assert.equal(laborCandidates(calendar,"2026-12","2026-12-10T13:29:59.999Z").length,0);
  assert.equal(laborCandidates(calendar,"2026-12","2026-12-17T13:30:00.001Z").length,0);
  assert.throws(()=>laborCandidates(calendar+calendar,"2026-12",cutoff));
  assert.throws(()=>laborCandidates(calendar.replace("Thursday","Friday"),"2026-12",cutoff));
  assert.throws(()=>verifyDevelopmentSource(fed[0],doc(content.replace("EST","EDT"))));
  assert.throws(()=>verifyDevelopmentSource(candidates[0],doc(cpi.replace("8:30","9:30"))));
  assert.throws(()=>verifyDevelopmentSource(candidates[0],doc(cpi.replace("Consumer","Producer"))));
  assert.throws(()=>verifyDevelopmentSource(candidates[0],{ ...doc(cpi), retrievedAt:"2026-12-09T00:00:00.000Z" }));
  assert.throws(()=>verifyDevelopmentSource({...fed[0],url:"https://example.com/"},doc(content)));
  assert.throws(()=>verifyDevelopmentSource(fed[0],{ ...doc(content), sha256:"f".repeat(64) }));
});

test("daily review saves private originals, ignores rotating markup and flags actual text changes", async t => {
  const root=await setup(t);
  const r=await prepareReviewSources(root,network("<script>1</script>"+content),false);
  assert.deepEqual(r.issues,[]);
  assert.deepEqual(r.releases.map(x=>x.status),["needs_review","needs_review"]);
  assert.equal(await readFile(join(root,packet),"utf8"),'{"sources":[]}');
  assert.ok(!JSON.stringify(r).includes("target range"));
  for (const item of r.releases) {
    assert.equal((await stat(join(root,item.original))).mode & 0o777,0o600);
    assert.deepEqual(await replayDevelopmentSource(root,item.source),item.source);
  }
  const reviewed=JSON.stringify({sources:r.releases.map(x=>x.source)});
  await writeFile(join(root,packet),reviewed);
  t.mock.timers.tick(1000);
  const b=await prepareReviewSources(root,network("<script>2</script>"+content),false);
  assert.deepEqual(b.releases.map(x=>x.status),["reviewed","reviewed"]);
  assert.deepEqual(b.releases[1].source,r.releases[1].source);
  const changed=await prepareReviewSources(root,network(content.replace("changed","rose")),false);
  assert.equal(changed.releases[1].status,"source_changed");
  assert.notEqual(changed.releases[1].original,r.releases[1].original);
  assert.deepEqual(await replayDevelopmentSource(root,r.releases[1].source),r.releases[1].source);
  assert.equal(await readFile(join(root,packet),"utf8"),reviewed);
});

test("mismatched files cannot re-enter the review queue and one failed source leaves the rest intact",async t=>{
  const root=await setup(t);
  const r=await prepareReviewSources(root,network(content,"no embargo"),false);
  assert.equal(r.issues.length,1);
  assert.equal(r.releases.length,1);
  const item=r.releases[0];
  const file=join(root,item.original);
  const row=JSON.parse(await readFile(file,"utf8"));
  row.base64=Buffer.from(content+" altered").toString("base64");
  await writeFile(file,JSON.stringify(row));
  await assert.rejects(replayDevelopmentSource(root,item.source));
  await assert.rejects(replayDevelopmentSource(root,{...item.source,id:"../../file"}));
  const next=await prepareReviewSources(root,network(),false);
  assert.equal(next.issues.length,1);
  assert.equal(next.releases[0].source.id,"release-cpi-2026-12-10");
});

test("the editorial release uses the actual observation month, even with a delayed report",()=>{
  const ppi = Buffer.from("PRODUCER PRICE INDEXES &mdash; FEBRUARY 2024");
  assert.equal(laborPeriodEnd("ppi",ppi),"2024-02-29");
  assert.equal(laborPeriodEnd("jolts",Buffer.from("JOB OPENINGS AND LABOR TURNOVER - DECEMBER 2025")),"2025-12-31");
  assert.throws(()=>laborPeriodEnd("ppi",Buffer.concat([ppi,Buffer.from(" "),ppi])));
  assert.throws(()=>laborPeriodEnd("ppi",Buffer.from(cpi)));
  assert.throws(()=>laborPeriodEnd("fed",ppi));
});

test("only a selected reviewed release with an intact receipt can join a brief",async t=>{
  const root=await setup(t);
  const {source,original}=(await prepareReviewSources(root,network(),false)).releases[0];
  const reviewed:ReviewPacket={schemaVersion:1,reviewer:"Test only",reviewedAt:cutoff,sources:[source],earnings:[],
    developments:[{id:"labor-release",title:"Test release",facts:"Reference period in the table.",sourceIds:[source.id],
      limitation:"Test only.",impacts:[{instrument:"SPY",channel:"Input costs",interpretation:"Test observation only."}]}]};
  await writeFile(join(root,packet),JSON.stringify(reviewed));
  const base:EditorialEvidence={scope:"market",schemaVersion:1,collectedAt:cutoff,sources:[],limitations:["Test only."]};
  const select=(ids=[source.id])=>attachReviewedReleases(root,base,ids);
  await assert.rejects(select(),/reviewed release/);
  await prepareReviewSources(root,network(),false);
  await assert.rejects(select([source.id,source.id]),/selection/);
  const evidence=await select();
  await verifyReleaseCitations(root,evidence);
  const s=evidence.sources[0];
  assert.equal(base.sources.length,0);
  assert.deepEqual(s.observationDates,["2026-11-30"]);
  assert.deepEqual(s.data,{publishedAt:source.publishedAt,periodEnd:"2026-11-30",sha256:source.sha256});
  assert.throws(()=>validateReleaseCitation({...s,kind:"sec_results"}));
  assert.throws(()=>validateReleaseCitation({...s,data:{...s.data as object,privateText:"hidden"}}));
  await assert.rejects(attachReviewedReleases(root,{...base,sources:Array(30).fill({...s,id:"OTHER"})},[source.id]),/full/);
  await assert.rejects(attachReviewedReleases(root,{...base,collectedAt:source.publishedAt},[source.id]),/packet/);
  await assert.rejects(verifyReleaseCitations(root,{...evidence,sources:[{...s,title:"Unreviewed"}]}),/differ/);
  await assert.rejects(verifyReleaseCitations(root,evidence,Date.now()+86_400_001),/Refresh/);
  await prepareReviewSources(root,network(content,cpi+" Revision."),false);
  await assert.rejects(verifyReleaseCitations(root,evidence),/reviewed release/);
  await prepareReviewSources(root,network(),false);
  await rm(join(root,original));
  await assert.rejects(verifyReleaseCitations(root,evidence),/original/);
});

test("the locked publisher requires the actual checked document before writing a new sourced issue", async t => {
  const root=await setup(t);
  const r=await prepareReviewSources(root,network(),false);
  const item=r.releases[0];
  const packet:ReviewPacket={
    schemaVersion:1,reviewedAt:cutoff,reviewer:"Private fixture check",sources:[item.source],earnings:[],
    developments:[{id:"labor-release",title:"A checked source",facts:"A short statement from the source.",
      sourceIds:[item.source.id],limitation:"No implied price movement.",
      impacts:[{instrument:"SPY",channel:"Cost trends",interpretation:"Example only for the private test."}]}],
  };
  const edition=attachReview({schemaVersion:1,origin:"prospective",engineVersion:"consensus-rules-1.1.0",
    id:cutoff.replaceAll(/[:.]/g,"-"),issuedAt:cutoff,cutoff,signals:[],catalysts:[],sourcesAttempted:1,collectionErrors:[]},packet);
  const path=join(root,item.original), earlier=await readFile(path);
  await writeFile(path, "{}");
  await seedReleaseBook(root);
  await assert.rejects(publishSnapshot(root,edition), /private release original/);
  await assert.rejects(readFile(join(root,"public/consensus",edition.id+".json")), {code:"ENOENT"});
  await writeFile(path,earlier);
  assert.equal((await publishSnapshot(root,edition)).changed,true);
  assert.equal((await verifyPublicationTree(root)).current.id,edition.id);
});
