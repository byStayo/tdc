/** Read the partial session from history, including after the latest edition changes. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chromium } from "playwright-core";
import type { Snapshot } from "../lib/consensus/types.ts";

const args = process.argv.slice(2);
assert(args.length === 1 && ["--live", "--local"].includes(args[0]), "Choose --live or --local");
const site = args[0] === "--live" ? "https://thedailyconsensus.com" : "http://127.0.0.1:3107";
const id = "2026-12-14T13-27-52-107Z";
const url = site + "/consensus/" + id + ".json";
const response = await fetch(url);
assert.equal(response.status, 200);
const bytes = Buffer.from(await response.arrayBuffer());
const data: Snapshot = JSON.parse(bytes.toString("utf8"));
assert.equal(createHash("sha256").update(bytes).digest("hex"),
  "202ac796c3c013919a0dfa64dac361641302cb31706e64cbb3d4ac07197eea8f");
const funds = ["SPY", "QQQ", "IWM", "TLT"];
assert(!data.signals.some(s => s.id === "morning-tape-MARKET" || s.id === "morning-tape-DIA"));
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
  const panel = page.getByRole("table", { name: /Early trading · Dec 14, 2026/ });
  await panel.waitFor();
  const dialog = page.getByRole("dialog");
  assert.match(await dialog.innerText(), /Missing from the equity comparison · DIA\./);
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
      layouts++;
    }
  }
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.equal(errors, 0);
  assert.equal(external, 0);
  console.log(JSON.stringify({ site, id, funds, missing: ["DIA"], layouts, errors, external }));
} finally { await browser.close(); }
