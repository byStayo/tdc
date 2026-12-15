/** Read only the fixed prelaunch control after verifying a sealed feature panel. */
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { durableJSON } from "../lib/publication-storage.ts";
import { newYorkTimestamp } from "../lib/consensus/time.ts";
import { extendedResearchSession, extendedResearchSessions } from "../lib/consensus/extended-research-calendar.ts";
import type { TrainingRow } from "../lib/consensus/learning.ts";
import { alpha, evaluateAddition } from "./evaluate-historical-addition.ts";
import { prelaunchPrices } from "../lib/consensus/prelaunch-domestic-prices.ts";
import { RANGE_FUNDS, type RangeFund } from "../lib/consensus/regular-session-range.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";
import { priceFeatures } from "./research-page-attention.ts";
import { digest } from "../lib/consensus/history.ts";
import { earningsPanel, full, method, policy, check, web, directory as folder, readPairs } from "./earnings-pair-window.ts";

const path = fileURLToPath(import.meta.url);
const panelPin = "6ae76767a65130d6e85fc5e757d38b80c6ea9cf64898f3da4a7340750aedc4cc";
type Panel = ReturnType<typeof earningsPanel>;
type Bar = Awaited<ReturnType<typeof prelaunchPrices>>[number]["prices"][number];

async function writeOrCheck(name: string, content: unknown, write: boolean) {
  const file = join(folder, name + ".json");
  const existing = await readResearchReceipt<unknown>(file);
  if (existing === null && write) await durableJSON(file, content, true);
  else check(existing !== null && isDeepStrictEqual(existing, content), "different or missing " + name);
}

export function earningsTestInputs(fund: RangeFund, panel: Panel["rows"], bars: Bar[]): TrainingRow[] {
  const prices = new Map(bars.map(b => [b.session,b]));
  check(RANGE_FUNDS.includes(fund) && prices.size === bars.length, "unique bars");
  function lookup(date: string) {
    const s = extendedResearchSession(date), bar = prices.get(date);
    check(s && bar && bar.openAt === s.openAt && bar.closeAt === s.closeAt &&
      [bar.open,bar.close].every(v => Number.isFinite(v) && v > 0), "price clock");
    return bar;
  }
  return panel.map(({target,from,through,at,firms,profit,sales}, j) => {
    const i = full.indexOf(target), dates=extendedResearchSessions(from,target);
    check(i >= 5 && full[i] === target && (!j || target > panel[j-1].target) && target <= "2026-10-01" &&
      at === newYorkTimestamp(target.replaceAll("-", "")+"T080000") && dates.length===6 && dates[0]===from && dates[4]===through && dates[5]===target &&
      [firms,profit,sales].every(Number.isSafeInteger) && firms>=3 && Math.max(Math.abs(sales),Math.abs(profit))<=firms, "target dates and issuers");
    const weight = (fund==="TLT" ? -1 : 1)/firms;
    const prior = full.slice(i-5, i).map(lookup), day = lookup(target);
    check(prior[4].closeAt < at && at < day.openAt, "time order");
    return { id:fund+"/"+target, engineVersion:method, issuedAt:at, labelKnownAt:day.closeAt,
      features:[...priceFeatures(prior), weight*profit, weight*sales],
      up:day.close > day.open ? 1 : 0 };
  });
}

async function main() {
  const args = process.argv.slice(2);
  check(args.length === 0 || args.length === 1 && ["--prepare","--seal"].includes(args[0]), "mode");
  const panel = earningsPanel(await readPairs());
  const input = digest(panel);
  if (args[0] === "--prepare") {
    console.log(JSON.stringify({ input, statements:panel.statements, compared:panel.compared, dates:panel.rows.length, excluded:panel.reasons }));
    // Only the independently inspected packet can enter the price join.
    check(input === panelPin, "input not confirmed");
    await writeOrCheck("features", panel, true);
    return;
  }
  check(input === panelPin, "pinned panel differs");
  await writeOrCheck("features", panel, false);
  const history = await prelaunchPrices(web);
  check(history.length === 5 && history.every((h,i) => h.fund === RANGE_FUNDS[i]), "control funds");
  const results = history.map(({fund, prices}) => {
    const rows = earningsTestInputs(fund,panel.rows,prices);
    const test = new Set(panel.rows.slice(Math.floor(0.8*rows.length)).map(r => r.target));
    const ties = prices.filter(p => test.has(p.session) && p.close === p.open).length;
    return {...evaluateAddition(rows,fund,method),ties};
  });
  const report = { method, policy, input, prices:history.map(b => b.hash), alpha,
    results, forwardCredit:0, promotion:false };
  await writeOrCheck("result", report, args[0] === "--seal");
  console.log(JSON.stringify({ method, counts:results[0].counts, credit:0, digest:digest(report),
    results:results.map(r => [r.fund, r.correct, r.controls[0].correct, r.brier, r.controls[0].brier, r.replicate]) }));
}
if (process.argv[1] && resolve(process.argv[1]) === path) await main();
