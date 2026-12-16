import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';
import {validatePriorHours} from '../lib/consensus/prior-hours.ts';
import {validateMatchedHours} from '../lib/consensus/matched-hour.ts';
import {RANGE_FUNDS} from '../lib/consensus/regular-session-range.ts';
import type {Snapshot} from '../lib/consensus/types.ts';

const [mode,id,...extra]=process.argv.slice(2);
assert(["--live","--local"].includes(mode) && !extra.length && /^20\d\d-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(id),
  "Supply --local or --live and the current edition ID");
const site=mode==="--live"?"https://thedailyconsensus.com":"http://127.0.0.1:3107";
assert.equal(JSON.parse(await readFile('lib/consensus/current.json','utf8')).id,id);
const bytes=await readFile('public/consensus/'+id+'.json');
assert(bytes.equals(Buffer.from(await (await fetch(site+'/consensus/'+id+'.json')).arrayBuffer())));
const data:Snapshot=JSON.parse(bytes.toString('utf8'));
assert.equal(data.id,id);
validateMatchedHours(data);
validatePriorHours(data.signals,data.cutoff,data.issuedAt);
const set=data.signals.filter(row=>row.id.startsWith('prior-hour-regular-')&&row.instruments[0]!=='MARKET');
assert(set.length,'Expected issued hour evidence');
const browser=await chromium.launch({channel:'chrome',headless:true,timeout:180000});
try{
 const page=await browser.newPage({viewport:{width:1280,height:930},serviceWorkers:'block',reducedMotion:'reduce'});
 const errors:string[]=[];let blocked=0,checked=0,layouts=0,compared=0;
 page.on('pageerror',e=>errors.push(e.name));
 page.setDefaultTimeout(60000);
 await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin===site||['about:','blob:','data:'].includes(u.protocol))return route.continue();blocked++;return route.abort()});
 await page.goto(site+'/',{waitUntil:'domcontentloaded',timeout:180000});
 await page.waitForFunction(()=>{const b=document.querySelector('#history-tab');return b&&Object.keys(b).some(k=>k.startsWith('__react'))});
 const funds=page.getByRole('group',{name:'Instrument',exact:true});
 for(const fund of [...RANGE_FUNDS,'All markets']){
   if(fund==='All markets'){
     await page.getByRole('button',{name:'All funds',exact:true}).click();
     await page.waitForURL(u=>!u.searchParams.has('scope'));
     await funds.getByRole('button',{pressed:true}).waitFor({state:'detached'});
   }else{
     await funds.getByRole('button',{name:fund,exact:true}).click();
     await funds.getByRole('button',{name:fund,exact:true,pressed:true}).waitFor();
   }
   assert.deepEqual(await funds.getByRole('button',{pressed:true}).allTextContents(),fund==='All markets'?[]:[fund]);
   const summary=page.locator('summary').filter({hasText:'Price chart & technicals'});
   if(!await summary.evaluate(el=>el.parentElement?.hasAttribute('open')))await summary.click();
   const panel=page.getByRole('region',{name:'Rising intervals by hour'});

   const table=panel.getByRole('table',{name:'Rising intervals out of four'});
   const rows=table.locator('tbody tr');
   const scoped=set.filter(r=>fund==='All markets'||r.instruments[0]===fund);
   await page.waitForFunction(n=>document.querySelectorAll('table[aria-label="Rising intervals out of four"] tbody tr').length===n,scoped.length);
   const hourly=page.getByRole('region',{name:'Early trading by hour',exact:true});
   const strip=(data.preopenHours??[]).filter(x=>fund==='All markets'||x.fund===fund);
   assert.equal(await hourly.count(),strip.length?1:0);
   if(strip.length){
     const table=hourly.getByRole('table',{name:'Fund moves by hour before the open'});
     await table.waitFor();
     assert.equal(await table.locator('tbody tr').count(),strip.length);
     assert.equal(await hourly.locator('time').getAttribute('datetime'),strip[0].session);
     for(const [i,r] of strip.entries()){
       const line=table.locator('tbody tr').nth(i);
       const moves=r.movesBp.map(b=>b===null?'—':(b<0?'−':b>0?'+':'')+(Math.abs(b)/100).toFixed(2)+'%');
       assert.deepEqual(await line.locator('th,td').allTextContents(),[r.fund,...moves]);
       assert.equal(await line.locator('td[aria-label="Incomplete hour"]').count(),r.movesBp.filter(n=>n===null).length);
       assert.equal(await line.locator('td [aria-hidden="true"]').count(),r.movesBp.filter(n=>n!==null).length);
     }
     await hourly.locator('summary').click();
     assert.equal(await hourly.getByRole('link').getAttribute('href'),'https://sentisense.ai/docs/api/stocks/#get-chart');
   }
   const current=page.getByRole('region',{name:'Morning comparison',exact:true});
   const matched=(data.matchedHours??[]).filter(x=>fund==='All markets'||x.fund===fund);
   assert.equal(await current.count(),matched.length?1:0);
   if(matched.length){
     const table=current.getByRole('table',{name:'Early trading at the same hour'});
     await table.waitFor();
     assert.equal(await table.locator("tbody tr").count(),matched.length);
     assert.equal(await current.locator('time').getAttribute('datetime'),matched[0].session);
     const pct=(b:number|null)=>b===null?'—':(b<0?'−':b>0?'+':'')+(Math.abs(b)/100).toFixed(2)+'%';
     for(const [i,r] of matched.entries()){
       const volume=r.volumeHundredths;
       assert.deepEqual(await table.locator("tbody tr").nth(i).locator("th,td").allTextContents(),
         [r.fund,pct(r.previousMoveBp),pct(r.moveBp),volume===null?'—':volume===0?'<0.01×':(volume/100).toFixed(2)+'×']);
       compared++;
     }
     await current.locator('summary').click();
     assert.equal(await current.getByRole('link').getAttribute('href'),'https://sentisense.ai/docs/api/stocks/#get-chart');
   }
   if(scoped.length){
   await panel.waitFor();
   assert.equal(await panel.locator('time').getAttribute('datetime'),scoped[0].metrics[0].date);
   for(const [i,regular] of scoped.entries()){
     const symbol=regular.instruments[0];
     assert.equal(await rows.nth(i).locator('th').textContent(),symbol);
     const early=data.signals.find(s=>s.id==='prior-hour-before-'+symbol);
     const values=[early?.metrics[0]?.value,...regular.metrics.slice(0,2).map(m=>m.value)];
     const cells=rows.nth(i).locator('td');
     assert.deepEqual(await cells.allTextContents(),values.map(n=>n===undefined?'—':String(n)));
     for(let j=0;j<3;j++)assert.equal(await cells.nth(j).locator('[data-up="true"]').count(),values[j]??0);
     checked++;
   }
   const more=panel.locator('summary');
   if(!await more.evaluate(el=>el.parentElement?.hasAttribute('open')))await more.click();
   const moves=panel.getByRole('table',{name:'Direction across the prior session'}).locator('tbody tr');
   const dir=(v?:number)=>v===undefined?'—':v<0?'Down':v>0?'Up':'Flat';
   assert.equal(await moves.count(),scoped.length);
   for(const [i,s] of scoped.entries()) {
     const fund=s.instruments[0];
     const pre=data.signals.find(r=>r.id==='prior-hour-before-'+fund);
     const intervals=pre?.metrics[2]?.value;
     assert.deepEqual(await moves.nth(i).locator('th,td').allTextContents(),
       [fund,dir(pre?.metrics[1]?.value),intervals===undefined?'—':intervals+' / 22',dir(s.metrics[2].value)]);
   }
   assert((await panel.getByRole('link').getAttribute('href'))?.startsWith('https://sentisense.ai/docs/api/stocks/'));
   }else assert.equal(await panel.count(),0);
   for(const width of [320,375,768,1280]){
     await page.setViewportSize({width,height:900});
     await page.evaluate(()=>document.fonts.ready);
     for(const block of [panel,current,hourly]) if(await block.count()) assert(await block.evaluate(el=>[el,...el.querySelectorAll('th,td,p,h3')].every(n=>{const r=n.getBoundingClientRect();return r.left>=-1&&r.right<=innerWidth+1&&n.scrollWidth<=n.clientWidth+1})),fund+' width '+width);
     layouts++;
   }
   await summary.click();
 }
 assert.deepEqual(errors,[]);
 console.log({id,checked,compared,currentHours:data.preopenHours?.reduce((n,r)=>n+r.movesBp.filter(x=>x!==null).length,0)??0,layouts,blocked});
}finally{await browser.close()}
