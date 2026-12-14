/** Only scripts/trading_price_sensitivity.py may construct this offline, hash-bound slice. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { durableDirectory, durableJSON } from "../lib/publication-storage.ts";
import { lockedBytes, sha, studyDirectory } from "../lib/consensus/confluence-inputs.ts";
import { extendedResearchSession } from "../lib/consensus/extended-research-calendar.ts";
import { steps, type TrainingComparison } from "../lib/consensus/family-additions.ts";
import { fifteenHome } from "../lib/consensus/fifteen-history.ts";
import type { Interest } from "../lib/consensus/fifteen-interest.ts";
import { validateJoin } from "../lib/consensus/fifteen-study.ts";
import { digest } from "../lib/consensus/history.ts";
import { boundary, controlHash, prelaunchPrices } from "../lib/consensus/prelaunch-domestic-prices.ts";
import { sensitivityStudy, type Download, type Prior } from "../lib/consensus/price-sensitivity.ts";
import { RANGE_FUNDS, type RangeFund } from "../lib/consensus/regular-session-range.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";
import { allChannels, type FifteenEvidence } from "./fifteen-calendar.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const home = join(root, ".consensus/private-research");
const old = join(home, "family-additions-v1");
const folder = join(home, "price-sensitivity-v1");
const seal = "0b84f39c084ba91401590ecc30e3ee6285fa43b3b9cf061d6887da5ba9172457";
const planHash = "4777d9cdfe878e99f1e2bcd58334bbbced588748c706cbf2e38dd120449f2579";
const method = "family-additions-2024-v1";
type Experiment = { method: string; dates: string; daily: Record<RangeFund, string>; sample: string;
  policy: string; calculation: string; extraction: string };
type Source = { method: string; policy: string; days: string[]; steps: number[]; channels: string[];
  pin: Record<"dates" | "interest" | "domestic" | "inputs" | "baseline", string>;
  code: { path: string; sha256: string }[] };
const fileHash = async (path: string) => sha(await readFile(join(root, path)));
async function checkFiles(input: Buffer) {
  const bytes = await readFile(join(root, "scripts/price-sensitivity.json"));
  if (sha(bytes) !== seal) throw Error("Changed experiment");
  const spec: Experiment = JSON.parse(bytes.toString());
  if (spec.method !== "price-sensitivity-v1" || sha(input) !== spec.sample ||
    spec.policy !== await fileHash("docs/TRADING_PRICE_SENSITIVITY.md") ||
    spec.calculation !== await fileHash("lib/consensus/price-sensitivity.ts") ||
    spec.extraction !== await fileHash("scripts/trading_price_sensitivity.py"))
    throw Error("Unrecognized inputs or research procedure");
  for (const fund of RANGE_FUNDS) {
    const current = await fileHash(".consensus/private-trading-commodity/daily-2026-12-14/" + fund + ".csv");
    if (current !== spec.daily[fund]) throw Error("Changed download");
  }
  const base = await readResearchReceipt<Source>(join(old, "inputs.json"));
  if (!base || digest(base) !== planHash || base.method !== method || base.pin.domestic !== controlHash ||
    base.days.length !== 165 || digest(base.days) !== spec.dates || spec.dates !== base.pin.dates ||
    base.policy !== await fileHash("docs/FAMILY_ADDITIONS.md") || !isDeepStrictEqual(base.steps, steps) ||
    !isDeepStrictEqual(base.channels, allChannels)) throw Error("Training plan no longer matches");
  for (const entry of base.code) {
    if (await fileHash(entry.path) !== entry.sha256) throw Error("Frozen model code changed");
  }
  return { base, spec };
}

async function inputs({ pin, days }: Source) {
  const stored = async (home: string, name: string, hash: string) =>
    JSON.parse((await lockedBytes(join(root, home, name + ".json"), hash)).toString());
  const history: FifteenEvidence = {
    prepared: await stored(studyDirectory, "inputs", pin.baseline),
    panel: await stored(fifteenHome, "inputs", pin.inputs)
  };
  validateJoin(history);
  const options: Interest = await stored(fifteenHome, "interest", pin.interest);
  const prices = await prelaunchPrices(root);
  const pairs: Prior[][] = prices.map(() => []);
  const original: TrainingComparison[] = prices.map(({ fund, prices: tape }, index) => ({
    fund,
    rows: days.map((day, i) => {
      const source = history.panel.rows[i], common = history.prepared.rows[source.index];
      const previous = tape[common.i - 1], current = tape[common.i];
      const start = extendedResearchSession(day), prior = extendedResearchSession(source.previous);
      const action = common.positions[index], option = options.rows[i];
      if (!start || !prior || common.day !== day || day !== source.day || day !== option.day ||
        action.reportDate !== option.reportDate || action.reportDate >= day ||
        previous.session !== source.previous || previous.closeAt !== prior.closeAt || previous.closeAt >= source.at ||
        source.at >= start.openAt || current.session !== day || current.openAt !== start.openAt ||
        current.closeAt !== start.closeAt || current.closeAt >= boundary) throw Error("Calendar mismatch");
      pairs[index].push({
        session: { date: day, open: current.open, close: current.close },
        before: { date: source.previous, open: previous.open, close: previous.close }
      });
      const values = { ...common.common, technicals: Math.log(previous.close / previous.open),
        institutions: action.futuresChange, options: option.values[index], premarket: source.premarket[index].value,
        analysts: source.analysts.value, social: source.social[index] };
      return { id: fund + ":" + day, issuedAt: source.at, labelKnownAt: start.closeAt, engineVersion: method,
        features: allChannels.map(key => values[key]), up: current.close > current.open ? 1 : 0 };
    })
  }));
  return { original, pairs };
}

async function run(write: boolean) {
  const pieces: Buffer[] = [];
  let total = 0;
  for await (const piece of process.stdin) {
    total += piece.length;
    if (total > 65_536) throw Error("Too many price inputs");
    pieces.push(piece);
  }
  const bytes = Buffer.concat(pieces);
  if (!bytes.length || bytes.length > 65_536) throw Error("Expected a bounded private input");
  const { base, spec } = await checkFiles(bytes);
  const { original, pairs } = await inputs(base);
  const packet: Download[] = JSON.parse(bytes.toString());
  const predictions = await readResearchReceipt(join(old, "predictions.json"));
  const comparison = await readResearchReceipt(join(old, "comparison.json"));
  const measures = sensitivityStudy(original, pairs, packet, spec.daily, { predictions, comparison, method, planHash });
  const result = { method: spec.method, sample: "training-only", seal, planHash, ...measures };
  await checkFiles(bytes);
  const path = join(folder, "comparison.json");
  const prior = await readResearchReceipt(path);
  if (prior && !isDeepStrictEqual(prior, result)) throw Error("New results disagree with the saved study");
  if (prior === null && write) {
    await durableDirectory(folder, 0o700);
    await durableJSON(path, result, true);
    if (!isDeepStrictEqual(await readResearchReceipt(path), result)) throw Error("Incomplete report");
  }
  return { digest: digest(result), recorded: write || prior !== null, ...result };
}

const args = process.argv.slice(2);
if (process.stdin.isTTY || !["--private-pipe", "--private-pipe --record"].includes(args.join(" ")))
  throw Error("Run the offline research command");
const release = await acquirePublicationLock(root, "training-price-sensitivity");
let failure;
try { console.log(JSON.stringify(await run(args.length === 2))); }
catch (error) { failure = { error }; throw error; }
finally { await finishPublicationLock(release, failure); }
