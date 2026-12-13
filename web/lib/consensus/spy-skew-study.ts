import {createHash} from "node:crypto";
import {lstat, readFile} from "node:fs/promises";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {acquirePublicationLock,finishPublicationLock} from "../publication-lock.ts";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {extendedResearchSession} from "./extended-research-calendar.ts";
import {digest,verifyPublicationTree} from "./history.ts";
import {isFullKibotSession} from "./kibot.ts";
import type {TrainingRow} from "./learning.ts";
import {boundary,controlHash} from "./prelaunch-domestic-prices.ts";
import {spyReceipt,spySkewFolder,spySkewMethod,spySkewSessions,spySkewSources} from "./spy-skew-source.ts";
import {newYorkTimestamp} from "./time.ts";

export const spySkewPolicyHash = "b26c0489a4197c5259c0dbee69dd319bc09afff5896963213ba9864213477b32";
const calendarHash = "751d3326161bf873e89a63f572a3b46252791ee639b4a2b87e2bb91edb7d8dc7";
const clocks = spySkewSessions.map(day => extendedResearchSession(day)!);
type Action = "capture" | "seal" | "replay";

export function spySkewInputs(skew:ReadonlyMap<string,number>,vix:ReadonlyMap<string,number>) {
  const dates:string[][] = [];
  const features = [];
  for (let i=2; i<clocks.length; i++) {
    const triple = clocks.slice(i-2,i+1);
    if (!triple.every(c => isFullKibotSession(c.openAt,c.closeAt))) continue;
    const [observation,prior,target] = triple;
    const issuedAt = newYorkTimestamp(target.session.replaceAll("-","")+"T074800");
    const scheduled = Date.parse(observation.session) + (24+15)*3_600_000;
    if (!issuedAt || !(Date.parse(observation.closeAt) < scheduled && scheduled < Date.parse(prior.closeAt) &&
        prior.closeAt < issuedAt && issuedAt < target.openAt && target.closeAt < boundary))
      throw Error("Invalid pre-open skew timing");
    const s = skew.get(observation.session), v = vix.get(observation.session);
    if (s === undefined || v === undefined || !Number.isFinite(s) || !Number.isFinite(v) || s <= 0 || v <= 0)
      throw Error("Missing lagged SPY skew inputs");
    dates.push(triple.map(c => c.session));
    features.push({index:i,observation:observation.session,target:target.session,issuedAt,
      control:Math.log(v),candidate:(100-s)/10});
  }
  if (clocks.length !== 1213 || dates.length !== 1184 || digest(dates) !== calendarHash)
    throw Error("Different SPY skew target calendar");
  return features;
}

async function compare(root:string,features:ReturnType<typeof spySkewInputs>) {
  const {history} = await verifyPublicationTree(root);
  if (history[0]?.issuedAt !== boundary) throw Error("Unexpected SPY prelaunch boundary");
  const {prelaunchPrices} = await import("./prelaunch-domestic-prices.ts");
  const {trainCandidate} = await import("./learning.ts");
  const [spy] = await prelaunchPrices(root,"SPY");
  if (spy.fund !== "SPY" || spy.prices.length !== clocks.length || spy.prices.some((r,i) =>
      r.session !== clocks[i].session || r.openAt !== clocks[i].openAt || r.closeAt !== clocks[i].closeAt ||
      r.closeAt >= boundary || ![r.open,r.close].every(v => Number.isFinite(v) && v>0)))
    throw Error("Invalid original SPY comparison window");
  const rows:TrainingRow[] = features.map(({index,target,issuedAt,control,candidate}) => {
    const price = spy.prices[index];
    return {id:"SPY:"+target,engineVersion:spySkewMethod,issuedAt,labelKnownAt:price.closeAt,
      up:price.close > price.open ? 1 : 0,features:[control,candidate]};
  });
  const reference = trainCandidate(rows.map(r => ({...r,features:[r.features[0]]})),boundary);
  const candidate = trainCandidate(rows,boundary);
  if (reference.status !== "evaluated" || candidate.status !== "evaluated" ||
      !isDeepStrictEqual(reference.split,candidate.split) || reference.baseRateBrier !== candidate.baseRateBrier ||
      reference.coinBrier !== candidate.coinBrier || candidate.samples !== 1184 ||
      candidate.split.train !== 710 || candidate.split.validation !== 237 || candidate.split.test !== 237 ||
      candidate.split.trainEnds !== extendedResearchSession("2024-11-18")!.closeAt ||
      candidate.split.testStarts !== newYorkTimestamp("20251113T074800") ||
      candidate.split.testEnds !== clocks.at(-1)!.closeAt)
    throw Error("Unpaired SPY skew comparison or changed split");
  const positive = candidate.model.weights[1] > 0;
  const improvement = reference.candidateBrier - candidate.candidateBrier;
  return {prices:spy.hash,evaluation:{samples:candidate.samples,...candidate.split,control:reference.candidateBrier,
    candidate:candidate.candidateBrier,baseRate:candidate.baseRateBrier,coin:candidate.coinBrier,positive,improvement,
    researchPass:positive && candidate.promoted && candidate.candidateBrier < reference.candidateBrier-0.01,
    referenceHash:reference.datasetHash,candidateHash:candidate.datasetHash}};
}

async function study(root:string,action:Action) {
  const policy = await readFile(join(root,"docs/SPY_SKEW_STUDY.md"));
  if (createHash("sha256").update(policy).digest("hex") !== spySkewPolicyHash)
    throw Error("SPY skew protocol differs from its prior commitment");
  const folder = spySkewFolder(root);
  const inputFile = join(folder,"inputs.json"), resultFile = join(folder,"comparison.json");
  if (action === "capture") await durableDirectory(folder,0o700);
  const directory = await lstat(folder);
  if (!directory.isDirectory() || directory.mode & 0o077)
    throw Error("SPY skew study requires an owner-only directory");

  const frozen = await spyReceipt<unknown>(inputFile);
  if (!frozen && action !== "capture") throw Error("Capture SPY skew inputs before comparison");
  const sealed = await lstat(resultFile).catch((e:NodeJS.ErrnoException) => {
    if (e.code !== "ENOENT") throw e;
    return null;
  });
  if (sealed && !frozen) throw Error("Sealed SPY comparison lost its original input manifest");
  if (!sealed && action === "replay") throw Error("No original SPY skew comparison to replay");
  const sources = await spySkewSources(root,action === "capture" && frozen === null);
  const features = spySkewInputs(sources.SKEW.values,sources.VIX.values);
  const originals = (["SKEW","VIX"] as const).map(symbol => {
    const {receipt,values} = sources[symbol];
    return {symbol,sessions:values.size,receivedAt:receipt.receivedAt,sha256:receipt.sha256,receiptHash:digest(receipt)};
  });
  const manifest = {method:spySkewMethod,policyHash:spySkewPolicyHash,calendarHash,boundary,controlHash,
    originals,from:features[0].target,through:features.at(-1)!.target,count:features.length,featureHash:digest(features)};
  if (frozen !== null && !isDeepStrictEqual(frozen,manifest)) throw Error("Frozen SPY skew inputs changed");
  if (action === "capture") {
    if (frozen === null) await durableJSON(inputFile,manifest,true);
    return {status:"inputs_verified",...manifest,digest:digest(manifest)};
  }

  // Only an explicit first seal or an offline reproduction of an existing
  // seal may read domestic outcomes. No collection is possible on this path.
  const saved = sealed ? await spyReceipt<{inputs:unknown}>(resultFile) : null;
  if (sealed && !isDeepStrictEqual(saved?.inputs,manifest)) throw Error("SPY seal and frozen sources disagree");
  const report = {inputs:manifest,...await compare(root,features)};
  if (sealed && !isDeepStrictEqual(saved,report)) throw Error("SPY skew comparison did not reproduce");
  if (!sealed) await durableJSON(resultFile,report,true);
  return {status:sealed?"reproduced":"sealed",...report,digest:digest(report)};
}

export async function spySkewStudy(root:string,action:Action = "replay") {
  if (!["capture","seal","replay"].includes(action)) throw Error("Unknown SPY skew study action");
  const release = await acquirePublicationLock(root,"private-spy-skew-study");
  let failure;
  try { return await study(root,action); }
  catch (error) { failure = {error}; throw error; }
  finally { await finishPublicationLock(release,failure); }
}
