/** Check the actual controls against the site's own separately served issued inventory. */
import assert from "node:assert/strict";
import { chromium, type Page } from "playwright-core";
import { HORIZONS, INSTRUMENTS } from "../lib/consensus/types.ts";
import { currentCommunity } from "../lib/community.ts";
import type { Roadmap } from "./product-roadmap.ts";
import { recordKey, summarizeSelection } from "../lib/consensus/price-selection.ts";

const args = process.argv.slice(2);
if (args.length !== 1 || !["--local", "--live"].includes(args[0]))
  throw Error("Choose --local or --live");
const site = args[0] === "--live" ? "https://thedailyconsensus.com" : "http://127.0.0.1:3107";

async function checkDividends(page: Page, data: Roadmap, symbol: typeof INSTRUMENTS[number]) {
  const panel = page.locator("#dividend-checks");
  const review = data.distributions;
  const rows = review?.rows.filter(r => symbol === "MARKET" || r.fund === symbol);
  if (!review || !rows?.length) {
    assert.equal(await panel.count(), 0);
    return 0;
  }
  const total = review.funds.filter(r => symbol === "MARKET" || r.fund === symbol)
    .reduce((sum, r) => sum + r.weekly + r.monthly, 0);
  assert.equal(await panel.locator("[data-crossings]").textContent(), String(total));
  const actual = await panel.locator("tr[data-ex]").evaluateAll(cells => cells.map(el => {
    const row = el as HTMLElement;
    const field = (name:string) => row.querySelector("[data-" + name + "]")?.textContent;
    return [row.dataset.fund, row.dataset.ex, ...[...row.querySelectorAll("time")].map(t => t.dateTime),
      field("due"), field("open"), field("starts"), !!row.closest("details")];
  }));
  const expected = rows.map(row => [row.fund, row.ex, row.ex, row.pay, String(row.overdue),
    String(row.open), String(row.starts), row.optional]);
  assert.deepEqual(actual, expected);
  assert.deepEqual(await panel.locator("a").evaluateAll(links=>links.map(a=>(a as HTMLAnchorElement).href)),
    [...new Set(rows.map(r=>review.sources[r.issuer]))]);
  return rows.length;
}

async function checkPriceChoices(page: Page, data: Roadmap) {
  const section = page.locator("#price-evidence");
  const plans = data.pricePriorities;
  if (!plans || !data.priceNeeds || !data.priceGaps) {
    assert.equal(await section.locator("[data-plan]").count(),0);
    return 0;
  }
  const keys = data.priceGaps.rows.flatMap(row=>row.missing.map(m=>recordKey(row.instrument,m.session)));
  const status = section.locator("[data-price-impact]");
  const checkboxes = section.locator('input[type="checkbox"]');
  assert.equal(await checkboxes.count(),keys.length);
  let reviewed = 0;
  for (const [kind,rows] of [["all", plans.best], ["regular", plans.regular]] as const) {
    const controls = section.locator('[data-plan="'+kind+'"] button');
    const distinct = (rows??[]).filter((r,i)=>r.forecasts>0 && (!i || r.forecasts>rows![i-1].forecasts));
    assert.equal(await controls.count(),distinct.length);
    for (const [i,row] of distinct.entries()) {
      const btn=controls.nth(i);
      await btn.press("Enter");
      assert.equal(await btn.getAttribute("aria-pressed"),"true");
      const active = await checkboxes.evaluateAll(items=>items.map((el,i)=>(el as HTMLInputElement).checked?i:-1).filter(i=>i>=0));
      assert.deepEqual(active.map(i=>keys[i]).sort(),row.keys);
      const calc = summarizeSelection(data.priceNeeds,new Set(row.keys));
      assert.equal(calc.covered,row.forecasts);
      assert.deepEqual(calc.horizons,row.horizons);
      assert.equal(await status.locator("strong").innerText(), calc.covered+" of "+calc.total);
      const days = await status.locator("time").evaluateAll(items=>items.map(el=>el.getAttribute("datetime")));
      assert.deepEqual(days,[...new Set(row.keys.map(k=>k.split("/")[1]))].sort());
      await btn.press("Space");
      assert.equal(await section.locator("input:checked").count(),0);
      reviewed++;
    }
  }
  return reviewed;
}

async function verify(page: Page) {
  page.setDefaultTimeout(60000);
  let errors = 0, cells = 0, layouts = 0;
  page.on("pageerror", () => errors++);
  const receipt = await page.request.get(site + "/research/roadmap.json");
  assert.equal(receipt.status(), 200);
  const data: Roadmap = await receipt.json();
  // Dev may have to compile both routes on their first request. Bind both
  // waits so a slow navigation cannot leave an unhandled response timeout.
  const budget = args[0] === "--local" ? 360000 : 150000;
  // Strict Mode aborts its first effect in development. A headers-only
  // response to that request is not the payload used by the board.
  const [completed] = await Promise.all([
    page.waitForEvent("requestfinished", {
      predicate: req => new URL(req.url()).pathname === "/api/community", timeout:budget,
    }),
    page.goto(site + "/roadmap#compare", {waitUntil:"domcontentloaded", timeout:budget}),
  ]);
  const panel = page.locator("#compare");
  const rows = panel.locator("button[aria-expanded]");
  const horizonSwitch = page.getByRole("group", { name: "Forecast horizon" });
  await rows.first().waitFor();
  await page.evaluate(() => document.fonts.ready);

  const social = await completed.response();
  assert(social, "Community request finished without a response");
  assert.equal(social.status(), 200);
  assert.match(social.headers()["cache-control"] ?? "", /no-store/);
  const payload = (await social.json()).sample;
  const priceChoices = await checkPriceChoices(page,data);
  const calendar = page.locator("#dividend-checks");
  const distributionRows = await checkDividends(page, data, "MARKET");
  if (distributionRows && data.distributions?.rows.some(row => row.optional)) {
    await calendar.locator("summary").press("Enter");
    assert.equal(await calendar.locator("details[open]").count(), 1);
  }
  for (const mode of ["readings", "testing", ...HORIZONS]) {
    const readings = mode === "readings", tests = mode === "testing", horizon = tests || readings ? "daily" : mode;
    if (tests || readings || mode === "daily") {
      const name = tests ? "Daily test inputs" : readings ? "Daily readings" : "Issued votes";
      const button = panel.getByRole("button", { name });
      await button.focus();
      await page.keyboard.press("Space");
      await panel.locator('[aria-pressed="true"]').filter({ hasText: name }).waitFor();
      if (readings) await panel.getByText("Checking Bluesky…", { exact: false }).waitFor({ state: "hidden" });
    } else {
      const label = mode[0].toUpperCase() + mode.slice(1);
      await horizonSwitch.getByRole("button", { name: label }).click();
      await panel.locator("summary").filter({ hasText: label }).waitFor();
    }
    const views = INSTRUMENTS.map(symbol => data.views.find(v => v.horizon === horizon && v.instrument === symbol)!);
    const open = data.dailyRules.filter(r => r.state !== "retired" && r.state !== "voting");
    const live = currentCommunity(payload);
    const sample = (scope: typeof INSTRUMENTS[number]) => live?.readings.find(row => row.instrument === scope)?.distribution;
    const measures = (scope: typeof INSTRUMENTS[number]) =>
      data.directions.instruments.find(fund => fund.instrument === scope)!.rows;
    const totals = views.map(view => {
      if (readings) return (measures(view.instrument).filter(row => row.score !== null).length +
        Number(!!sample(view.instrument))) + "/" + view.families.length;
      if (!tests) return view.voting + "/" + view.families.length;
      const rules = open.filter(r => r.scope === view.instrument);
      return rules.length ? rules.filter(r => r.state === "dated").length + "/" + rules.length : "—";
    });
    assert.deepEqual(await panel.locator("div > span > b").allTextContents(), totals);
    const actual = await rows.evaluateAll(items => items.map(row =>
      [...row.querySelectorAll<HTMLElement>("span[title]")].map(cell => cell.title)));
    assert.equal(actual.length, 15);
    for (const [i, { id }] of views[0].families.entries()) {
      const expected = views.map(view => {
        const reading = view.families.find(f => f.id === id)!;
        const rule = open.find(r => r.scope === view.instrument && r.family === id);
        const finding = measures(view.instrument).find(r => r.id === id)!;
        const sign = finding.score === 1 ? "Positive" : finding.score === -1 ? "Negative" : finding.score === 0 ? "Neutral" :
          id === "social" && sample(view.instrument) ? "Social sample" : "No reading";
        const status = readings ? sign : tests ? !rule ? "No open test" : rule.state === "dated" ? "Dated input" : "Input needed" :
          { voting: "Voting", context: "Observation only", missing: "Missing" }[reading.stage];
        return (view.instrument === "MARKET" ? "Market" : view.instrument) + " · " + status;
      });
      assert.deepEqual(actual[i], expected);
      cells += expected.length;
    }
    if (readings) {
      await rows.nth(views[0].families.findIndex(f => f.id === "social")).press("Enter");
      await panel.locator("#compare-social").waitFor();
      const list = await panel.locator("#compare-social li").allTextContents();
      for (const [i, symbol] of INSTRUMENTS.entries()) {
        const participants = live?.readings.find(r => r.instrument === symbol)?.participants;
        if (sample(symbol)) assert.ok(list[i].includes(participants!.toLocaleString("en-US") + " Bluesky accounts"));
        else assert.doesNotMatch(list[i], /\d/);
      }
    }
    const details = rows.nth(views[0].families.findIndex(f => f.id === "analysts"));
    if (await details.getAttribute("aria-expanded") !== "true") await details.press("Enter");
    await panel.locator("#compare-analysts").waitFor();
    assert.equal(await panel.locator("li").count(), 6);
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 884 });
      for (const theme of ["light", "dark"]) {
        await page.evaluate(t => document.documentElement.setAttribute("data-theme", t), theme);
        const fits = await panel.evaluate(el => [el, ...el.querySelectorAll("button,ul,li,p,div,summary")].every(
          e => e.scrollWidth <= e.clientWidth + 1 && e.getBoundingClientRect().left >= 0 && e.getBoundingClientRect().right <= innerWidth + 1));
        assert.ok(fits, [mode, width, theme].join(" "));
        if (priceChoices && mode === "readings") {
          const choicesFit = await page.locator("#price-evidence").evaluate(el=>[el,...el.querySelectorAll("[data-plan], [data-plan] button")].every(
            e=>e.scrollWidth<=e.clientWidth+1 && e.getBoundingClientRect().left>=0 && e.getBoundingClientRect().right<=innerWidth+1));
          assert.ok(choicesFit, ["price choices", width, theme].join(" "));
        }
        if (distributionRows && mode === "readings") {
          const fitsDates = await calendar.evaluate(el => [el,...el.querySelectorAll("td, time, summary, p, a")].every(
            e => e.scrollWidth <= e.clientWidth + 1 && e.getBoundingClientRect().left >= 0 && e.getBoundingClientRect().right <= innerWidth + 1));
          assert.ok(fitsDates, ["dividends",width,theme].join(" "));
        }
        layouts++;
      }
    }
  }
  await horizonSwitch.getByRole("button", { name: "Daily" }).click();
  await panel.getByRole("button", { name: "Daily test inputs" }).waitFor();
  await page.setViewportSize({ width: 390, height: 820 });
  const families = data.views.find(v => v.instrument === "MARKET" && v.horizon === "daily")!.families;
  for (const [i, symbol] of INSTRUMENTS.entries()) {
    const family = ["institutions", "options", "capital", "earnings", "news", "analysts"][i];
    const row = rows.nth(families.findIndex(f => f.id === family));
    if (i === 1) await page.getByRole("group", { name: "Filter families" }).getByRole("button", { name: /^Voting/ }).click();
    await row.press("Enter");
    await panel.locator("#compare-" + family + " li button").nth(i).press("Enter");
    const source = page.locator("#sources-" + family + "[open]");
    await source.waitFor();
    assert.equal(await page.getByLabel("Market or ETF", { exact: true }).inputValue(), symbol);
    assert.equal(await source.locator("li").count(), data.inputs.filter(r => r.family === family && r.instruments.includes(symbol)).length);
    assert.ok(await source.locator("summary").evaluate(s => s === document.activeElement));
    assert.equal(new URL(page.url()).searchParams.get("scope"), symbol);
    await checkDividends(page,data,symbol);
  }
  assert.equal(errors, 0);
  console.log(JSON.stringify({ site, edition: data.edition, cells, layouts, distributionRows, priceChoices, sources: INSTRUMENTS.length, errors }));
}

const browser = await chromium.launch({ channel: "chrome", headless: true, timeout: 180000 });
try {
  await verify(await browser.newPage({ serviceWorkers: "block", reducedMotion: "reduce" }));
} finally { await browser.close(); }
