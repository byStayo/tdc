import assert from "node:assert/strict";
import {fileURLToPath,pathToFileURL} from "node:url";
import {chromium} from "playwright-core";
import {closeScorecard} from "../lib/consensus/close-scorecard-report.ts";

if(process.argv.length!==2)throw Error("Use without arguments");
const root=fileURLToPath(new URL("../",import.meta.url));
const {file,data}=await closeScorecard(root,true);
const url=pathToFileURL(file).href;
const browser=await chromium.launch({channel:"chrome",headless:true,timeout:120_000});
const widths=[320,390,768,1280];
const errors:string[]=[];
let external=0,cells=0,funds=0;
try {
  const page=await browser.newPage({serviceWorkers:"block",timezoneId:"America/Los_Angeles",viewport:{width:1280,height:880}});
  page.on("pageerror",err=>errors.push(err.message));
  page.on("console",msg=>{if(msg.type()==="error")errors.push(msg.text().slice(0,120));});
  page.on("request",r=>{if(r.url()!==url)external++;});
  await page.route("**/*",async route=>{if(route.request().url()===url)await route.continue();else await route.abort();});
  await page.goto(url);
  assert.deepEqual(errors,[]);
  assert.equal(await page.locator("#earlier option").count(),data.dates.length);
  assert.equal(await page.locator("#more").isVisible(),data.dates.length>4);
  assert.deepEqual(JSON.parse((await page.locator("#evidence").textContent())!),data);
  const visible=await page.locator("body").innerText();
  assert(!/returnPct|\.consensus\/|private-kibot|undefined|NaN|Invalid Date/.test(visible));
  assert.equal(data.settlements?.length,data.dates.length);
  const display=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",month:"short",day:"numeric",year:"numeric"});
  for(const width of widths){
    await page.setViewportSize({width,height:820});
    await page.emulateMedia({colorScheme:width===320 || width===768?"dark":"light",reducedMotion:"reduce"});
    const allDates=width===390 || width===1280;
    const checks=await page.locator("#coverage tbody tr").evaluateAll(rows=>
      rows.map(row=>Array.from(row.querySelectorAll("td")).map(td=>td.textContent)));
    assert.deepEqual(checks,data.dates.map((d,i)=>{
      const totals=data.settlements![i];
      assert.equal(totals.session,d.session);
      return d.rows.map(r=>totals.settled.includes(r.fund)?r.actual?"Both":"Public":r.actual?"Private":"—");
    }));
    await page.locator("#coverage tbody button").last().click();
    assert.equal(await page.locator("#date-label").textContent(),display.format(new Date(data.dates.at(-1)!.openAt)));
    const indices=allDates?data.dates.map((_,i)=>i):[0,Math.max(0,data.dates.findIndex(d=>d.verified>0))];
    for(const index of new Set(indices)){
      const d=data.dates[index];
      if(index<4)await page.locator("#dates button").nth(index).click();
      else await page.locator("#earlier").selectOption(String(index));
      assert.equal(await page.locator("#date-label").textContent(),display.format(new Date(d.openAt)));
      assert.equal(await page.locator("#archive").getAttribute("href"),"https://thedailyconsensus.com/consensus/"+d.edition+".json");
      assert.deepEqual(await page.locator("#matrix tbody th").allTextContents(),data.families.map(f=>f.label));
      const values=await page.locator("#matrix tbody td").evaluateAll(nodes=>nodes.map(n=>[n.textContent,
        n.className.split(" ")[0],n.getAttribute("data-vote")]));
      const expected=data.families.flatMap((f,i)=>d.rows.map(r=>{
        const v=r.cells[i];assert.equal(v.id,f.id);
        const sign=v.score===null?"·":v.score===0?"–":v.score>0?"↑":"↓";
        const indicator=v.result==="match"?"✓":v.result==="miss"?"×":"";
        return [sign+indicator,v.result,String(v.kind==="issued")];
      }));
      assert.deepEqual(values,expected);
      cells+=values.length;
      for(const [i,r] of d.rows.entries()){
        const pick=page.locator("#funds .fund").nth(i);
        if(i===0){await pick.focus();await page.keyboard.press("Enter");}else await pick.click();
        const seen=await page.evaluate(()=>["#symbol","#actual","#call","#match","#detail","#reference","#funds .fund[aria-pressed=true] small:last-child"]
          .map(selector=>document.querySelector(selector)?.textContent));
        assert.equal(seen[0],r.fund);
        assert.equal(await page.locator("#forward").isVisible(),!!data.openingComparisons?.length);
        if (data.openingComparisons?.length) {
          const entries=data.openingComparisons;
          const day=entries.find(s=>s.session===d.session);
          const record=day?.rows.find(p=>p.fund===r.fund);
          assert.equal(await page.locator("#experiment").textContent(),r.fund+" · Before the bell");
          const pairs=entries.flatMap(s=>s.rows.flatMap(c=>c.fund===r.fund&&c.pair?[c.pair]:[]));
          const basis=await page.locator("#basis").textContent();
          for(const trial of entries) assert.equal(basis?.includes(trial.session),trial.rows.some(p=>p.fund===r.fund&&!!p.pair));
          const labels={up:"Up",nonpositive:"Flat or down",tie:"Tie",missing:"Incomplete"};
          const choices=record?[labels[record.issued],labels[record.full],"Up"]:["—","—","—"];
          const keys=["issuedRight","fullRight","alwaysUpRight"] as const;
          assert.deepEqual(await page.locator("#compared strong").allTextContents(),choices.map((name,k)=>
            name+(!record?.pair?"":record.pair[keys[k]]?" · Right":" · Wrong")));
          assert.deepEqual(await page.locator("#compared span").allTextContents(),keys.map(k=>
            pairs.length?pairs.filter(p=>p[k]).length+" of "+pairs.length+" correct":"No paired results"));
        }
        const ledger=await page.locator("#ledger-label").textContent();
        assert(ledger?.includes("Public result · "+(data.settlements![index].settled.includes(r.fund)?"Settled":"Pending")));
        assert(ledger?.includes("Private check · "+(r.actual?"Verified":"Pending")));
        assert.equal(seen[1],r.actual==="up"?"Above open":r.actual==="down"?"Below open":r.actual==="flat"?"Unchanged":"Check pending");
        assert.equal(seen[2],"Published call · "+(r.call==="up"?"Up":r.call==="down"?"Down":"Withheld")+
          (r.publishedMatch===null?"":r.publishedMatch?" · Matched":" · Missed"));
        assert.equal(seen[3],r.paired?r.matches+" of "+r.paired+" readings matched":r.actual?"No directional readings":"Awaiting price checks");
        if(r.paired)assert(seen[5]?.includes(r.baseline+" of the same "+r.paired+"."));
        assert.equal(seen[6],r.paired?r.matches+"/"+r.paired:"—");
        assert.equal(await page.locator("#matrix tbody td:nth-child("+(i+2)+").selected").count(),data.families.length);
        funds++;
      }
    }
    await page.locator("#overall").click();
    assert(await page.locator("#history table").isVisible());
    assert.deepEqual(await page.locator("#history tbody tr").evaluateAll(rows=>rows.map(r=>Array.from(r.children).map(c=>c.textContent).slice(0,3))),
      data.families.map(f=>[f.label,...[f.matches,f.baseline].map(m=>f.paired?m+" / "+f.paired:"—")]));
    const overflow=await page.evaluate(()=>Array.from(document.querySelectorAll("html,th,td,button,button small,dt,dd,h1,h2,p"))
      .filter(n=>n.clientWidth>0 && n.scrollWidth>n.clientWidth+1).map(n=>[n.tagName,n.textContent?.slice(0,24),n.scrollWidth-n.clientWidth]));
    assert.deepEqual(overflow,[],"Overflow at "+width+" px "+JSON.stringify(overflow.slice(0,4)));
    await page.locator("#history summary").click();
  }
  assert.equal(external,0);assert.deepEqual(errors,[]);
  console.log(JSON.stringify({widths,cells,funds,external,verified:data.verified}));
}finally{await browser.close();}
