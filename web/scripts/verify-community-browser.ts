/** Opt-in check against the actual site. No cookies, account, source fields or screenshot are saved. */
import assert from "node:assert/strict";
import { chromium, type Page } from "playwright-core";
import { INSTRUMENTS, type Instrument } from "../lib/consensus/types.ts";
import { instrumentReport } from "../lib/instrument-reports.ts";
import { hostedSources, fundChannels, hostedQuery, sentimentSandbox, type Channel } from "../lib/hosted-sentiment.ts";

const args = process.argv.slice(2);
if (args.length !== 1 || !["--live", "--local"].includes(args[0]))
  throw Error("Choose --live for production or --local for the loopback development site");
const endpoint = args[0] === "--live" ? "https://thedailyconsensus.com" : "http://127.0.0.1:3107";

async function exercise(page: Page) {
  const types: string[] = [];
  const deliveries: number[] = [];
  const responses: Promise<Record<string, string>>[] = [];
  let unexpected = 0, errors = 0, referrers = 0;
  page.setDefaultTimeout(60000);
  page.on("pageerror", () => errors++);
  page.on("response", r => {
    if (new URL(r.url()).origin === "https://adanos.com") deliveries.push(r.status());
    if (r.url().startsWith(endpoint + "/widgets/sentiment?")) responses.push(r.allHeaders());
  });
  await page.route("**/*", route => {
    const request = route.request();
    const u = new URL(request.url());
    if (u.origin === endpoint || ["data:", "blob:", "about:"].includes(u.protocol)) return route.continue();
    if (u.origin === "https://adanos.com") {
      types.push(request.resourceType());
      if (request.headers().referer) referrers++;
      return route.continue();
    }
    unexpected++;
    return route.abort();
  });

  const nav = page.getByRole("navigation", { name: "Community coverage" });
  const region = page.getByRole("region", { name: "Adanos sentiment" });
  const frame = region.locator("iframe");
  const entry = await page.goto(endpoint + "/community", { waitUntil: "domcontentloaded", timeout: 180000 });
  assert.equal(entry?.status(), 200);
  const policy = entry.headers()["content-security-policy"];
  assert(policy.includes("frame-src 'self'") && !policy.includes("adanos.com"));
  await page.getByRole("region", { name: "Bluesky market-discussion sample" }).waitFor();
  await page.waitForFunction(() => !document.querySelector("main")?.textContent?.includes("Checking the latest saved sample…"));
  assert.equal(types.length, 0);
  let count = 0;

  async function chooseFund(id: Instrument) {
    const label = id === "MARKET" ? "Market" : id + " " + instrumentReport(id)!.name;
    const fund = nav.getByRole("link", { name: label, exact: true });
    assert.equal(await fund.count(), 1, "Missing fund link for " + label);
    await fund.press("Enter");
    await page.waitForFunction(s => document.querySelector('nav[aria-label="Community coverage"] a[aria-current="page"]')?.getAttribute("data-market") === s, id);
    assert.equal(await frame.count(), 0);
    assert.equal(await page.getByRole("link", { name: "Follow signal testing" }).getAttribute("href"),
      "/roadmap?scope=" + id + "&horizon=daily");
    assert.equal(types.length, count * 2, "Selection alone must not contact the provider");
  }

  async function view(fund: Instrument, channel: Channel) {
    const name = channel === "market" ? "View market gauge" : hostedSources[channel].label;
    const btn = region.getByRole("button", { name, exact: true });
    const theme = count % 2 ? "light" : "dark";
    if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) {
      await page.locator('header summary[aria-label="More pages and settings"]').click();
      await page.getByRole("button", { name: "Switch to " + theme + " theme" }).click();
      await page.keyboard.press("Escape");
      await page.waitForFunction(value => document.documentElement.dataset.theme === value, theme);
    }
    assert.equal(types.length, count * 2);
    await btn.press("Enter");
    await region.locator('iframe[aria-hidden="false"]').waitFor();
    const child = await (await frame.elementHandle()).contentFrame();
    assert(child);
    const headers = await responses[count];
    assert.equal(headers["referrer-policy"], "no-referrer");
    assert.equal(headers["x-frame-options"], "SAMEORIGIN");
    assert(headers["content-security-policy"].includes("sandbox " + sentimentSandbox));
    assert.equal(await frame.getAttribute("sandbox"), sentimentSandbox);
    assert.equal(await frame.evaluate(el => (el as HTMLIFrameElement).contentDocument === null), true);
    assert.equal(child.url(), endpoint + "/widgets/sentiment?" + hostedQuery({ fund, channel, theme }));
    // Only verify the outer layout and network deliveries. Leave source content inside the widget.
    const close = region.getByRole("button", { name: "Close view" });
    for (const width of [320, 390, 881, 1280]) {
      await page.setViewportSize({ width, height: 905 });
      await frame.scrollIntoViewIfNeeded();
      await child.waitForFunction(() => {
        const height = Math.ceil(document.body.getBoundingClientRect().height);
        return height > 200 && document.body.scrollWidth <= innerWidth && Math.abs(innerHeight - height) < 2;
      }, null, { timeout: 20000, polling: 150 });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const box = await close.boundingBox(), embed = await frame.boundingBox();
      assert(box && embed && box.height >= 44 && box.x >= 0 && box.x + box.width <= width);
      assert(box.y + box.height <= embed.y, "The exit control must stay above the changing content");
    }
    assert.deepEqual(types.slice(count * 2), ["script", "fetch"]);
    assert.deepEqual(deliveries.slice(count * 2), [200, 200]);
    assert.equal(referrers, 0);
    // A compositor can still target the former iframe rectangle after a
    // resize even once elementFromPoint sees the new layout. Wait for a real
    // hover on the exit control before dispatching exactly one native click.
    await close.evaluate(button => button.scrollIntoView({ block: "center", behavior: "instant" }));
    const end = Date.now() + 20000;
    while (true) {
      await close.hover();
      const ready = await close.evaluate(async button => {
        const before = button.getBoundingClientRect();
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        const box = button.getBoundingClientRect();
        const target = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return before.x === box.x && before.y === box.y && button.matches(":hover") && button.contains(target);
      });
      if (ready) break;
      assert(Date.now() < end, "The pointer did not reach the exit control after resizing");
      await page.mouse.move(2, 2);
    }
    await close.click();
    await frame.waitFor({ state: "detached" });
    assert(await btn.evaluate(el => el === document.activeElement));
    count++;
  }

  for (const fund of INSTRUMENTS) {
    if (fund === "MARKET") await view(fund, "market");
    else {
      await chooseFund(fund);
      for (const channel of fundChannels) await view(fund, channel);
    }
  }
  await chooseFund("MARKET");
  const bad = await page.request.get(endpoint + "/widgets/sentiment?fund=VTI&channel=x&theme=dark");
  assert.equal(bad.status(), 400);
  assert.equal(count, 21);
  assert.equal(responses.length, count);
  assert.equal(unexpected, 0);
  assert.equal(errors, 0);
  console.log(JSON.stringify({ site: endpoint, views: count, layouts: count * 4, referrers, unexpected, errors }));
}

const browser = await chromium.launch({ channel: "chrome", headless: true, timeout: 180000 });
try {
  await exercise(await browser.newPage({ serviceWorkers: "block", reducedMotion: "reduce", viewport: { width: 1280, height: 905 } }));
} finally { await browser.close(); }
