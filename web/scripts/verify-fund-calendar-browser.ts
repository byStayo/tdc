/** Check all calendar positions, forecasts and omissions against the independent record. */
import assert from "node:assert/strict";
import {fileURLToPath,pathToFileURL} from "node:url";
import {chromium} from "playwright-core";
import {renderFundCalendar} from "../lib/consensus/private-fund-calendar.ts";
import {RANGE_FUNDS} from "../lib/consensus/regular-session-range.ts";
import {allChannels} from "./fifteen-calendar.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
if(process.argv.length!==2)throw Error("This verifier takes no arguments");
const {data,file}=await renderFundCalendar(root,true);
const browser=await chromium.launch({channel:"chrome",headless:true,timeout:180_000});
const url=pathToFileURL(file).href,errors:string[]=[];
const widths=[320,390,600,768,835,1024,1366];
let positions=0,forecasts=0,calls=0,requests=0,models=0;
try{
  const page=await browser.newPage({serviceWorkers:"block",offline:true,
    viewport:{width:1366,height:900},timezoneId:"Pacific/Honolulu"});
  page.setDefaultTimeout(60_000);
  page.on("pageerror",e=>errors.push(e.message));
  page.on("console",m=>{if(m.type()==="error")errors.push(m.text().slice(0,140));});
  page.on("request",r=>{if(r.url()!==url)requests++;});
  await page.route("**/*",async r=>{if(r.request().url()===url)await r.continue();else await r.abort();});
  await page.goto(url);
  assert.deepEqual(errors,[]);
  assert.deepEqual(data.channels,allChannels);
  assert.deepEqual(data.funds.map(x=>x.fund),RANGE_FUNDS);
  assert.deepEqual(await page.locator("#funds button b").allTextContents(),RANGE_FUNDS);
  assert.equal(await page.locator("#strip div").count(),398);
  assert.equal(await page.locator("#tested").textContent(),"1,046");
  assert.equal(await page.locator("#extras").textContent(),"+296");
  const pct=(x:number)=>(x*100).toFixed(1)+"%";
  const date=(s:string)=>new Date(s+"T12:00:00.000Z").toLocaleDateString("en-US",{timeZone:"UTC",
    year:"numeric",month:"short",day:"numeric"});
  for(const [i,f] of data.funds.entries()){
    const result=data.results[i];
    await page.locator("#funds button").nth(i).click();
    assert.equal(await page.locator("#fund-result").textContent(),f.fund+" replay");
    for(const subset of ["added","common","all"] as const){
      await page.locator("[data-segment="+subset+"]").click();
      const r=result[subset];
      assert.equal(await page.locator("#day option").count(),r.days);
      const rows=await page.locator("#compare tbody tr").evaluateAll(rows=>rows.map(row=>
        Array.from(row.querySelectorAll("td"),cell=>cell.textContent).slice(1)));
      const expected=[r.extended.joint,r.fixed.joint,r.extended.equal,r.fixed.equal];
      assert.deepEqual(rows,expected.map(m=>[m.hits+"/"+r.days,pct(m.hits/r.days),m.brier.toFixed(4)]));
      assert.equal(await page.locator(".results>div:nth-child(2) b").textContent(),r.up+" / "+r.days);
      assert((await page.locator("#test-note").textContent())?.includes(r.majority+" of "+r.days));
      models+=expected.length;
    }
    await page.selectOption("#groups","any");
    await page.selectOption("#day",{index:0});
    assert(await page.locator("#prev").isDisabled());
    await page.locator("#next").click();
    assert.equal(await page.locator("#track").inputValue(),"1");
    await page.locator("#prev").click();
    await page.focus("#track");
    await page.keyboard.press("End");
    assert(await page.locator("#next").isDisabled());
    assert.equal(await page.locator("#chosen").textContent(),f.fund+" · "+date(data.flags.at(-1)!.day));
    for(const key of ["missing","training","added","common","tests","any"]){
      await page.selectOption("#groups",key);
      const visible=new Set(f.tests.filter(t=>key==="tests"||key==="added"&&t.extra||key==="common"&&!t.extra).map(t=>t.day));
      const ids=data.flags.flatMap((d,j)=>{
        const missed=d.social||d.missing.includes(f.fund);
        return key==="any"||visible.has(d.day)||key==="missing"&&missed||
          key==="training"&&!missed&&!f.tests.some(t=>t.day===d.day)?[String(j)]:[];
      });
      assert.deepEqual(await page.locator("#day option").evaluateAll(rows=>rows.map(r=>r.getAttribute("value"))),ids);
    }

    const checked=await page.evaluate(({flags,tests,fund,families,n})=>{
      const byId=(key:string)=>document.getElementById(key)!;
      const content=(key:string)=>byId(key).textContent??"";
      const control=byId("track") as HTMLInputElement;
      const p=(v:number)=>Math.abs(v-.5)>0&&Math.abs(v-.5)<.0005?
        (v>.5?">50%":"<50%"):(v*100).toFixed(1)+"%";
      const displayed=(v:number)=>(v>0?"+":"")+v.toFixed(4).replace(/^-0\.0000$/,"0.0000");
      let hits=0,count=0,estimates=0;
      for(const [d,flag] of flags.entries()){
        control.value=String(d);
        control.dispatchEvent(new Event("input",{bubbles:true}));
        const day=new Date(flag.day+"T12:00:00Z").toLocaleDateString("en-US",
          {year:"numeric",month:"short",day:"numeric",timeZone:"UTC"});
        const test=tests.find(r=>r.day===flag.day);
        const check=(ok:unknown,what:string)=>{if(!ok)throw Error(fund+" "+flag.day+" "+what);};
        check(content("chosen")===fund+" · "+day,"date label");
        check((byId("day") as HTMLSelectElement).value===String(d),"option");
        const missing=flag.social||flag.missing.includes(fund);
        const type=missing?"missing":!test?"training":test.extra?"added":"common";
        check(byId("strip").children[d].classList.contains(type),"timeline");
        const txt=content("outcome");
        const rows=byId("signals").querySelectorAll("tr");
        check(rows.length===15,"15 families");
        if(!test){
          check(txt.includes(missing?"No forecast":"Training observation"),"omission");
          check(txt.includes("ten-author")===flag.social,"social rule");
          check(txt.includes("premarket")===flag.missing.includes(fund),"premarket rule");
          rows.forEach(tr=>check(tr.cells[1].textContent==="—"&&tr.cells[2].textContent==="—","invented estimate"));
          continue;
        }
        count++;
        const actual=Array.from(byId("outcome").querySelectorAll("b"),b=>b.textContent);
        check(actual.length===4&&actual[0]===(test.tie?"Flat":test.up?"Rose":"Fell")&&
          actual[1]===p(test.joint)&&actual[2]===p(test.fixed)&&actual[3]===test.votes+" / 15","outcome");
        if(test.extra)check(content("timing").includes(flag.missing.join(", ")),"other fund exclusion");
        hits+=Number((test.joint>.5)===Boolean(test.up));
        rows.forEach((row,j)=>{
          const input=families[j],v=test.calls[j];
          const t=Array.from(row.cells,c=>c.textContent?.trim());
          check(t[1]===p(v)&&t[2]===((v>.5)===Boolean(test.up)?"Hit":"Miss"),"single forecast "+j);
          check(t[3]===input.hits+"/"+n&&t[4]===String(input.changes)&&t[5]===displayed(input.removal.gain)&&
            t[6]===displayed(input.removal.lower),"family summary "+j);
          estimates++;
        });
      }
      return {count,hits,estimates};
    },{flags:data.flags,tests:f.tests,fund:f.fund,families:result.families,n:result.all.days});
    assert.equal(checked.hits,result.all.extended.joint.hits);
    assert.equal(checked.count,result.all.days);
    assert.equal(checked.estimates,result.all.days*15);
    forecasts+=checked.count;
    calls+=checked.estimates;
    positions+=data.flags.length;
  }
  // Switching to a fund that lacks the input must preserve the selected day.
  const addedRow=data.funds[0].tests.find(t=>t.extra)!;
  const position=data.flags.findIndex(x=>x.day===addedRow.day);
  const unavailable=data.flags[position].missing[0];
  await page.locator("#funds button").first().click();
  await page.selectOption("#groups","added");
  await page.selectOption("#day",String(position));
  const w=data.funds[0].windows[addedRow.fold];
  assert((await page.locator("#relative").textContent())?.includes(addedRow.calls.filter(v=>v>w.prevalence).length+
    " of 15 estimates exceeded the training rise rate of "+pct(w.prevalence)));
  await page.locator("#day-funds button").nth(RANGE_FUNDS.indexOf(unavailable)).click();
  assert.equal(await page.locator("#chosen").textContent(),unavailable+" · "+date(addedRow.day));
  assert(await page.locator("#relative").isHidden());
  assert((await page.locator("#outcome").textContent())?.includes("No forecast"));
  await page.locator("#day-funds button").first().click();
  assert.equal(await page.locator("#chosen").textContent(),"SPY · "+date(addedRow.day));
  await page.goto(url+"#"+unavailable+"/"+addedRow.day);
  await page.waitForFunction(label=>document.getElementById("chosen")?.textContent===label,unavailable+" · "+date(addedRow.day));
  await page.evaluate(()=>document.querySelectorAll("details").forEach(el=>el.open=true));
  for(const width of widths){
    await page.setViewportSize({width,height:880});
    await page.emulateMedia({colorScheme:width%3===0?"dark":"light"});
    for(const [index,f] of data.funds.entries()){
      await page.locator("#funds button").nth(index).click();
      for(const group of ["added","missing","training"]){
        await page.selectOption("#groups",group);
        const overflow=await page.evaluate(()=>{
          const clipped=[...document.querySelectorAll("section,td,th,button,.panel,h2,b,.estimate,.results")].filter(el=>
            el.clientWidth&&el.scrollWidth>el.clientWidth+1).map(el=>el.tagName+"."+el.className);
          if(document.documentElement.scrollWidth>innerWidth)clipped.push("viewport");
          return [...new Set(clipped)];
        });
        assert.deepEqual(overflow,[],width+" "+f.fund+" "+group+" overflow "+overflow.join(", "));
      }
    }
  }
  assert.deepEqual({positions,forecasts,calls,models,requests,errors},
    {positions:1990,forecasts:1046,calls:15690,models:60,requests:0,errors:[]});
  console.log(JSON.stringify({positions,forecasts,calls,models,requests,errors,widths}));
}finally{await browser.close();}
