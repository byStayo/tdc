import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";
import { STUDY_CONTRACTS, STUDY_ETFS } from "./cftc-release-clocks.ts";
import { exposures, hedgeFolder, hedgeReading, hedgeSources, type HedgePanel } from "./hedge-sources.ts";
import { checkHedgePanel, frozenPanel } from "./hedge-study.ts";
import { digest } from "./history.ts";
import { readResearchReceipt } from "./research-price-capture.ts";

export const optionMoveMethod = "prelaunch-cftc-options-change-v1";
export function exposureSign(delta: number) {
  if (!Number.isSafeInteger(delta)) throw Error("Invalid option change");
  return Math.abs(delta) <= 2 ? 0 : delta > 0 ? 1 : -1;
}

// Reconcile the unscaled changes to the frozen, independently printed
// levels before opening the separate, sealed price history.
export async function optionMoveInputs(root: string) {
  const panel = await readResearchReceipt<HedgePanel>(join(root, hedgeFolder, "inputs.json"));
  if (!panel) throw Error("No frozen comparison available");
  checkHedgePanel(panel);
  const { files, rows } = await hedgeSources(root);
  if (!isDeepStrictEqual(files, panel.manifest.files)) throw Error("Changed CFTC originals");
  const index = new Map<string,ReturnType<typeof hedgeReading>>();
  for (const raw of rows) {
    const item = hedgeReading(raw);
    if (index.has(item.id)) throw Error("Duplicate contract row");
    index.set(item.id, item);
  }
  const inputs = panel.inputs.map(row => {
    const signals = STUDY_ETFS.map((fund, i) => {
      const code = STUDY_CONTRACTS[fund];
      const level = (period:string) => {
        const checked = exposures(index, period, code, row.at);
        const futures = index.get(period+"/"+code+"/FutOnly")!;
        const combined = index.get(period+"/"+code+"/Combined")!;
        const options = combined.leveraged - futures.leveraged;
        if (Math.abs(options) > combined.total - futures.total + 1)
          throw Error("Exposure exceeds option interest");
        return {checked, futures:futures.leveraged, options};
      };
      const a = level(row.prior), b = level(row.report);
      if (!isDeepStrictEqual(row.values[i], b.checked.map((value,j) => value-a.checked[j])))
        throw Error("Changed futures or options control");
      const change = b.options-a.options;
      return {fund, change, direction:exposureSign(change), futures:Math.sign(b.futures-a.futures)};
    });
    return {day:row.day, at:row.at, prior:row.prior, report:row.report, signals};
  });
  return {method:optionMoveMethod, base:frozenPanel, inputs};
}
export type OptionMoveInputs = Awaited<ReturnType<typeof optionMoveInputs>>;
export const optionMoveHash = (panel:OptionMoveInputs) => digest(panel);
