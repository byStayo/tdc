/** Opt-in mobile startup checks. Only delay scripts in this isolated browser. */
import assert from "node:assert/strict";
import { chromium, webkit, type Page } from "playwright-core";

const [target, engine, ...extra] = process.argv.slice(2);
if (!["--local", "--live"].includes(target) || !["webkit", "chrome"].includes(engine) || extra.length) {
  throw Error("Choose --local or --live followed by webkit or chrome");
}
const site = target === "--live" ? "https://thedailyconsensus.com" : "http://127.0.0.1:" + Number(process.env.PORT || 3107);
const browser = await (engine === "webkit" ? webkit.launch() : chromium.launch({ channel: "chrome" }));
let checked = 0;

async function check(path: string, interact: (page: Page) => Promise<void>, verify: (page: Page) => Promise<void>) {
  const page = await browser.newPage({ baseURL: site, viewport: { width: 390, height: 664 },
    isMobile: true, hasTouch: true, reducedMotion: "reduce", serviceWorkers: "block" });
  const errors: string[] = [];
  let held = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  try {
    page.setDefaultTimeout(45000);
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

const days = (page: Page, period: number) => page.getByRole("button", { name: new RegExp("^" + period + "D ") });
try {
  await check("/", page => days(page, 5).tap(), async page => {
    await page.locator('button[aria-label^="5D"][aria-pressed=true]').waitFor();
    assert.equal(new URL(page.url()).searchParams.get("days"), "5");
    await days(page, 1).tap();
    await page.locator('button[aria-label^="1D"][aria-pressed=true]').waitFor();
  });
  await check("/", async page => {
    await days(page, 5).tap();
    await page.keyboard.press("Escape");
  }, async page => {
    assert.equal(await days(page, 1).getAttribute("aria-pressed"), "true");
    assert.equal(new URL(page.url()).searchParams.has("days"), false);
  });
  await check("/research-desk", async page => {
    await page.getByRole("button", { name: /^2Y / }).tap();
    await page.getByRole("button", { name: /^30Y / }).tap();
  }, async page => {
    await page.getByRole("img", { name: /^30-year yield/ }).waitFor();
    assert.equal(await page.getByRole("button", { name: /^30Y / }).getAttribute("aria-pressed"), "true");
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
