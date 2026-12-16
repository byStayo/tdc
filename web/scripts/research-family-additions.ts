import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { durableDirectory, durableJSON } from "../lib/publication-storage.ts";
import { lockedBytes, sha, studyDirectory } from "../lib/consensus/confluence-inputs.ts";
import { extendedResearchSession } from "../lib/consensus/extended-research-calendar.ts";
import { evaluateAdditions, steps, type TrainingComparison } from "../lib/consensus/family-additions.ts";
import { fifteenHome } from "../lib/consensus/fifteen-history.ts";
import { optionsInterest } from "../lib/consensus/fifteen-interest.ts";
import { validateJoin } from "../lib/consensus/fifteen-study.ts";
import { digest } from "../lib/consensus/history.ts";
import { boundary, controlHash, prelaunchPrices } from "../lib/consensus/prelaunch-domestic-prices.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";
import { allChannels, prepareFifteen, type FifteenEvidence } from "./fifteen-calendar.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const folder = join(root, ".consensus/private-research/family-additions-v1");
const method = "family-additions-2024-v1";
const policy = "757aed4e530d69e4f281aa828bed7a1edea45ab3d4d9f0a3d6a5a4ed52a89a62";
const pin = {
  domestic: controlHash,
  baseline: "8b71e5eaede716fa2de4574944b9a0d493c2396e6ebd65239192de4c75282865",
  inputs: "84c063345067e580f7ce0e493c41f009dda3cb3ae6a1373326d0e32970e557b1",
  interest: "557cd1dfcd2d8ff2ae95a75c6e142f31304c19542859097f4875942c5a1aa056",
  dates: "f094cdff21ffbd9839f718b4586d59f27cf911ae9fb667e342371980f25f3c82",
};
const pinned = ["scripts/research-family-additions.ts", "scripts/fifteen-calendar.ts", "scripts/confluence-calendar.ts",
  ...["family-additions", "learning", "model", "fifteen-interest", "fifteen-study", "confluence-study", "prelaunch-domestic-prices",
    "confluence-inputs", "extended-research-calendar"].map(s => "lib/consensus/" + s + ".ts")];
const args = process.argv.slice(2);
if (args.length > 1 || args.length && !["--freeze", "--score"].includes(args[0]))
  throw Error("Expected --freeze, --score, or no arguments for offline verification");

async function record(name: string, expected: unknown, write: boolean) {
  const file = join(folder, name + ".json");
  const existing = await readResearchReceipt<unknown>(file);
  if (existing === null && write) {
    await durableDirectory(folder, 0o700);
    await durableJSON(file, expected, true);
  }
  if (!isDeepStrictEqual(await readResearchReceipt<unknown>(file), expected)) throw Error("Missing or changed " + name + " record");
}

async function fixedPlan() {
  if (sha(await readFile(join(root, "docs/FAMILY_ADDITIONS.md"))) !== policy) throw Error("Family test definition changed");
  const code = await Promise.all(pinned.map(async path => ({ path, sha256: sha(await readFile(join(root, path))) })));
  await lockedBytes(join(root, studyDirectory, "inputs.json"), pin.baseline);
  await lockedBytes(join(root, fifteenHome, "interest.json"), pin.interest);
  const input: FifteenEvidence["panel"] = JSON.parse((await lockedBytes(join(root, fifteenHome, "inputs.json"), pin.inputs)).toString());
  const days = input.rows.slice(0, 165).map(d => d.day);
  if (input.rows.length !== 275 || digest(days) !== pin.dates || days[0] !== "2024-01-04" ||
    days[65] !== "2024-06-04" || days[164] !== "2024-12-10") throw Error("Wrong historical training dates");
  return { method, policy, pin, days, steps, channels: allChannels, code };
}

async function history(days: string[]) {
  const evidence = await prepareFifteen(root, true);
  validateJoin(evidence);
  const { prepared, panel } = evidence;
  const revised = await optionsInterest(root, evidence);
  if (digest(prepared.rows) !== prepared.manifest.inputs ||
    !isDeepStrictEqual(panel, JSON.parse((await lockedBytes(join(root, fifteenHome, "inputs.json"), pin.inputs)).toString())) ||
    !isDeepStrictEqual(revised, JSON.parse((await lockedBytes(join(root, fifteenHome, "interest.json"), pin.interest)).toString())))
    throw Error("Native input replay changed");
  const prices = await prelaunchPrices(root);
  const group: TrainingComparison[] = prices.map(({ fund, prices: raw }, k) => ({
    fund,
    rows: days.map((day, j) => {
      const source = panel.rows[j], r = prepared.rows[source.index], today = raw[r.i], prior = raw[r.i - 1];
      const clock = extendedResearchSession(day), earlier = extendedResearchSession(source.previous);
      const option = revised.rows[j], position = r.positions[k];
      if (!clock || !earlier || today.session !== day || r.day !== day || source.day !== day || prior.session !== source.previous ||
        prior.closeAt !== earlier.closeAt || prior.closeAt >= source.at || source.at >= clock.openAt ||
        today.openAt !== clock.openAt || today.closeAt !== clock.closeAt || today.closeAt >= boundary ||
        option.day !== day || option.reportDate !== position.reportDate || position.reportDate >= day)
        throw Error("A feature or market price does not precede its forecast or target");
      const features = {
        ...r.common, technicals: Math.log(prior.close / prior.open), institutions: position.futuresChange,
        options: option.values[k], premarket: source.premarket[k].value, analysts: source.analysts.value, social: source.social[k]
      };
      return {
        id: fund + ":" + day, issuedAt: source.at, labelKnownAt: clock.closeAt, engineVersion: method,
        features: allChannels.map(c => features[c]), up: today.close > today.open ? 1 : 0
      };
    })
  }));
  return group;
}

async function run() {
  const plan = await fixedPlan();
  await record("inputs", plan, args[0] === "--freeze");
  const planHash = digest(plan);
  if (args[0] === "--freeze") return { status: "training_definition_only", planHash, dates: plan.days.length };
  const group = await history(plan.days);
  const { summary, predictions } = evaluateAdditions(group);
  const details = { method, planHash, predictions };
  const report = { method, planHash, scores: digest(details), ...summary };
  if (!isDeepStrictEqual(plan, await fixedPlan())) throw Error("Private training inputs changed during the test");
  await record("predictions", details, args[0] === "--score");
  await record("comparison", report, args[0] === "--score");
  return {
    status: "historical_research_only", planHash, digest: digest(report), dates: summary.dates,
    tests: summary.tests, views: summary.views.map(v => ({
      scope: v.scope, baseline: v.controls[0].hits,
      helped: v.models.slice(0, 12).filter(x => x.gains[0].gain > 0).length,
      clears: v.models.filter(x => x.clears).map(x => x.name)
    }))
  };
}

const unlock = await acquirePublicationLock(root, "family-additions");
let failure;
try { console.log(JSON.stringify(await run())); }
catch (error) { failure = { error }; throw error; }
finally { await finishPublicationLock(unlock, failure); }
