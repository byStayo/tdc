import test from "node:test";
import assert from "node:assert/strict";
import {RANGE_FUNDS} from "../lib/consensus/regular-session-range.ts";
import {renderTechnicalReview,technicalReview} from "../lib/consensus/private-etfiq-technicals.ts";

test("technical panel separates equity breadth from bond indicators and labels partial research",()=>{
  const rows=RANGE_FUNDS.map(fund=>({fund,short:1,intermediate:0,long:-1,rsi:53.7,
    bullish:fund==="TLT"?16:1,bearish:fund==="TLT"?0:15,neutral:1}));
  const view=renderTechnicalReview({today:{session:"2026-12-14",rows},study:"review"});
  assert.match(view,/4 of 4 equity ETFs/);
  assert.match(view,/53\.70/);
  assert.equal((view.match(/\/technical\/"/g)??[]).length,5);
  assert.match(view,/RSI study needs review/);
  assert.doesNotMatch(view,/<script|undefined|sha256|2026-11-02/);
});

test("an absent or expired reading never displays as current",async()=>{
  const empty=await technicalReview("/no/tdc/originals/here","2026-12-15T21:00:01.000Z");
  assert.equal(renderTechnicalReview(empty),"");
  assert.doesNotMatch(renderTechnicalReview({today:null,study:"review"}),/4 equity ETFs|\/funds\/|2026-12-14/);
  assert.match(renderTechnicalReview({today:"review",study:null}),/technical source needs review/);
});
