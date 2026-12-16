/** Opt-in mobile startup checks. Only delay scripts in this isolated browser. */
import assert from "node:assert/strict";
import { chromium, webkit, type Page } from "playwright-core";
import { publishedSnapshot } from "../lib/consensus/published-snapshot.ts";
import { publishedMoves } from "../lib/published-moves.ts";

const expectedRows=publishedMoves(publishedSnapshot());
const premarket=!!expectedRows[0]?.hourly;

const [target, engine, ...extra] = process.argv.slice(2);
if (!["--local", "--live"].includes(target) || !["webkit", "chrome"].includes(engine) || extra.length) {
  throw Error("Choose --local or --live followed by webkit or chrome");
}
const site = target === "--live" ? "https://thedailyconsensus.com" : "http://127.0.0.1:" + Number(process.env.PORT || 3107);
const browser = await (engine === "webkit" ? webkit.launch() : chromium.launch({ channel: "chrome" }));
let checked = 0;

async function check(path: string, interact: (page: Page) => Promise<void>, verify: (page: Page) => Promise<void>, delayMs = 0) {
  const page = await browser.newPage({ baseURL: site, viewport: { width: 390, height: 664 },
    isMobile: true, hasTouch: true, reducedMotion: "reduce", serviceWorkers: "block" });
  const errors: string[] = [];
  let held = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  try {
    page.setDefaultTimeout(45000);
    if (delayMs) await page.clock.install();
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/_next/**", async route => {
      if (route.request().resourceType() === "script") {
        held++;
        await gate;
      }
      await route.continue();
    });
    const response = await page.goto(path, { waitUntil: "commit" });
    assert.equal(response?.status(), 200);
    await interact(page);
    assert.ok(held > 0, "Expected to hold back the app bundle");
    assert.ok(await page.locator("button[data-reader-choice]").count() > 0);
    if (delayMs) {
      assert.equal(await page.locator("html[data-reader-wait]").count(), 1);
      await page.clock.fastForward(delayMs);
      assert.equal(await page.locator("html[data-reader-wait]").count(), 0);
    }
    release();
    await page.locator("button[data-reader-choice], html[data-reader-wait]").first().waitFor({ state: "detached" });
    await verify(page);
    assert.deepEqual(errors, []);
    checked++;
  } finally {
    release();
    await page.context().close();
  }
}

// Keep the delayed-start and Escape checks when closes are still pending.
const group= !expectedRows.length ? "Instrument" : premarket ? "Premarket hours" : "Trading days";
const field= !expectedRows.length ? "scope" : premarket ? "hour" : "days";
const selected= !expectedRows.length ? "SPY" : "5";
const choice = (page:Page, alternate:boolean) => page.getByRole("group",{name:group,exact:true})
  .getByRole("button",{name:!expectedRows.length ? "SPY" : premarket ?
    (alternate?"5–6 a.m. ET":"6–7 a.m. ET") : (alternate?"5 days":"1 day"),exact:true});
const years = (page: Page, term: number) => page.getByRole("group", { name: "Treasury maturity" })
  .getByRole("button", { name: term + " years", exact:true });
try {
  // The history tab is usable before the app bundle arrives. A partial
  // session must still expose the four individual rows in the market view.
  await check("/", page => page.getByRole("tab", { name: "History & learning" }).tap(), async page => {
    await page.locator('#history-tab[aria-selected="true"]').waitFor();
    await page.getByRole("button", { name: /Show all \d+ editions/ }).tap();
    await page.locator('button[data-edition="2026-12-14T13-27-52-107Z"]').tap();
    await page.locator('#morning-tab[aria-selected="true"]').waitFor();
    await page.getByRole("tab", { name: "Every signal" }).tap();
    await page.getByRole("button", { name: "Inspect Before the bell inputs" }).tap();
    const dialog=page.getByRole("dialog");
    const table=dialog.getByRole("table", {name:/Early trading · Dec 14, 2026/});
    await table.waitFor();
    assert.deepEqual(await table.locator("tbody tr th").allTextContents(), ["SPY","QQQ","IWM","TLT"]);
    assert.match(await dialog.innerText(), /Missing from the equity comparison · DIA\./);
    const scrollState=()=>page.evaluate(()=>getComputedStyle(document.documentElement).overflowY);
    assert.equal(await scrollState(),"hidden");
    await page.keyboard.press("Escape");
    await dialog.waitFor({state:"hidden"});
    assert.notEqual(await scrollState(),"hidden");
  });

  const defaultState="[aria-pressed="+(expectedRows.length?"true":"false")+"]";
  await check("/", page => choice(page,true).tap(), async page => {
    await choice(page,true).and(page.locator('[aria-pressed=true]')).waitFor();
    assert.equal(new URL(page.url()).searchParams.get(field), selected);
    await choice(page,false).tap();
    await choice(page,false).and(page.locator(defaultState)).waitFor();
    assert.equal(new URL(page.url()).searchParams.has(field), false);
  }, 13000);
  await check("/", async page => {
    await choice(page,true).tap();
    await page.keyboard.press("Escape");
  }, async page => {
    assert.equal(await choice(page,false).getAttribute("aria-pressed"), expectedRows.length?"true":"false");
    assert.equal(new URL(page.url()).searchParams.has(field), false);
  });
  await check("/research-desk", async page => {
    await years(page, 2).tap();
    await years(page, 30).tap();
  }, async page => {
    await page.getByRole("img", { name: /^30-year yield/ }).waitFor();
    assert.equal(await years(page, 30).getAttribute("aria-pressed"), "true");
  });
  await check("/research-desk?section=market", page => page.locator("#ticker-search").fill("QQQ"), async page => {
    assert.equal(await page.locator("#ticker-search").inputValue(), "QQQ");
  });
  for (const entry of ["/research", "/research-desk?section=archive"]) {
    await check(entry, page => page.getByRole("searchbox", { name: "Search the archive" }).fill("Tensions Rising"), async page => {
      const result = page.locator("#archive-results article").filter({ hasText: "Tensions Rising" });
      await page.waitForURL(url => url.pathname === "/research" && url.searchParams.get("q") === "Tensions Rising");
      await result.waitFor();
      assert.equal(await page.locator("#archive-results article").count(), 1);
      await result.locator("h3").tap();
      const back = page.getByRole("link", { name: "Back to results" });
      await back.waitFor();
      assert.equal(new URL(page.url()).search, "");
      await back.tap();
      await result.waitFor();
      assert.equal(await page.getByRole("searchbox", { name: "Search the archive" }).inputValue(), "Tensions Rising");
      assert.equal(await page.locator("#archive-results article").count(), 1);
    });
  }
  await check("/roadmap", async page => {
    await page.getByLabel("Market or ETF", { exact: true }).selectOption("QQQ");
  }, async page => {
    await page.waitForURL(url => url.searchParams.get("scope") === "QQQ", { waitUntil: "commit" });
    assert.equal(await page.getByLabel("Market or ETF", { exact: true }).inputValue(), "QQQ");
  });
  console.log(JSON.stringify({ site, engine, version: browser.version(), checked }));
} finally {
  await browser.close();
}
