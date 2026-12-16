/** Replayable research only. The weekday job never opens a browser. */
import { createHash } from "node:crypto";
import { lstat, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { durableDirectory, durableJSON } from "../lib/publication-storage.ts";
import { retainedTradingCommodity } from "../lib/consensus/trading-commodity.ts";
import { RANGE_FUNDS } from "../lib/consensus/regular-session-range.ts";
import { newYorkDate } from "../lib/consensus/time.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const now = () => new Date().toISOString();
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const home = join(root, ".consensus/private-trading-commodity");
const [mode, ...funds] = process.argv.slice(2);
const daily = mode === "daily", extended = mode === "extended";
const date = extended ? "2026-12-15" : "2026-12-14", through = extended ? "2026-12-14" : "2026-12-11";
const plan = extended ? "scripts/trading-commodity-extended.json" : "scripts/trading-commodity-files.json";
const scope = extended ? "e759bb2add8b5ee081cf8a19c93126a04eeb5c32d30c5e738195b6f5bae9f0d9" :
  "f1d65df86087f1c6cd29b44370093d1acb66023d1ba47326e10328b4481f1ad2";
if ((!daily && !extended && mode !== "intraday") || !funds.length || funds.length > 3 || new Set(funds).size !== funds.length ||
  !funds.every(f => RANGE_FUNDS.some(symbol => symbol === f)))
  throw Error("Expected daily, intraday or extended and one to three different eligible ETF symbols");
const folder = join(home, mode + "-" + date);
const release = await acquirePublicationLock(root, "browser-file-comparison");
let failure;
async function checkDirectory(directory: string) {
  const stat = await lstat(directory);
  if (!stat.isDirectory() || stat.mode & 0o077) throw Error("Private directory required");
}
async function budget() {
  if (newYorkDate(now()) !== date || sha(await readFile(join(root, plan))) !== scope)
    throw Error("Expected the original research scope and date");
  // Recheck provider policy pins, the complete calendar and all five pages.
  await retainedTradingCommodity(root, through);
  await durableDirectory(folder, 0o700);
  let used = 0;
  for (const name of await readdir(home)) {
    if (!/^(?:(?:intraday|daily|extended)-)?\d{4}-\d\d-\d\d$/.test(name)) continue;
    const dir = join(home, name);
    await checkDirectory(dir);
    for (const file of await readdir(dir)) {
      if (!file.endsWith(".attempt")) continue;
      const stat = await lstat(join(dir, file));
      if (!stat.isFile() || stat.mode & 0o077 || stat.size > 64) throw Error("Invalid attempt");
      const stamp = Date.parse(await readFile(join(dir, file), "utf8"));
      if (!Number.isFinite(stamp) || Date.now() - stamp < 12 * 60_000)
        throw Error("The download collection needs a longer break");
      if (Date.now() - stamp < 86_400_000) used += /^[a-z]/.test(name) ? 2 : 1;
    }
  }
  if (used + funds.length * 2 > 60) throw Error("Download limit reached");
  const existing = await readdir(folder);
  if (existing.some(file => funds.some(f => file.startsWith(f + ".")))) throw Error("Already attempted");
}
try {
  await budget();
  const browser = await chromium.launch({ channel: "chrome", headless: false, timeout: 90000 });
  try {
    const page = await browser.newPage({ acceptDownloads: true });
    for (const fund of funds) {
      const url = "https://trading-commodity.com/download/" + fund.toLowerCase() + "/";
      const stamp = now();
      if (newYorkDate(stamp) !== date) throw Error("Date changed");
      const prefix = join(folder, fund);
      await writeFile(prefix + ".attempt", stamp, { flag: "wx", mode: 0o600 });
      const response = await page.goto(url, { timeout: 45000, waitUntil: "domcontentloaded" });
      if (response?.status() !== 200 || page.url() !== url) throw Error("Download page unavailable for " + fund + " (" + (response?.status() ?? "no response") +
        (page.url() === url ? "" : ", destination changed") + ")");
      const button = page.locator('button.dl-go[data-dl=' + (daily ? "daily" : "intra") + '][data-id="' + fund + '"]');
      if (!daily) {
        await page.locator("select[data-tf]").selectOption({ value: "1m" }, { timeout: 8000 });
        await page.locator("select[data-days]").selectOption({ value: "30" }, { timeout: 8000 });
        const box = page.locator("input[data-ext]");
        if (await box.isChecked()) throw Error("Unexpected extended session setting");
        if (extended) await box.check({ timeout: 8000 });
        if (await box.isChecked() !== extended || await page.locator("select[data-tf]").inputValue() !== "1m" ||
            await page.locator("select[data-days]").inputValue() !== "30") throw Error("Unexpected interval");
      } else if (await button.getAttribute("data-adj") !== "0") throw Error("Unexpected adjustment setting");
      const waiting = page.waitForEvent("download", { timeout: 90000 }).catch(() => null);
      await button.click({ timeout: 9000 });
      const download = await waiting;
      if (!download || await download.failure()) throw Error("Download not available");
      const location = await download.path();
      if (!location || (await lstat(location)).size > 9_000_000) throw Error("Invalid download size");
      const bytes = await readFile(location);
      const file = download.suggestedFilename();
      if (bytes.length < 1000 || !bytes.toString("utf8", 0, 100).toLowerCase().includes("volume") ||
        !/^[a-zA-Z0-9._-]{1,120}\.csv$/.test(file)) throw Error("Invalid file type");
      const meta = {
        fund, stamp, url, file, timeframe: daily ? "1d" : "1m", days: daily ? null : 30, extended,
        retrieved: now(), bytes: bytes.length, sha256: sha(bytes)
      };
      await writeFile(prefix + ".csv", bytes, { flag: "wx", mode: 0o600 });
      await durableJSON(prefix + ".json", meta, true);
      await download.delete();
      console.log(JSON.stringify({ fund, mode, bytes: bytes.length, sha256: meta.sha256 }));
    }
  } finally { await browser.close(); }
} catch (error) {
  failure = { error };
  throw error;
} finally { await finishPublicationLock(release, failure); }
