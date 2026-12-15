/** Verify an issued early session, defaulting to the pinned partial day. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chromium } from "playwright-core";
import { readFile } from "node:fs/promises";
import { dateLabel } from "../lib/date-format.ts";
import { earlyTradingRows } from "../lib/consensus/early-trading-rows.ts";
import type { Snapshot } from "../lib/consensus/types.ts";

const args = process.argv.slice(2);
assert([1, 2].includes(args.length) && ["--live", "--local"].includes(args[0]), "Choose --live or --local [EDITION]");
const site = args[0] === "--live" ? "https://thedailyconsensus.com" : "http://127.0.0.1:3107";
const partial = "2026-12-14T13-27-52-107Z";
const id = args[1] ?? partial;
assert(/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(id), "Expected an issued edition id");
const url = site + "/consensus/" + id + ".json";
const response = await fetch(url);
assert.equal(response.status, 200);
const bytes = Buffer.from(await response.arrayBuffer());
const data: Snapshot = JSON.parse(bytes.toString("utf8"));
assert.equal(data.id, id);
assert(bytes.equals(await readFile(new URL("../public/consensus/" + id + ".json", import.meta.url))), "Archive bytes differ");
const day = data.signals.find(s => s.id.startsWith("morning-tape-"))?.metrics[0].date;
assert(day, "No morning observations in this issue");
const { rows: inputs, missing } = earlyTradingRows(data.signals, day);
const funds = inputs.map(r => r.fund);
assert(funds.length > 0);
assert.equal(data.signals.some(s => s.id === "morning-tape-MARKET"), missing.length === 0);
if (id === partial) {
  assert.equal(createHash("sha256").update(bytes).digest("hex"),
    "202ac796c3c013919a0dfa64dac361641302cb31706e64cbb3d4ac07197eea8f");
  assert.deepEqual(funds, ["SPY", "QQQ", "IWM", "TLT"]);
  assert.deepEqual(missing, ["DIA"]);
}
const distributions = data.morningDistributions ?? [];
const browser = await chromium.launch({ channel: "chrome", headless: true, timeout: 180000 });
try {
  const page = await browser.newPage({ serviceWorkers: "block", reducedMotion: "reduce" });
  let errors = 0, external = 0, layouts = 0;
  page.on("pageerror", () => errors++);
  await page.route("**/*", route => {
    const target = new URL(route.request().url());
    if (target.origin === site || ["data:", "blob:", "about:"].includes(target.protocol)) return route.continue();
    external++;
    return route.abort();
  });
  page.setDefaultTimeout(60000);
  const entry = await page.goto(site + "/", { waitUntil: "domcontentloaded", timeout: 180000 });
  assert.equal(entry?.status(), 200);
  await page.waitForFunction(() => {
    const button = document.querySelector("#history-tab");
    return button && Object.keys(button).some(k => k.startsWith("__react"));
  });
  await page.getByRole("tab", { name: "History & learning" }).click();
  await page.getByRole("button", { name: /Show all \d+ editions/ }).click();
  await page.locator('button[data-edition="' + id + '"]').click();
  await page.locator('#morning-tab[aria-selected="true"]').waitFor();
  await page.getByRole("tab", { name: "Every signal" }).click();
  await page.getByRole("button", { name: "Inspect Before the bell inputs" }).click();
  const panel = page.getByRole("table", { name: "Early trading · " + dateLabel(day) });
  await panel.waitFor();
  const dialog = page.getByRole("dialog");
  const missingText = "Missing from the equity comparison · ";
  if (missing.length) assert((await dialog.innerText()).includes(missingText + missing.join(", ") + "."));
  else assert(!(await dialog.innerText()).includes(missingText));
  const cash = dialog.locator("[data-distribution]");
  async function checkCash(expected: typeof distributions) {
    assert.deepEqual(await cash.evaluateAll(rows => rows.map(row => row.getAttribute("data-distribution"))),
      expected.map(row => row.fund));
    for (const item of expected) {
      const row = dialog.locator('[data-distribution="' + item.fund + '"]');
      assert.deepEqual(await row.locator("time").evaluateAll(times => times.map(t => (t as HTMLTimeElement).dateTime)), [item.session, item.pay]);
      const gap = item.gapAfterCash;
      assert.equal(await row.locator("b").textContent(), (gap > 0 ? "+" : "") + gap.toFixed(1) + "%");
      const host = new URL((await row.locator("a").getAttribute("href"))!);
      assert.equal(host.protocol, "https:");
      assert.equal(host.hostname, ["IWM","TLT"].includes(item.fund) ? "www.ishares.com"
        : item.fund === "QQQ" ? "www.invesco.com" : "www.ssga.com");
      assert(!(await row.innerText()).includes(item.sha256));
    }
  }
  await checkCash(distributions);
  assert.match(await dialog.innerText(), /SentiSense charts and Market History/);
  assert.match(await dialog.innerText(), /provides no financial advice/);
  assert.deepEqual(await panel.locator("tbody tr th").allTextContents(), funds);
  for (const fund of funds) {
    const row = panel.getByRole("row").filter({ hasText: fund });
    const v = data.signals.find(s => s.id === "morning-tape-" + fund)!.metrics.map(m => m.value);
    assert.deepEqual(await row.getByRole("cell").allTextContents(),
      v.slice(0, 2).map(s => (s > 0 ? "+" : "") + s.toFixed(1) + "%").concat(v[2].toFixed(1) + "%", v[3] + "%"));
  }
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 375, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 850 });
    for (const theme of ["dark", "light"]) {
      await page.evaluate(t => document.documentElement.setAttribute("data-theme", t), theme);
      await panel.scrollIntoViewIfNeeded();
      assert(await panel.evaluate(el => {
        const rect = el.getBoundingClientRect();
        return rect.left >= 0 && rect.right <= innerWidth &&
          [el, el.parentElement!, el.closest("dialog")!, ...el.querySelectorAll("td,th")].every(n =>
            n.scrollWidth <= n.clientWidth + 1);
      }), width + "px " + theme);
      assert(await cash.evaluateAll(notes => notes.every(el => el.scrollWidth <= el.clientWidth + 1)));
      layouts++;
    }
  }
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  for (const row of distributions) {
    await page.getByRole("group", {name:"Instrument", exact:true}).getByRole("button", {name:row.fund, exact:true}).click();
    await page.getByRole("button", { name: "Inspect Before the bell inputs" }).click();
    await dialog.waitFor();
    await checkCash([row]);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
  }
  assert.equal(errors, 0);
  assert.equal(external, 0);
  console.log(JSON.stringify({ site, id, funds, missing, distributions: distributions.map(row=>row.fund), layouts, errors, external }));
} finally { await browser.close(); }
