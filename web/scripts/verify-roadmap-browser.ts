/** Check the actual controls against the site's own separately served issued inventory. */
import assert from "node:assert/strict";
import { chromium, type Page } from "playwright-core";
import { HORIZONS, INSTRUMENTS } from "../lib/consensus/types.ts";
import { currentCommunity } from "../lib/community.ts";
import type { Roadmap } from "./product-roadmap.ts";

const args = process.argv.slice(2);
if (args.length !== 1 || !["--local", "--live"].includes(args[0]))
  throw Error("Choose --local or --live");
const site = args[0] === "--live" ? "https://thedailyconsensus.com" : "http://127.0.0.1:3107";

async function verify(page: Page) {
  page.setDefaultTimeout(60000);
  let errors = 0, cells = 0, layouts = 0;
  page.on("pageerror", () => errors++);
  const receipt = await page.request.get(site + "/research/roadmap.json");
  assert.equal(receipt.status(), 200);
  const data: Roadmap = await receipt.json();
  const aggregate = page.waitForResponse(r => new URL(r.url()).pathname === "/api/community");
  await page.goto(site + "/roadmap#compare", { waitUntil: "domcontentloaded", timeout: 150000 });
  const panel = page.locator("#compare");
  const rows = panel.locator("button[aria-expanded]");
  const horizonSwitch = page.getByRole("group", { name: "Forecast horizon" });
  await rows.first().waitFor();
  await page.evaluate(() => document.fonts.ready);

  const social = await aggregate;
  assert.equal(social.status(), 200);
  assert.match(social.headers()["cache-control"] ?? "", /no-store/);
  const payload = (await social.json()).sample;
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
  }
  assert.equal(errors, 0);
  console.log(JSON.stringify({ site, edition: data.edition, cells, layouts, sources: INSTRUMENTS.length, errors }));
}

const browser = await chromium.launch({ channel: "chrome", headless: true, timeout: 180000 });
try {
  await verify(await browser.newPage({ serviceWorkers: "block", reducedMotion: "reduce" }));
} finally { await browser.close(); }
