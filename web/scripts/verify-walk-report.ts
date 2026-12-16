/** Exercise the final file offline and compare the DOM to the independently checked predictions. */
import assert from "node:assert/strict";
import {fileURLToPath, pathToFileURL} from "node:url";
import {chromium} from "playwright-core";
import {renderWalkReport} from "../lib/consensus/private-fifteen-walk.ts";
import {signalLift} from "../lib/consensus/fifteen-lift.ts";
import {allChannels} from "./fifteen-calendar.ts";
import {RANGE_FUNDS} from "../lib/consensus/regular-session-range.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
if(process.argv.length!==2)throw Error("This verifier takes no arguments");
const {data:{panel,summary},file}=await renderWalkReport(root,true);
const browser=await chromium.launch({channel:"chrome",headless:true,timeout:180_000});
const url=pathToFileURL(file).href;
const errors:string[]=[];
const percent=(p:number)=>(p*100).toFixed(1)+"%";
const widths=[320,390,768,1024,1366];
let visits=0,estimates=0,cells=0,requests=0;
try{
  const page=await browser.newPage({serviceWorkers:"block",viewport:{width:1366,height:900},timezoneId:"America/Los_Angeles"});
  page.setDefaultTimeout(60_000);
  page.on("pageerror",e=>errors.push(e.message));
  page.on("console",m=>{if(m.type()==="error")errors.push(m.text().slice(0,140));});
  page.on("request",r=>{if(r.url()!==url)requests++});
  await page.route("**/*",async r=>{if(r.request().url()===url)await r.continue();else await r.abort();});
  await page.goto(url);
  assert.deepEqual(errors,[]);
  assert.deepEqual(await page.locator("#funds button").allTextContents(),RANGE_FUNDS);
  assert.equal(await page.locator("#date option").count(),summary.dates);
  assert.equal(await page.locator("#heat button").count(),75);
  const diagnostics=signalLift(panel);
  for(const [k,fund] of panel.entries()){
    await page.locator("#funds button").nth(k).click();
    assert.ok((await page.locator("#common").innerText()).startsWith(diagnostics[k].shared+" of 150 "));
    const observed=await page.evaluate(()=>{
      const sel=document.querySelector<HTMLSelectElement>("#date")!;
      const get=(s:string)=>document.querySelector(s)!.textContent;
      return [...sel.options].map(option=>{
        sel.value=option.value;
        sel.dispatchEvent(new Event("change"));
        return {relative:get("#relative"),fund:get("#fundId"),heading:get("#outcome .eyebrow"),day:option.text,
          votes:Number.parseInt(get("#vote-count")!),actual:get("#actual"),hit:get("#majority"),
          selected:Number(document.querySelector("#windows [aria-pressed=true]")!.textContent),
          metrics:[...document.querySelectorAll("#comparison b")].map(x=>x.textContent),
          rows:[...document.querySelectorAll<HTMLElement>(".s-row")].map(row=>
            [row.dataset.key,row.querySelector(".value")!.textContent,row.querySelector(".call")!.textContent]),
        };
      });
    });
    assert.equal(observed.length,150);
    const calendar=new Intl.DateTimeFormat("en-US",{timeZone:"UTC",dateStyle:"medium"});
    for(const [j,date] of fund.days.entries()){
      const w=Math.floor(j/25),fold=fund.folds[w],pos=j%25;
      const probability=(name:string)=>fold.fits.find(f=>f.id===name)!.forecasts[pos];
      const actual=fund.ties.includes(date)?"At open":fund.up[j]?"Above open":"Below open";
      const votes=fold.votes[pos],day=calendar.format(new Date(date));
      const rows=allChannels.map(key=>{
        const x=probability("only-"+key);
        return [key,percent(x),x>.5?"Rise":"No rise"];
      });
      const higher=fold.fits.filter(f=>f.id.startsWith("only-")&&f.forecasts[pos]>fold.prevalence).length;
      const relative=`${fund.fund} rose on ${percent(fold.prevalence)} of the training dates. ${higher} of 15 estimates exceeded that rate on this date.`;
      assert.deepEqual(observed[j],{relative,fund:fund.fund,heading:fund.fund+" · "+day,day,votes,actual,
        hit:Number(votes>=8)===fund.up[j]?"Correct":"Miss",selected:w+1,
        metrics:[votes>=8?"Rise":"No rise",percent(fold.equal[pos]),percent(probability("joint"))],rows});
      visits++;estimates+=rows.length;
    }
    for(const [index,recipe] of summary.rows[k].measures.entries()){
      await page.locator("#recipe button").nth(index).click();
      assert.equal(await page.locator("#controls tbody tr").first().locator("td").first().innerText(),recipe.brier.toFixed(5));
      assert.equal(await page.locator("#controls tbody tr").count(),6);
      assert.equal(await page.locator("#calibration tbody tr").count(),5);
    }
  }
  assert.equal(await page.locator("#next").isDisabled(),true);
  await page.locator("#previous").click();
  assert.equal(await page.locator("#date").inputValue(),"148");
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.locator("#date").inputValue(),"149");
  for(let n=0;n<6;n++){
    await page.locator("#windows button").nth(n).click();
    assert.equal(await page.locator("#date").inputValue(),String(n*25));
  }
  await page.locator("#date").selectOption("0");
  assert.equal(await page.locator("#previous").isDisabled(),true);
  await page.locator("#sweep").press("End");
  assert.equal(await page.locator("#date").inputValue(),"149");
  await page.locator("[data-scope=all]").click();
  assert.equal(await page.locator("#metrics strong").first().textContent(),percent(summary.rows[5].majority.hits/750));
  assert.ok((await page.locator("#common").innerText()).startsWith(diagnostics[5].shared+" of 750 "));
  const mapped=await page.evaluate(()=>[...document.querySelectorAll<HTMLButtonElement>("#heat button")].map(button=>{
    button.click();
    const s=document.getElementById("family-info")!;
    return {fund:s.querySelector(".eyebrow")!.textContent!.split(" ")[0],
      votes:s.querySelector(".note b")!.textContent,pass:s.querySelector(".badge")!.textContent,
      values:[...s.querySelectorAll("td")].map(n=>n.textContent)};
  }));
  const signed=(n:number)=>Math.abs(n)<.000005?"0":(n<0?"−":"+")+Math.abs(n).toFixed(5);
  for(const [i,row] of mapped.entries()){
    const fund=summary.rows[i%5],family=fund.families[Math.floor(i/5)];
    const tests=[family.frequency,family.coin,family.omission];
    const passed=tests.filter(t=>t.gain>.01&&t.lower>0).length;
    assert.deepEqual(row,{fund:fund.fund,votes:family.hits+" of 150 correct",
      pass:family.pass?"Passed all three checks":`Passed ${passed} of 3 checks`,
      values:tests.flatMap(t=>[signed(t.gain),signed(t.lower)])});
    cells++;
  }
  await page.locator("#showFund").click();
  assert.equal(await page.locator("#fundId").textContent(),"TLT");
  await page.evaluate(()=>document.querySelectorAll("details").forEach(d=>d.open=true));
  for(const [idx,width] of widths.entries()){
    await page.emulateMedia({colorScheme:idx%2?"dark":"light"});
    await page.setViewportSize({width,height:860});
    for(const mode of ["gain","hits","omission"]){
      await page.locator(`button[data-measure="${mode}"]`).click();
      const overflow=await page.evaluate(()=>{
        const items=[...document.querySelectorAll<HTMLElement>("button,td,th,.metric,.s-row,.card,article,section,.row,.graph,.bar-block,nav,header,h1,h2,h3")];
        return {body:document.documentElement.scrollWidth-window.innerWidth,
          clipped:items.filter(x=>x.clientWidth>0&&x.scrollWidth>x.clientWidth+1)
            .map(x=>x.className||x.tagName).slice(0,6)};
      });
      assert.deepEqual(overflow,{body:0,clipped:[]},width+"px "+mode+" layout");
    }
  }
  assert.equal(requests,0);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({fundDates:visits,familyCalls:estimates,comparisons:cells,widths,networkRequests:requests}));
}finally{await browser.close();}
