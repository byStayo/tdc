/** Check earnings, Rule 605 and N-PORT option comparisons against one exact archive. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import { validateIssuerMargin } from "../lib/consensus/issuer-margin.ts";
import { isAdjusted, validateAdjusted } from "../lib/consensus/issuer-adjusted.ts";
import { optionETFs, optionPair, renderedOptions, sideLabel } from "../lib/consensus/fund-option-identity.ts";
import { validateFundOptions } from "../lib/consensus/fund-options.ts";
import type { Snapshot } from "../lib/consensus/types.ts";

const [mode, id, ...extra] = process.argv.slice(2);
assert(["--local", "--live"].includes(mode) && !extra.length && /^20\d\d-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(id),
  "Specify --local or --live and a reviewed edition ID");
const site = mode === "--live" ? "https://thedailyconsensus.com" : "http://127.0.0.1:3107";
const path = "/consensus/" + id + ".json";
const response = await fetch(site + path);
assert.equal(response.status, 200);
const bytes = await readFile("public" + path);
assert(bytes.equals(Buffer.from(await response.arrayBuffer())), "Archive differs from checkout");
const data: Snapshot = JSON.parse(bytes.toString("utf8"));
assert.equal(data.id, id);
validateFundOptions(data.signals,data.cutoff);
const reports = data.signals.find(s=>s.fundOptionReports)?.fundOptionReports;
validateIssuerMargin(data.signals, data.cutoff);
const tesla = data.signals.find(s => s.issuerEps);
const seen = validateAdjusted(data.signals, data.cutoff);
assert(seen.size, "Choose an edition that contains adjusted EPS");

const browser = await chromium.launch({ channel: "chrome", headless: true, timeout: 180000 });
try {
  const page = await browser.newPage({ serviceWorkers: "block", reducedMotion: "reduce" });
  const orderMix = data.signals.find(s => s.id === "sec-market-order-size");
  let optionRows = 0, optionLayouts = 0;
  let errors = 0, external = 0, layouts = 0, rows = 0, orderRows = 0, orderLayouts = 0;
  page.on("pageerror", () => errors++);
  await page.route("**/*", route => {
    const target = new URL(route.request().url());
    if (target.origin === site || ["data:", "blob:", "about:"].includes(target.protocol)) return route.continue();
    external++;
    return route.abort();
  });
  page.setDefaultTimeout(45000);
  const entry = await page.goto(site + "/", {waitUntil: "domcontentloaded", timeout: 180000});
  assert.equal(entry?.status(), 200);
  await page.waitForFunction(() => {
    const button = document.querySelector("#history-tab");
    return button && Object.keys(button).some(k => k.startsWith("__react"));
  });
  const current: Snapshot = JSON.parse(await readFile("lib/consensus/current.json", "utf8"));
  if (id !== current.id) {
    await page.getByRole("tab", {name: "History & learning"}).click();
    const more = page.getByRole("button", {name: /Show all \d+ editions/});
    if (await more.isVisible()) await more.click();
    await page.locator('button[data-edition="' + id + '"]').click();
    await page.locator('#morning-tab[aria-selected="true"]').waitFor();
  }
  const money = (v:number) => "$" + (v / 100).toFixed(2);
  await page.evaluate(() => document.fonts.ready);
  for (const fund of ["SPY","DIA","QQQ","IWM","TLT","All markets"]) {
    const scope = page.getByRole("group",{name:"Instrument"}).getByRole("button",{name:fund,exact:true});
    await scope.click();
    await scope.and(page.locator('[aria-pressed="true"]')).waitFor();
    assert.equal(await scope.getAttribute("aria-pressed"),"true");
    if (orderMix) {
      await page.locator("#morning-tab").click();
      const heading = page.locator("summary").filter({hasText:"ETF flows and trading"});
      if (!await heading.evaluate(el => el.parentElement?.hasAttribute("open"))) await heading.click();
      const area = page.locator("#off-exchange");
      const toggle = area.locator("summary").filter({hasText:"Smaller orders at two firms"});
      await toggle.waitFor({state:"visible"});
      await toggle.focus();
      if (!await toggle.evaluate(el => el.parentElement?.hasAttribute("open"))) await page.keyboard.press("Enter");
      const orders = area.getByRole("table", {name:"Change in smaller orders by firm"});
      await orders.waitFor({state:"visible"});
      const expected = fund === "All markets" ? ["SPY","QQQ","IWM","DIA","TLT"] : [fund];
      assert.deepEqual(await orders.getByRole("rowheader").allTextContents(),expected);
      const disclosures = await area.locator("a").evaluateAll(links => links.map(a => a instanceof HTMLAnchorElement ? a.href : null));
      assert(disclosures.includes(orderMix.source.url) &&
        disclosures.includes(data.signals.find(s => s.id === "hrtf-market-orders")!.source.url));
      for (const [i,symbol] of expected.entries()) {
        const changes: string[] = ["HRTF","JNST"].map((reporter): string => {
          const value: number = orderMix.metrics.find(m => m.label === reporter + " " + symbol)!.value;
          return (value > 0 ? "+" : value < 0 ? "−" : "") + Math.abs(value).toFixed(2);
        });
        assert.deepEqual(await orders.locator("tbody tr").nth(i).locator("td").allTextContents(),changes);
        orderRows++;
      }
      for (const width of [320,390,768,1280]) {
        await page.setViewportSize({width,height:850});
        for (const theme of ["light","dark"]) {
          await page.evaluate(t=>document.documentElement.setAttribute("data-theme",t),theme);
          await orders.scrollIntoViewIfNeeded();
          assert(await orders.evaluate(el=>[el,el.parentElement!,...el.querySelectorAll("th,td,caption")].every(n=>{
            const r=n.getBoundingClientRect();
            return r.left>=-0.5 && r.right<=innerWidth+0.5 && n.scrollWidth<=n.clientWidth+1;
          })),fund+" orders at "+width+"px "+theme);
          orderLayouts++;
        }
      }
      await toggle.focus();
      await page.keyboard.press("Space");
      await orders.waitFor({state:"hidden"});
    }
    await page.getByRole("tab", {name: "Every signal"}).click();
    await page.getByRole("button", {name:"Inspect Earnings inputs"}).click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    for (const [basis, title] of [["gaap","GAAP"],["nonGaap","Adjusted"]] as const) {
      const panel = dialog.getByRole("table",{name:title+" earnings per share · 2026",exact:true});
      const show = tesla?.issuerEps && (fund === "SPY" || fund === "QQQ");
      assert.equal(await panel.count(),show ? 1 : 0,fund+" "+title);
      if (!show) continue;
      assert.equal(await panel.locator("tbody tr").count(),3);
      for (const [i,quarter] of tesla!.issuerEps!.quarters.entries()) {
        const row = panel.locator("tbody tr").nth(i);
        const x = quarter[basis], gap = x.actualCents - x.meanCents;
        assert.equal(await row.locator("th").textContent(),`Q${i+1}${x.inputs} inputs`);
        const links = row.locator("td a");
        assert.equal(await links.nth(0).getAttribute("href"),quarter.survey);
        assert.equal(await links.nth(1).getAttribute("href"),quarter.exhibit);
        assert((await links.nth(0).textContent())?.startsWith(x.meanCents+"¢"));
        assert((await links.nth(1).textContent())?.startsWith(x.actualCents+"¢"));
        assert.equal(await row.locator("td").last().textContent(),(gap>0?"+":"")+gap+"¢");
      }
    }
    const match = data.signals.find(s => isAdjusted(s) && s.issuerAdjusted?.fund === fund)?.issuerAdjusted;
    const table = dialog.getByRole("table",{name:/weights on/});
    if (!match) {
      assert.equal(await table.count(),0,fund);
    } else {
      await table.waitFor();
      assert.equal(await table.count(),1,fund);
      const holdings = await table.locator("caption a").getAttribute("href");
      if (match.fund === "IWM") {
        assert(holdings?.includes("/data/1100663/"));
        assert.match(await dialog.innerText(), /Peoples Bancorp.*earnings presentation/);
        assert.doesNotMatch(await dialog.innerText(), /World Money Roadmap/);
        assert.equal(await dialog.getByRole("link",{name:"earnings call",exact:true}).getAttribute("href"),match.results[0].call);
        assert.equal(await dialog.getByRole("link",{name:"quarterly filing",exact:true}).getAttribute("href"),match.results[0].financials);
        assert.equal(await table.locator("..").locator('a[href*="creativecommons.org"]').count(),0);
      } else {
        assert.match(await dialog.innerText(), /World Money Roadmap.*CC BY 4\.0/);
      }
      assert(holdings?.endsWith(match.accession+"-index.htm"));
      assert.equal(await table.locator("tbody tr").count(),match.results.length);
      for (const r of match.results) {
        const row = table.locator("tbody tr").filter({hasText:r.name});
        assert.equal(await row.count(),1);
        assert.equal(await row.locator("th small").innerText(),(r.weightBp / 100).toFixed(2)+"%");
        const links = row.getByRole("link");
        assert.equal(await links.nth(0).getAttribute("href"),r.preview);
        assert.equal(await links.nth(1).getAttribute("href"),r.release);
        assert((await links.nth(0).innerText()).startsWith(money(r.estimateCents)));
        assert((await links.nth(1).innerText()).startsWith(money(r.adjustedCents)));
        const gap=r.adjustedCents-r.estimateCents;
        assert.equal(await row.locator("td").last().innerText(), (gap > 0 ? "+" : "") + gap + "¢");
        assert((await dialog.innerText()).includes(money(r.gaapCents)));
        rows++;
      }
      for (const width of [320,375,390,768,1280]) {
        await page.setViewportSize({width,height:850});
        for (const theme of ["dark","light"]) {
          await page.evaluate(t=>document.documentElement.setAttribute("data-theme",t),theme);
          await table.scrollIntoViewIfNeeded();
          assert(await table.evaluate(el=>{
            const rect=el.getBoundingClientRect();
            return rect.left>=0 && rect.right<=innerWidth && [el,el.parentElement!,el.closest("dialog")!,
              ...el.querySelectorAll("th,td,a")].every(n=>n.scrollWidth<=n.clientWidth+1);
          }),fund+" "+width+"px "+theme);
          layouts++;
        }
      }
    }
    await page.keyboard.press("Escape");
    await dialog.waitFor({state:"hidden"});
    if (reports) {
      await page.getByRole("button", {name:"Inspect Options & volatility inputs",exact:true}).click();
      await dialog.waitFor();
      const section = dialog.getByRole("region",{name:"Reported ETF options"});
      await section.waitFor();
      const tickers = optionETFs.filter(t => fund==="All markets" || fund===t);
      const lines = section.locator("tbody tr");
      assert.equal(await lines.count(),tickers.length);
      for (const [i,t] of tickers.entries()) {
        const [now,then] = optionPair(reports,t);
        assert.equal(await lines.nth(i).locator("th").textContent(),t+sideLabel(t));
        assert.deepEqual(await lines.nth(i).locator("td").allTextContents(),
          [then,now].map(r=>(r.basisPoints/100).toFixed(2)+"%"));
        optionRows++;
      }
      const source = section.locator("summary");
      await source.focus();
      await page.keyboard.press("Enter");
      assert.deepEqual(await section.getByRole("link").evaluateAll(links=>links.map(el=>el.getAttribute("href"))),
        reports.map(renderedOptions));
      for(const width of [320,390,768,1280]) {
        await page.setViewportSize({width,height:840});
        for (const theme of ["dark","light"]) {
          await page.evaluate(t=>document.documentElement.setAttribute("data-theme",t),theme);
          await section.scrollIntoViewIfNeeded();
          assert(await section.evaluate(el=>[el,el.closest("dialog")!,
            ...el.querySelectorAll("th,td,caption,summary,p,a")].every(n=>{
            const r=n.getBoundingClientRect();
            return r.left>=-0.5 && r.right<=innerWidth+0.5 && n.scrollWidth<=n.clientWidth+1;
          })),fund+" options at "+width+"px "+theme);
          optionLayouts++;
        }
      }
      await page.keyboard.press("Escape");
      await dialog.waitFor({state:"hidden"});
    }
  }
  assert.equal(external,0);
  assert.equal(errors,0);
  console.log(JSON.stringify({site,id,rows,funds:[...seen],layouts,orderRows,orderLayouts,optionRows,optionLayouts,otherScopesExcluded:true,errors,external}));
} finally { await browser.close(); }
