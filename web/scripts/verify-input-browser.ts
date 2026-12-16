/** Offline proof of the owner's actual delivery matrix and score. No screenshots, profiles, or network. */
import { weeklyAdjustments } from "../lib/consensus/private-weekly-adjustments.ts";
import { reviewPrivatePriceQueue } from "../lib/consensus/private-price-queue.ts";
import type { PriceWindowReview } from "../lib/consensus/private-price-windows.ts";
import {fundCalendarStatus} from "../lib/consensus/private-fund-calendar.ts";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { lockedBytes } from "../lib/consensus/confluence-inputs.ts";
import { openingPriceReview } from "../lib/consensus/trial-price-impact.ts";
import type { TrackedRules } from "../lib/consensus/opening-history.ts";
import { readSampleCheck } from "../lib/consensus/marketparquet-session-status.ts";
import { verifyPublicationTree } from "../lib/consensus/history.ts";
import { inputReceipts } from "../lib/consensus/input-receipts.ts";
import { checkInputDelivery, publishedInputs } from "../lib/consensus/input-delivery.ts";
import type {scoreFed} from "../lib/consensus/fed-expectations-study.ts";
import { savedClosingCardAt } from "../lib/consensus/close-scorecard-report.ts";
import { privateRateReview,privateFedReview } from "../lib/consensus/private-treasury-risk.ts";
import { privateReturnReview } from "../lib/consensus/private-return-review.ts";
import { readSharedProgress } from "../lib/consensus/private-x-shared.ts";
import { readVolatilityPairs } from "../lib/consensus/volatility-pair-source.ts";
import { archivedOptionUpdates, type OptionRevisionCheck } from "../lib/consensus/option-revisions.ts";
import { FAMILIES } from "../lib/consensus/registry.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";
import { fixedSampleStatus, type SavedFixedSample } from "../lib/consensus/stocktwits-reader.ts";
import { INSTRUMENTS } from "../lib/consensus/types.ts";

const requireAll = process.argv[2] === "--require-inputs";
assert.equal(process.argv.length, requireAll ? 3 : 2);
const root = fileURLToPath(new URL("../",import.meta.url));
const now = () => new Date().toISOString();
const {current} = await verifyPublicationTree(root);
const dir = join(root,".consensus/private-research");
const file = join(dir,"study-progress.html");
const html = await lockedBytes(file);
const readiness = await readResearchReceipt<{asOf:string; rules:TrackedRules; optionRevisions?:OptionRevisionCheck;
  indexPairs?:Awaited<ReturnType<typeof readVolatilityPairs>>|"review";
  priceQueue?: { registeredAt: string | null; windows?: PriceWindowReview } | "review" }>(join(dir,"study-readiness.json"));
assert(readiness && readiness.rules?.edition === current.id && readiness.asOf >= current.issuedAt &&
  readiness.asOf <= now(), "Refresh the board for the issued edition");
const sample = await readResearchReceipt<SavedFixedSample>(join(root,".editorial/stocktwits-sample.json"));
const matrix = publishedInputs(current);
const book=inputReceipts(current,readiness.rules);
const expected = checkInputDelivery(matrix, fixedSampleStatus(sample,now()), now());
const shared = await readSharedProgress(root);
const indexPairs = await readVolatilityPairs(root,readiness.asOf);
assert.deepEqual(readiness.indexPairs??null,indexPairs,"Check the independent volatility history");
const optionRevisions = await archivedOptionUpdates(root,current);
assert.deepEqual(readiness.optionRevisions??null,optionRevisions,"Check the original option comparisons");
const monthly = await privateReturnReview(root,readiness.asOf);
assert(monthly !== "review", "Check the original ETF return inputs");
assert(shared !== "review", "The independent comparison failed integrity checks");
const documentText = html.toString("utf8");
assert(documentText.includes("Edition "+current.id+" ·") && documentText.includes("default-src 'none'") &&
  !/<(?:script|iframe|object|embed)\b|taggedSample|taggedFunds/i.test(documentText), "Check private board scope");

const openings=readiness.rules.recentOpenings;
assert(openings&&openings!=="review","Recheck the recent opening records");
for(const row of openings){
  if(row.proof==="review"||row.phase!=="closed"||!row.edition||!row.observedAt)continue;
  const bytes=await readFile(join(root,"public/consensus",row.edition+".json"));
  const saved=await readSampleCheck(root,row.session,row.edition,bytes,readiness.rules.asOf);
  assert.notEqual(saved,"review","Check the private sample originals");
  assert.deepEqual(row.sampleCheck,saved,"Refresh the board after a private sample replay");
}

const browser = await chromium.launch({channel:"chrome",headless:true,timeout:180_000});
const linkedCard=await savedClosingCardAt(root,new Date().toISOString());
const expectation=await privateFedReview(root);
assert(expectation!=="review","Check the original Fed study");
const risk=await privateRateReview(root,current);
assert(risk.study!=="review","Check the original Treasury study");
const dates=await fundCalendarStatus(root);
assert(dates!=="review"&&dates?.prices!=="review"&&dates?.prices?.reliability!=="review","Recheck private historical sources and forecasts");
const priceData=dates?.prices;
const weeklyCash=await weeklyAdjustments(root);
const priceQueue=readiness.priceQueue;
assert(priceQueue!=="review","Check the original price queue");
assert(priceQueue,"Rebuild the price queue");
const inventory=await reviewPrivatePriceQueue(root,readiness.asOf,priceQueue.registeredAt,current.id);
const pricePlan=inventory.windows;
const {impact}=await openingPriceReview(root,readiness.rules,inventory);
assert(impact!=="review","Check the opening evidence for unresolved trial sessions");
assert.deepEqual(readiness.rules.priceImpact,impact,"Rebuild the trial price comparisons");
assert.deepEqual(priceQueue?.windows??null,pricePlan,"Rebuild the price plan from the current evaluation");
const widths = [375,1280];
let connections = 0;
try {
  const page = await browser.newPage({javaScriptEnabled:false,serviceWorkers:"block", viewport:{width:375,height:880}});
  page.setDefaultTimeout(60_000);
  await page.route("**/*",async route=>{connections++;await route.abort();});
  await page.setContent(documentText);
  const linked = await page.evaluate(() => {
    const ids = new Set(Array.from(document.querySelectorAll("[id]"),e=>e.id));
    const links = Array.from(document.querySelectorAll('a[href^="#"]'),e=>e.getAttribute("href")!.slice(1));
    const labels = Array.from(document.querySelectorAll("[aria-labelledby]"),
      e=>e.getAttribute("aria-labelledby")!.trim().split(/\s+/)).flat();
    return ids.size === document.querySelectorAll("[id]").length && [...links,...labels].every(id=>ids.has(id));
  });
  assert(linked,"Duplicate dashboard IDs or missing section or label targets");
  for (const width of widths) {
    await page.setViewportSize({width,height:880});
    assert.equal(await page.locator('a[href="closing-cards-v1/index.html"]').count(),Number(!!linkedCard));
    assert.equal(await page.locator("#trial-prices").count(),1);
    const ranks=page.locator(".trial-ranks details");
    assert.equal(await ranks.count(),impact.records.length);
    const prices=await ranks.evaluateAll(nodes=>nodes.map(node=>({
      fund:node.querySelector("summary span")?.textContent,session:node.querySelector("time")?.dateTime,
      count:parseInt(node.querySelector("b")?.textContent??"")
    })));
    assert.deepEqual(prices,impact.records.map(r=>({fund:r.fund,session:r.session,count:r.market.length+r.direct.length})));
    if(impact.records.length){
      await page.locator('a[href="#trial-prices"]').press("Enter");
      await ranks.first().locator("summary").press("Enter");
      assert(await ranks.first().locator("p").first().isVisible());
      assert.equal(await page.locator(".trial-prices :is(details,p,summary,b,small)").evaluateAll(nodes=>nodes.filter(
        node=>node.clientWidth && node.scrollWidth>node.clientWidth+1).length),0,"Clipped trial price details");
      await ranks.first().locator("summary").press("Enter");
    }
    const pricePanel=page.locator("#price-plan");
    assert.equal(await pricePanel.count(), Number(!!pricePlan?.windows.length));
    if (pricePlan?.windows.length) {
      const batches=pricePanel.locator(".price-batch");
      const rows=pricePlan.dependent ? [...pricePlan.best,...(pricePlan.regular??[])] : [];
      assert.equal(await batches.count(), rows.length);
      for(const [i,row] of rows.entries()){
        const batch=batches.nth(i);
        assert((await batch.locator("summary b").innerText()).startsWith(String(row.forecasts)+" "));
        await batch.locator("summary").press("Enter");
        assert.equal(await batch.locator("li:visible").count(),row.keys.length);
      }
      await pricePanel.locator("#price-periods summary").press("Enter");
      assert.equal(await pricePanel.locator(".dates li:visible").count(),pricePlan.windows.length);
      assert.equal(await pricePanel.locator("details,summary,p,li,section,div,h3").evaluateAll(nodes=>nodes.filter(n=>
        n.clientWidth&&n.scrollWidth>n.clientWidth+1).length),0,"Clipped price plan");
      await pricePanel.locator("#price-periods summary").press("Enter");
      for(const item of await batches.locator("summary").all()) await item.press("Enter");
    }
    const weeklySection=page.locator("#weekly-comparison");
    assert.equal(await weeklySection.count(), Array.isArray(weeklyCash) ? 1 : 0);
    if (Array.isArray(weeklyCash)) {
      await page.locator('a[href="#weekly-adjustments"]').click();
      await weeklySection.locator("table").waitFor({state:"visible",timeout:2_000});
      const grid=await weeklySection.locator("tbody tr:visible").evaluateAll(rows => rows.map(r=>
        Array.from(r.querySelectorAll("th,td"),c=>c.textContent?.trim())));
      assert.deepEqual(grid,weeklyCash.map(r=>[r.fund,
        (r.currentStepMatches+r.earlierStepMatches)+" / "+(r.current+r.earlier),
        (r.contractOpens+r.contractCloses)+" / "+r.fields]));
      assert(await weeklySection.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "Clipped dividend comparison");
      await weeklySection.locator("summary").press("Enter");
    }
    const shortDay=page.locator("#short-close-check");
    if (await shortDay.count()) {
      await shortDay.locator("summary").press("Enter");
      assert.deepEqual(await shortDay.locator("tbody th:visible").allTextContents(), ["SPY","QQQ","IWM","DIA","TLT"]);
      assert.equal(await shortDay.locator("tbody td:visible").count(), 10);
      assert(await shortDay.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "Clipped November 27 comparison");
      await shortDay.locator("summary").press("Enter");
    }
    const priceViews=page.locator(".two-feeds .provider-fund");
    assert.equal(await priceViews.count(),priceData?5:0);
    if(priceData){
      for(const [i,row] of priceData.results.entries()){
        const section=priceViews.nth(i),control=section.locator("summary");
        assert((await control.innerText()).startsWith(row.fund+" · "));
        await control.click();
        const table=section.locator("table");
        assert(await table.isVisible());
        const adjusted=section.locator(".confidence-check");
        assert.equal(await adjusted.count(),Number(!!priceData.reliability));
        if(Array.isArray(priceData.reliability)){
          const cells=await adjusted.locator("p").allTextContents();
          for(const [j,{raw,adjusted:a}] of priceData.reliability[i].summary.methods.entries()){
            assert(cells[j+1].includes(raw.brier.toFixed(5)+" to "+a.brier.toFixed(5)));
            assert(cells[j+1].includes(a.hits+" of "+a.calls+" calls")&&cells[j+1].includes("Abstentions · "+a.abstentions));
          }
        }
        const sums=await table.locator("tbody tr").evaluateAll(rows=>rows.map(r=>
          [...r.querySelectorAll("td")].map(c=>Number(c.textContent))));
        assert.deepEqual(sums,row.fits.filter(r=>r.id!=="coin").map(r=>
          [r.original.hits,r.refit.hits,r.changedCalls]));
        assert(await section.evaluate(el=>el.scrollWidth<=el.clientWidth+1),"Price table overflow");
        await control.click();
      }
    }
    const fed=page.locator("#fed-expectations");
    assert.equal(await fed.count(),Number(!!expectation));
    if(expectation){
      const rows: ReturnType<typeof scoreFed>[] = expectation.results;
      const both = rows.at(-1)!;
      assert.deepEqual(await fed.locator(".rate-pair b").allTextContents(),
        [both.comparisons[0].correct,both.correct].map(n=>n.toLocaleString("en-US")));
      const signed=(v:number)=>(v<0?"−":v>0?"+":"")+Math.abs(v).toFixed(5);
      await fed.locator("summary").click();
      const show=(i:number)=>fed.locator("table").nth(i).locator("tbody tr").evaluateAll(list=>
        list.map(tr=>Array.from(tr.children,c=>c.textContent)));
      const group=(s:string)=>s==="all"?"All":s;
      assert.deepEqual(await show(0),rows.map(r=>[group(r.scope),"",signed(r.comparisons[0].gain),r.passed?"Yes":"No"]));
      assert.deepEqual(await show(1),rows.map(r=>[group(r.scope),r.brier.toFixed(5),...r.comparisons.map(x=>signed(x.lower))]));
      assert.equal(await fed.locator("table,th,td,h3,p,div").evaluateAll(items=>items.filter(n=>
        n.clientWidth&&n.scrollWidth>n.clientWidth+1).length),0,"Fed comparison clipped");
      await fed.locator("summary").click();
    }
    const section=page.locator("#treasury-risk");
    assert.equal(await section.count(),Number(!!risk.study||!!risk.current));
    if(risk.current) {
      const values=await section.locator(".rate-pair b").allTextContents();
      assert.deepEqual(values,[risk.current.recentBp,risk.current.priorBp].map(x=>x.toFixed(2)+" bp"));
      assert.equal(await section.locator("a").getAttribute("href"),risk.current.source);
    }
    if(risk.study){
      const trigger=section.locator("summary");
      await trigger.click();
      assert.equal(await section.locator("table").count(),4);
      for(const [i,event] of risk.study.evaluation.entries()){
        const rows=section.locator("table").nth(i).locator("tbody tr");
        const values=await rows.evaluateAll(rows=>rows.map(row=>Array.from(row.querySelectorAll("td"),c=>c.textContent)));
        assert.deepEqual(values,event.results.map(r=>{
          const v=r.comparisons[0].gain;
          return ["",(v<0?"−":v>0?"+":"")+Math.abs(v).toFixed(5),r.passed?"Yes":"No"];
        }));
        assert.equal(await section.locator("details table").nth(i).locator("tr").last().isVisible(),true);
      }
      assert.equal(await section.locator("table,th,td,h3,p,div").evaluateAll(items=>items.filter(n=>
        n.clientWidth && n.scrollWidth>n.clientWidth+1).length),0,"Treasury risk comparison clipped");
      await trigger.click();
    }
    for(const row of openings){
      if(row.proof==="review"||!row.sampleCheck||row.sampleCheck==="review")continue;
      const sample=row.sampleCheck;
      const line=page.locator(`tr[data-opening="${row.session}"]`);
      assert((await line.locator("th").innerText()).includes(`MarketParquet · ${sample.matched.length} of 5`));
      const columns=await line.locator("td").allTextContents();
      assert.equal(columns.length,5);
      row.funds.forEach(({fund,settled},index)=>{
        const value=columns[index];
        assert(value.includes(settled?"Price verified":"Price pending"));
        assert(value.includes(sample.matched.includes(fund)?"Sample matched":"Sample differed"));
        assert.equal(value.includes("Ex-date verified"),sample.adjusted.includes(fund));
        assert.equal(value.includes("Ex-date pending"),sample.exDates.includes(fund)&&!sample.adjusted.includes(fund));
      });
      assert.equal(await line.locator("th,td,span").evaluateAll(nodes=>
        nodes.filter(n=>n.clientWidth&&n.scrollWidth>n.clientWidth+1).length),0,"Clipped sample check");
    }
    const gaps:TrackedRules["breakdown"]=readiness.rules.breakdown;
    assert.equal(gaps.excluded+readiness.rules.enrolled,readiness.rules.comparisons);
    const opening=page.locator("#opening-sources");
    assert.equal(await opening.count(),readiness.rules.delivery && gaps.excluded?1:0);
    if(await opening.count()){
      await opening.locator("summary").click();
      const counts=await opening.locator("li").evaluateAll(rows=>rows.map(r=>Number(r.getAttribute("data-comparisons"))));
      assert.deepEqual(counts,gaps.lines.map(g=>g.count));
      assert.equal(counts.reduce((s,n)=>s+n,0),gaps.excluded);
      assert.equal(await opening.locator("li,li div,summary").evaluateAll(nodes=>
        nodes.filter(n=>n.clientWidth && n.scrollWidth>n.clientWidth+1).length),0,"Clipped opening checks");
      await opening.locator("summary").click();
    }
    const curve = page.locator("#index-pairs");
    assert.equal(await curve.count(),indexPairs?1:0);
    if(indexPairs){
      assert((await curve.innerText()).includes(indexPairs.joint+" of 61 sessions"));
      assert.equal(await curve.locator(".vp-band i").count(),183);
      assert.equal(await curve.locator(".vp-band .vp-match").count(),indexPairs.matched);
      for(const [i,row] of indexPairs.rows.entries()){
        const line=curve.locator("details").nth(i);
        await line.locator("summary").click();
        assert((await line.innerText()).includes(row.index));
        const bars=curve.locator(".vp-band").nth(i);
        assert.deepEqual(await bars.locator("i").evaluateAll(items=>items.map(n=>n.className)),row.states.map(s=>"vp-"+s));
        assert(await line.locator("ul").isVisible());
        await line.locator("summary").click();
      }
      assert(!/\.zip|sha256|x-preview|\.csv|\.\d{2}/.test(await curve.innerText()),"Private index details on the board");
    }
    const history = page.locator("#option-revisions");
    assert.equal(await history.count(),optionRevisions?1:0);
    if (optionRevisions) {
      const t=await history.innerText();
      assert(t.includes(optionRevisions.reportDate) && t.includes(optionRevisions.checked/5+" of 64"));
      assert.equal(await history.locator("li").count(),optionRevisions.changes.length);
      assert.deepEqual(await history.locator("li b").allTextContents(),optionRevisions.changes.map(row=>row.fund+" · "+row.date));
      assert(!/putVol|callVol|putOi|callOi|atmIv|sha256|capturedAt/.test(t));
    }
    const entries = page.locator("#input-delivery .input-fund");
    assert.equal(await entries.count(),5);
    const totals = await page.locator("#input-delivery .input-totals b").allTextContents();
    assert.deepEqual(totals,[expected.available+" / 75",expected.completeFamilies+" / 15 families",expected.votes+" / 75"]);
    for (const [i,row] of expected.rows.entries()) {
      const detail = entries.nth(i);
      const header = detail.locator(":scope > summary");
      assert.equal(await header.locator("b").textContent(),row.fund);
      assert.equal(await header.locator("span").last().textContent(),row.received+"/15");
      assert.deepEqual(await header.locator("i").evaluateAll(nodes=>nodes.map(n=>n.className)),
        row.cells.map(c=>"id-"+c.delivery));
      await header.click();
      await detail.locator("li").first().waitFor({state:"visible"});
      assert.deepEqual(await detail.locator("li b").allTextContents(),row.cells.map(c=>c.label));
      const proof=detail.locator(".input-proof");
      assert.equal(await proof.count(),row.cells.length);
      const receipts=book.rows.find(b=>b.fund===row.fund)!;
      for(const cell of row.cells) {
        const trace=detail.locator("#proof-"+row.fund+"-"+cell.id);
        const check=receipts.cells.find(c=>c.id===cell.id);
        const direction=await trace.locator(".proof-direction").textContent();
        assert.equal(direction,cell.id==="social"?"Private":check?.direction??"Pending");
        assert.deepEqual(await trace.locator(".source-entry strong").allTextContents(),check?.sources.map(s=>s.name)??[]);
        assert.deepEqual(await trace.locator(".source-entry time").evaluateAll(rows=>rows.map(e=>e.getAttribute("datetime"))),
          check?.sources.flatMap(s=>[s.observed,...(s.released?[s.released]:[]),s.retrieved])??[]);
        assert.equal(await trace.locator(".trial-step").count(),check?.trials.length??0);
        assert.deepEqual(await trace.locator(".trial-step time").evaluateAll(rows=>rows.map(e=>e.getAttribute("datetime"))),
          check?.trials.flatMap(r=>r.observed?[r.observed]:[])??[]);
      }
      const test=detail.locator("#proof-"+row.fund+"-capital");
      await test.locator("summary").click();
      assert(await test.locator(".proof-body").isVisible());
      await test.locator("summary").click();
      await proof.evaluateAll(es=>es.forEach(e=>(e as HTMLDetailsElement).open=true));
      const spill=await detail.locator("summary,.proof-body,.source-entry,.trial-step,time").evaluateAll(es=>
        es.filter(e=>e.clientWidth && e.scrollWidth>e.clientWidth+1).length);
      assert.equal(spill,0,"Receipt text clipped");
      await proof.evaluateAll(es=>es.forEach(e=>(e as HTMLDetailsElement).open=false));
      await header.click();
    }

    for (const symbol of INSTRUMENTS) {
      await page.locator("#vp-"+symbol+"-label").click();
      const panel = page.locator("#vp-"+symbol+"-page");
      assert(await panel.isVisible());
      assert.equal(await page.locator(".vp-page:visible").count(),1);
      const votes = matrix.rows.filter(r=>r.cells.find(c=>c.instrument===symbol)?.stage === "vote");
      assert.deepEqual(await panel.locator("li[data-vote-family]").evaluateAll(rows=>rows.map(r=>r.getAttribute("data-vote-family"))),
        FAMILIES.map(f=>f.id));
      assert.deepEqual(await panel.locator("li.vp-voting").evaluateAll(rows=>rows.map(r=>r.getAttribute("data-vote-family"))),
        votes.map(r=>r.family));
      assert.equal(await panel.locator("li.vp-separate[data-vote-family='social']").count(),1);
      assert.equal(await panel.locator(".vp-title b").textContent(),votes.length+" of 15 voting");
      const checks: TrackedRules["groups"][number]["checks"] = readiness.rules.groups.filter(g=>g.scope===symbol).flatMap(g=>g.checks);
      const meters = await panel.locator(".vp-steps meter").evaluateAll(nodes=>nodes.map(n=>[n.getAttribute("max"),n.getAttribute("value")]));
      const entered = checks.filter(c=>["witnessed","settling","admitted"].includes(c.gate)).length;
      const eligible = entered + checks.filter(c=>["registered","needs_witness"].includes(c.gate)).length;
      const values: number[] = [checks.filter(c=>c.registeredAt).length, checks.filter(c=>c.native === true).length,
        eligible, entered, checks.filter(c=>c.gate === "admitted").length];
      assert.deepEqual(meters,values.map(n=>[String(checks.length),String(n)]));
    }
    if(monthly) {
      const section=page.locator("#month-review");
      assert((await section.innerText()).includes(monthly.through));
      assert(!documentText.includes(monthly.reference),"Source receipt exposed");
      const values=await section.locator(":scope > table tbody tr").evaluateAll(rows=>rows.map(r=>
        Array.from(r.querySelectorAll("th,td"),c=>c.textContent?.trim())));
      assert.deepEqual(values,monthly.checks.map(r=>r.missing?[r.fund,"Waiting for "+r.missing]:
        [r.fund,String(r.exDates.length),r.withoutCashBp[0].toFixed(2),r.errorBp[0].toFixed(2)]));
      const reset=section.locator("#daily-resets");
      await reset.locator("summary").click();
      const resets=await reset.locator("table tbody tr").evaluateAll(rows=>rows.map(r=>
        Array.from(r.querySelectorAll("th,td"),c=>c.textContent?.trim())));
      assert.deepEqual(resets,monthly.checks.map(r=>r.missing?[r.fund,"Waiting for "+r.missing]:
        [r.fund,...r.errorBp.map(n=>n.toFixed(2))]));
      assert.equal(await reset.locator("table").evaluate(t=>t.scrollWidth>t.clientWidth+1),false);
      await reset.locator("summary").click();
      assert(monthly.native!=="review","Check original native price inputs");
      const native=section.locator("#native-month");
      if(monthly.native?.checks.length){
        await native.locator("summary").click();
        const rows=await native.locator("tbody tr").evaluateAll(rows=>rows.map(r=>
          Array.from(r.querySelectorAll("th,td"),c=>c.textContent?.trim())));
        assert.deepEqual(rows,monthly.native.checks.map(r=>"conflicts" in r?
          [r.fund,"Raw and split files disagree on "+r.conflicts.map(g=>g.day+" "+g.field).join(", ")]:
          [r.fund,String(r.exDates.length),r.withoutCashBp[0].toFixed(2),r.errorBp[0].toFixed(2)]));
        assert.equal(await native.locator("table").evaluate(t=>t.scrollWidth>t.clientWidth+1),false);
        await native.locator("summary").click();
      } else assert.equal(await native.count(),0);
    }
    if (shared) {
      const section = page.locator("section[aria-labelledby=x-shared]");
      const values = await section.locator("tbody tr").evaluateAll(rows=>rows.map(r=>
        Array.from(r.querySelectorAll("th,td"),cell=>cell.textContent?.trim())));
      assert.deepEqual(values,shared.results.map(r=>{
        const delta = r.comparisons[0].brier-r.brier;
        return [r.fund,String(r.comparisons[0].hits),String(r.hits),(delta>0?"+":"")+delta.toFixed(5),r.pass?"Yes":"No"];
      }));
      await section.locator("summary").click();
      assert(await section.locator("details p").first().isVisible());
      await section.locator("summary").click();
    }
    const spill = await page.evaluate(()=>Array.from(document.querySelectorAll(
      "#input-delivery,#vote-progress,.vp-page,.x-split,#month-review,#option-revisions,#index-pairs,#index-pairs .vp-band")).filter(n=>n.clientWidth && n.scrollWidth>n.clientWidth+1).length);
    assert.equal(spill,0,"Horizontal clipping on the owner board");
  }
  assert.equal(connections,0);
  assert(html.equals(await lockedBytes(file)), "The board changed during verification");
  if (expected.expiresAt && expected.expiresAt <= now()) throw Error("Comparison expired during review");
  console.log(JSON.stringify({edition:current.id,checkedAt:now(),widths,inputs:expected.available,
    completeFamilies:expected.completeFamilies,etfVotes:expected.votes,verifiedSourceTables:priceData?.results.length??0,
    checks:readiness.rules.comparisons,excluded:readiness.rules.breakdown.excluded,
    missingReadings:readiness.rules.breakdown.readings,allBeforeOpen:expected.allBeforeOpen,sharedTest:!!shared,sourceEntries:book.rows.flatMap(r=>r.cells.flatMap(c=>c.sources)).length,optionComparisons:optionRevisions?.checked??null,monthlyChecks:monthly?.reviewed??null,weeklyAdjustments:Array.isArray(weeklyCash)?weeklyCash.length:0,connections}));
  if (requireAll && !expected.allBeforeOpen) process.exitCode=2;
} finally {
  await browser.close();
}
