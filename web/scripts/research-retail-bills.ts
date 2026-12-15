/** Read only the fixed prelaunch control after verifying a sealed feature panel. */
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { durableJSON } from "../lib/publication-storage.ts";
import { newYorkTimestamp } from "../lib/consensus/time.ts";
import { extendedResearchSession, extendedResearchSessions } from "../lib/consensus/extended-research-calendar.ts";
import { predict, type TrainingRow } from "../lib/consensus/learning.ts";
import { pairedLossEvidence } from "../lib/consensus/learning-audit.ts";
import { prelaunchPrices } from "../lib/consensus/prelaunch-domestic-prices.ts";
import { RANGE_FUNDS, type RangeFund } from "../lib/consensus/regular-session-range.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";
import { fitPageModel, priceFeatures } from "./research-page-attention.ts";
import { digest, folder, method, policy, readBills, requireBill as check, web } from "./treasury-bill-sources.ts";
import { billPanel, full } from "./treasury-bill-window.ts";

const path = fileURLToPath(import.meta.url);
const panelPin = "157d3b7ce6eda7a00962f61cf4965a0d7720d2ea53c020e69030a163d17148d8";
const alpha = 0.01 / 405;
type Panel = ReturnType<typeof billPanel>;
type Bar = Awaited<ReturnType<typeof prelaunchPrices>>[number]["prices"][number];

async function writeOrCheck(name: string, content: unknown, write: boolean) {
  const file = join(folder, name + ".json");
  const existing = await readResearchReceipt<unknown>(file);
  if (existing === null && write) await durableJSON(file, content, true);
  else check(existing !== null && isDeepStrictEqual(existing, content), "different or missing " + name);
}

export function billTestInputs(fund: RangeFund, panel: Panel["rows"], bars: Bar[]): TrainingRow[] {
  const prices = new Map(bars.map(b => [b.session,b]));
  check(RANGE_FUNDS.includes(fund) && prices.size === bars.length, "unique bars");
  function lookup(date: string) {
    const s = extendedResearchSession(date), bar = prices.get(date);
    check(s && bar && bar.openAt === s.openAt && bar.closeAt === s.closeAt &&
      [bar.open,bar.close].every(v => Number.isFinite(v) && v > 0), "price clock");
    return bar;
  }
  return panel.map(({target,date,at,supply,participation}, j) => {
    const i = full.indexOf(target);
    check(i >= 5 && full[i-1] === date && (!j || target > panel[j-1].target) && target <= "2026-10-01" &&
      at === newYorkTimestamp(target.replaceAll("-", "")+"T080000") && extendedResearchSessions(date,target).length === 2 &&
      [supply,participation].every(Number.isFinite), "target dates");
    const prior = full.slice(i-5, i).map(lookup), day = lookup(target);
    check(prior[4].closeAt < at && at < day.openAt, "time order");
    return { id:fund+"/"+target, engineVersion:method, issuedAt:at, labelKnownAt:day.closeAt,
      features:[...priceFeatures(prior), supply, fund === "TLT" ? participation : -participation],
      up:day.close > day.open ? 1 : 0 };
  });
}

function evaluate(rows: TrainingRow[], fund: RangeFund) {
  const withRetail = fitPageModel(rows);
  const without = fitPageModel(rows.map(r => ({...r, features:r.features.slice(0,4)})));
  const { train, validation, test } = withRetail;
  check(train.length >= 300 && validation.length >= 100 && test.length >= 100, "minimum sample sizes");
  const prevalence = train.reduce((n,r) => n + r.up, 0) / train.length;
  const forecasts = test.map((r,i) => {
    const b = without.test[i];
    check(b.id === r.id && b.up === r.up, "reference pairing");
    return { id:r.id, up:r.up, candidate:predict(withRetail.model, r.features), base:predict(without.model,b.features),
      prevalence, coin:0.5 };
  });
  type Key = "candidate" | "base" | "prevalence" | "coin";
  const correct = (k:Key) => forecasts.filter(r => Number(r[k] > 0.5) === r.up).length;
  const brier = (k:Key) => forecasts.reduce((n,r) => n + (r[k]-r.up)**2, 0) / forecasts.length;
  const controls = (["base","prevalence","coin"] as const).map(k => ({
    k, correct:correct(k), brier:brier(k),
    ...pairedLossEvidence(forecasts.map(r => (r[k]-r.up)**2 - (r.candidate-r.up)**2), method+":"+fund+":"+k, alpha)
  }));
  const coefficient = withRetail.model.weights[4];
  const replicate = coefficient > 0 && controls.every(c => c.meanImprovement > 0.01 && c.interval95[0] > 0 && c.pValue <= alpha);
  return { fund, counts:[train.length,validation.length,test.length], start:test[0].issuedAt, end:test.at(-1)!.issuedAt,
    penalty:[withRetail.model.regularization,without.model.regularization], coefficient,
    up:test.reduce((n,r) => n + r.up, 0), correct:correct("candidate"), brier:brier("candidate"), controls,
    forecasts:digest(forecasts.map(r => [r.id,r.up, r.candidate.toFixed(9),r.base.toFixed(9)])), replicate };
}

async function main() {
  const args = process.argv.slice(2);
  check(args.length === 0 || args.length === 1 && ["--prepare","--seal"].includes(args[0]), "mode");
  const panel = billPanel(await readBills());
  const input = digest(panel);
  if (args[0] === "--prepare") {
    console.log(JSON.stringify({ input, xml:panel.xml, pairs:panel.rows.length, excluded:panel.reasons }));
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
    const rows = billTestInputs(fund,panel.rows,prices);
    const test = new Set(panel.rows.slice(Math.floor(0.8*rows.length)).map(r => r.target));
    const ties = prices.filter(p => test.has(p.session) && p.close === p.open).length;
    return {...evaluate(rows,fund),ties};
  });
  const report = { method, policy, input, prices:history.map(b => b.hash), alpha,
    results, forwardCredit:0, promotion:false };
  await writeOrCheck("result", report, args[0] === "--seal");
  console.log(JSON.stringify({ method, counts:results[0].counts, credit:0, digest:digest(report),
    results:results.map(r => [r.fund, r.correct, r.controls[0].correct, r.brier, r.controls[0].brier, r.replicate]) }));
}
if (process.argv[1] && resolve(process.argv[1]) === path) await main();
