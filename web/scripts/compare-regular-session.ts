import { measuredSentiSense } from "../lib/consensus/sentisense-usage.ts";
import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { compareRegularSession, readTltMomentum, verifyTltMomentum } from "../lib/consensus/momentum-source.ts";
import { collectTltControl, readClosingChart } from "../lib/consensus/morning-tape-source.ts";
import { loadMarketHistoryRanges } from "../lib/consensus/market-history-ranges.ts";
import { CHART_PREFIX } from "../lib/consensus/regular-chart-labels.ts";
import { readChartEvidence } from "../lib/consensus/regular-chart-source.ts";
import { priorRegularDay } from "../lib/consensus/regular-daily-delivery.ts";
import { RANGE_FUNDS } from "../lib/consensus/regular-session-range.ts";
import { validateSourceCitation } from "../lib/consensus/source-citation.ts";
import { validateTltMomentum } from "../lib/consensus/tlt-momentum.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
if (args.length > 1 || (args.length && args[0] !== "--free-only")) throw Error("Expected [--free-only]");
const release = await acquirePublicationLock(root, "regular-session-comparison");
let failure;
try {
  const access = args.length ? await collectTltControl(root, measuredSentiSense(root).receive).catch(() => "review") : "offline";
  const cutoff = new Date().toISOString(), session = priorRegularDay(cutoff);
  const charts = await readChartEvidence(root, cutoff);
  const comparisons = [];
  for (const fund of RANGE_FUNDS) {
    const proof = charts.find(c => c.signal.id === CHART_PREFIX + fund);
    if (!proof) { comparisons.push({ fund, status: "missing_primary" }); continue; }
    try {
      const control = await readClosingChart(root, fund, cutoff);
      if (!control) { comparisons.push({ fund, status: "missing_control" }); continue; }
      const result = compareRegularSession(proof, control, cutoff);
      comparisons.push({
        fund, status: "matched", intervals: 26,
        openDifferenceBps: +result.openDifferenceBps.toFixed(3), highLowClose: "exact",
        firstHourHighLowClose: "exact", firstHourMoveAgrees: result.firstHourMoveAgrees,
        cashDates: result.cashDates
      });
    } catch { comparisons.push({ fund, status: "needs_review" }); }
  }
  const regularSessionRanges = await loadMarketHistoryRanges(root, cutoff);
  const tlt = await readTltMomentum(root, charts, regularSessionRanges, cutoff).catch(() => null);
  if (tlt) {
    const signals = [...charts.map(c => c.signal), tlt];
    validateSourceCitation(tlt.source.url);
    validateTltMomentum({ cutoff, signals, regularSessionRanges });
    await verifyTltMomentum(root, signals, charts, regularSessionRanges, cutoff);
  }
  const matched = comparisons.filter(r => r.status === "matched").length;
  console.log(JSON.stringify({
    session, checkedAt: cutoff, access, comparisons, matched, tltTechnical: !!tlt,
    outcomeRowsAdded: 0
  }));
  if (matched !== RANGE_FUNDS.length || !tlt) process.exitCode = 2;
} catch {
  failure = { error: new Error("Regular-session comparison failed. Check chart, range and distribution originals.") };
  throw failure.error;
} finally { await finishPublicationLock(release, failure); }
