import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type {Snapshot} from "../lib/consensus/types.ts";
import { publishedMoves } from "../lib/published-moves.ts";
import { closingMoves, moveCaption, signedReturn, hundredDollars } from "../lib/market-moves.ts";
import { briefingSummary } from "../lib/edition-display.ts";

const archive = (id="2026-12-15T12-53-18-971Z"):Snapshot =>
  JSON.parse(readFileSync("public/consensus/"+id+".json","utf8"));

test("the 15 December delayed close shows only verified premarket comparisons and no closing return",()=>{
  const view=archive(), copy=structuredClone(view);
  assert.deepEqual(closingMoves(view),[]);
  const rows=publishedMoves(view);
  assert.equal(rows.length,5);
  assert(rows.every(r=>r.hourly && r.session==="2026-12-15" && r.source==="https://sentisense.ai/docs/api/stocks/#get-chart"));
  assert.deepEqual(rows.map(r=>r.values),[[.02,-.16,-.07],[.04,-.16,.01],[-.04,-.24,-.02],[-.09,-.23,-.12],[-.05,-.07,0]]);
  assert.equal(moveCaption(rows,"MARKET",2)?.title,"QQQ rose 0.01%");
  assert.match(moveCaption(rows,"MARKET",2)!.description,/6–7 a.m. ET/);
  assert.equal(moveCaption(rows,"DIA",0)?.title,"DIA fell 0.09%");
  assert.equal(moveCaption(rows,"TLT",2)?.title,"TLT finished flat");
  assert.equal(signedReturn(-.02,true),"−0.02%");
  assert.equal(hundredDollars(.01,true),"$100.01");
  assert.equal(hundredDollars(-.07,true),"$99.93");
  assert.deepEqual(briefingSummary(view,[],rows).moves, rows);
  assert.deepEqual(view,copy);
});

test("incomplete hours never create zero moves, a mixed period, a substitute for a disputed chart or a signal",()=>{
  const view=archive();
  view.preopenHours![0].movesBp[0]=null;
  const rows=publishedMoves(view);
  assert.equal(rows.length,4);
  assert.equal(moveCaption(rows,"SPY",2),null);
  assert.equal(moveCaption([rows[0],{...rows[1],hourly:undefined}],"MARKET",2),null);
  assert.equal(moveCaption([rows[0],{...rows[1],session:"2026-12-11"}],"MARKET",2),null);
  assert.deepEqual(publishedMoves({...view,regularComparisons:[]}),[]);
  assert.deepEqual(publishedMoves({...view,preopenHours:undefined}),[]);
  view.preopenHours![0].movesBp[2]=99;
  assert.throws(()=>publishedMoves(view),/morning hours/);
});

test("a verified close always takes priority and no evidence comes from another edition",()=>{
  const previous=archive("2026-12-14T13-27-52-107Z");
  const rows=publishedMoves({...previous,preopenHours:archive().preopenHours});
  assert.deepEqual(rows,closingMoves(previous));
  assert.equal(rows.length,5);
  assert(rows.every(r=>!r.hourly && r.session==="2026-12-11"));
  assert.deepEqual(publishedMoves({...previous,regularComparisons:undefined,preopenHours:archive().preopenHours}),[]);
  const broken=archive();
  broken.preopenHours![1].sha256="0".repeat(64);
  assert.throws(()=>publishedMoves(broken),/morning hours/);
});
