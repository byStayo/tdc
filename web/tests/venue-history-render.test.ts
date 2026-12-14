import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { createElement, type ComponentType, type ReactNode } from "react";
import ts from "typescript";
import type { ReviewPacket } from "../lib/consensus/reviewed.ts";
import { wholesaleSignal, orderMixSignal } from "../lib/consensus/wholesale-activity.ts";
import type { Instrument, Signal, Snapshot } from "../lib/consensus/types.ts";

test("historical venue views retain only the dated MARKET filings and hide the entire ETF panel", async () => {
  const component = new URL("../components/OffExchangeActivity.tsx", import.meta.url);
  const css = new URL("../components/MorningBoard.module.css", import.meta.url);
  // Node's native test runner handles .ts. Compile this actual TSX component for
  // React server rendering and omit only the CSS, which the browser checks cover.
  const loader = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "./FinraWeeklyView") return { url: new URL("../components/FinraWeeklyView.tsx", import.meta.url).href, shortCircuit: true };
      return next(specifier, context);
    },
    load(url, context, next) {
      if (url === css.href || url.endsWith("/FinraWeeklyView.module.css"))
        return { format: "module", source: "export default {};", shortCircuit: true };
      if (url !== component.href && !url.endsWith("/FinraWeeklyView.tsx")) return next(url, context);
      const { outputText } = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
        compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
      });
      return { format: "module", source: outputText, shortCircuit: true };
    },
  });
  try {
    const { default: Panel } = await import(component.href) as {
      default: ComponentType<{ review?: ReviewPacket; instrument: Instrument; historical: boolean; sample?: Signal; mix?: Signal; stale?: boolean }>;
    };
    const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
      renderToStaticMarkup(element: ReactNode): string;
    };
    const edition: Snapshot = JSON.parse(readFileSync(
      new URL("../public/consensus/2026-11-05T18-23-42-514Z.json", import.meta.url), "utf8",
    ));
    const review = edition.review!;
    const render = (instrument: Instrument, historical: boolean, sample?: Signal, stale=false, mix?: Signal) =>
      renderToStaticMarkup(createElement(Panel, { review, instrument, historical, sample, stale, mix }));
    const archived = render("MARKET", true);
    for (const pair of [review.venueActivity!.nasdaqTrfShare, review.venueActivity!.bidsTouchedMillions]) {
      const filing = review.sources.find(source => source.id === pair.sourceId)!;
      assert.ok(archived.includes(filing.url));
      assert.ok(archived.includes(String(pair.current)));
    }
    assert.doesNotMatch(archived, /tapeboard\.com|otctransparency\.finra\.org|FINRA weekly ETF volume/);
    assert.equal(render("SPY", true), "");
    assert.match(render("SPY", false), /tapeboard\.com\/dark-pool\/SPY/);
    const sample=wholesaleSignal({method:"hrtf-market-orders-v1",prior:"2026-09-30",session:"2026-10-31",
      retrievedAt:"2026-12-13T07:30:00.000Z",sha256:"e".repeat(64),priorRows:50,rows:50,
      changes:{SPY:101,QQQ:120,IWM:350,DIA:16,TLT:-5}},"2026-12-13T12:30:00.000Z");
    const market=render("MARKET",true,sample);
    assert.match(market,/Sep 2026 to Oct 2026/);
    assert.equal(market.match(/<dt>/g)?.length,5);
    assert.match(market,/\+3\.50 pp/);
    const tlt=render("TLT",true,sample,true);
    assert.match(tlt,/−0\.05 pp/);
    assert.match(tlt,/Stale/);
    assert.ok(tlt.includes(sample.source.url));
    assert.doesNotMatch(tlt,/SPY|QQQ|IWM|DIA|tapeboard|nasdaq|FINRA|Cboe/i);
    const mix = orderMixSignal({
      method:"sec-covered-order-size-v1", prior:"2026-09-30",session:"2026-10-31",
      retrievedAt:"2026-12-13T10:30:00.000Z",sha256:"f".repeat(64),hrtf:sample.source.sha256!,groups:40,
      changes:{HRTF:{SPY:201,QQQ:120,IWM:350,DIA:16,TLT:-5},JNST:{SPY:101,QQQ:120,IWM:350,DIA:16,TLT:26}},
    }, sample, "2026-12-13T12:30:00.000Z");
    assert.doesNotMatch(tlt,/Jane Street/);
    assert.equal(render("MARKET",true,sample,false,mix).match(/<th scope="row">/g)?.length,5);
    const focused=render("TLT",true,sample,false,mix);
    assert.match(focused,/Jane Street/);
    assert.match(focused,/\+0\.26/);
    assert.ok(focused.includes(mix.source.url));
    assert.doesNotMatch(focused,/SPY|QQQ|IWM|DIA|\+2\.01/);
    assert.doesNotMatch(render("TLT",true, sample, false,
      {...mix,source:{...mix.source,observedAt:"2026-11-30"}}),/Jane Street/);
  } finally {
    loader.deregister();
  }
});
