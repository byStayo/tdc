import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {durableJSON} from "../publication-storage.ts";
import {extendedResearchSession} from "./extended-research-calendar.ts";
import type {SessionPrice} from "./evaluation.ts";
import {digest, verifyPublicationTree} from "./history.ts";
import {INTERNATIONAL_FUNDS} from "./international-equity.ts";
import {internationalDates, internationalDirectory, internationalHistory, internationalMethod} from "./international-equity-history.ts";
import {isFullKibotSession} from "./kibot.ts";
import {trainCandidate, type TrainingRow} from "./learning.ts";
import {collectResearchPrices, readResearchReceipt} from "./research-price-capture.ts";
import {RANGE_FUNDS, type RangeFund} from "./regular-session-range.ts";
import {newYorkTimestamp} from "./time.ts";

const controlHash = "23a67560fef0f4708a2a97c89591012278d380cebd41f62df7b99e92a15d044c";
const policyHash = "bac47344b59d79373eeaeb79002856db2f2857fa0e142f9a891019a0f45c6683";
const original = "prelaunch-technical-momentum-volatility-v1";
const boundary = "2026-11-03T06:28:30.460Z";
type PriceIndex = {method: string; before: string; cohorts: {instrument: RangeFund; raw: string[]; splitOnly: string[]}[]};
type History = Awaited<ReturnType<typeof internationalHistory>>;

export function priorInternationalRows(fund: RangeFund, prices: SessionPrice[], funds: History) {
  if (!RANGE_FUNDS.includes(fund) || prices.length !== internationalDates.length ||
      funds.length !== INTERNATIONAL_FUNDS.length ||
      funds.some((item,i) => item.fund !== INTERNATIONAL_FUNDS[i] || item.values.length !== prices.length ||
        item.values.some(v => !Number.isFinite(v) || v <= -100 || v !== Number(v.toFixed(1)))))
    throw Error("Historical research needs all five international measurements");
  const full = prices.map((row,i) => {
    const clock = extendedResearchSession(internationalDates[i])!;
    if (row.session !== clock.session || row.openAt !== clock.openAt || row.closeAt !== clock.closeAt ||
        row.closeAt >= boundary || ![row.open, row.close].every(v => Number.isFinite(v) && v > 0))
      throw Error("Historical price missing or outside prelaunch window");
    return isFullKibotSession(row.openAt,row.closeAt);
  });
  const rows: TrainingRow[] = [];
  for (let i = 1; i < prices.length; i++) {
    if (!full[i-1] || !full[i]) continue;
    const prior = prices[i-1], next = prices[i];
    const broad = funds[0].values[i-1];
    const breadth = funds.slice(1).reduce((t,s) => t + Math.sign(s.values[i-1]), 0) / 4;
    const issuedAt = newYorkTimestamp(next.session.replaceAll("-", "") + "T080000")!;
    if (prior.closeAt >= issuedAt || issuedAt >= next.openAt) throw Error("Invalid prelaunch clock");
    rows.push({id:fund + ":" + next.session, engineVersion:internationalMethod,
      issuedAt, labelKnownAt:next.closeAt, up:next.close > next.open ? 1 : 0,
      features:[Math.log(prior.close / prior.open), broad, breadth]});
  }
  return rows;
}

async function controlPrices(root: string) {
  const directory = join(root,".consensus/private-technical-momentum");
  const index = await readResearchReceipt<PriceIndex>(join(directory,original + ".json"));
  if (!index || digest(index) !== controlHash || index.before !== boundary || index.method !== original)
    throw Error("The retained prelaunch control study differs from the registered original");
  const result = [];
  for (const [i,fund] of RANGE_FUNDS.entries()) {
    const expected = index.cohorts[i];
    const raw = await collectResearchPrices(directory,fund,[...internationalDates],{cachedOnly:true});
    const split = await collectResearchPrices(directory,fund,[...internationalDates],{cachedOnly:true,splitAdjusted:true});
    const prices = raw.flatMap(r => r.sessions);
    if (expected.instrument !== fund || !isDeepStrictEqual(raw.map(r=>r.sha256),expected.raw) ||
        !isDeepStrictEqual(split.map(r=>r.sha256),expected.splitOnly) ||
        !isDeepStrictEqual(prices,split.flatMap(r=>r.sessions)))
      throw Error("Different raw or split-only controls for " + fund);
    result.push({fund, prices, hash:digest(prices)});
  }
  return result;
}

export function measureInternational(fund: RangeFund, rows: TrainingRow[]) {
  const reference = trainCandidate(rows.map(r => ({...r,features:r.features.slice(0,1)})), boundary);
  const candidate = trainCandidate(rows,boundary);
  if (candidate.status !== "evaluated" || reference.status !== "evaluated" ||
      !isDeepStrictEqual(candidate.split,reference.split) || reference.baseRateBrier !== candidate.baseRateBrier ||
      reference.coinBrier !== candidate.coinBrier) throw Error("No matched chronological comparison for " + fund);
  return {
    fund, samples: candidate.samples, ...candidate.split,
    control: reference.candidateBrier, international: candidate.candidateBrier, baseRate: candidate.baseRateBrier,
    coin: candidate.coinBrier, improvement: reference.candidateBrier - candidate.candidateBrier,
    researchPass: candidate.promoted && candidate.candidateBrier < reference.candidateBrier - 0.01,
    controlHash: reference.datasetHash, candidateHash: candidate.datasetHash,
  };
}

export async function screenInternational(root: string, live = false) {
  const policy = await readFile(join(root, "docs/INTERNATIONAL_EQUITY_STUDY.md"));
  if (createHash("sha256").update(policy).digest("hex") !== policyHash)
    throw Error("International research policy differs from its prior commitment");
  const {history} = await verifyPublicationTree(root);
  if (history[0]?.issuedAt !== boundary) throw Error("Different public forecast boundary");
  const controls = await controlPrices(root);
  const path = join(internationalDirectory(root), "comparison.json");
  const previous = await readResearchReceipt<unknown>(path);
  // A sealed study never makes a replacement request, even in capture mode.
  const funds = await internationalHistory(root, {live:live && !previous, signal:AbortSignal.timeout(155_000)});
  const comparisons = controls.map(({fund,prices}) => measureInternational(fund,priorInternationalRows(fund,prices,funds)));
  const result = {
    method:internationalMethod, policyHash, controlHash, boundary,
    from:internationalDates[0], through:internationalDates.at(-1)!, sessions:internationalDates.length,
    originals:funds.map(({fund,digest,receivedAt}) => ({fund,digest,receivedAt})),
    prices:controls.map(({fund,hash}) => ({fund,hash})), comparisons,
  };
  if (previous && !isDeepStrictEqual(previous,result))
    throw Error("Historical international comparison did not reproduce");
  if (!previous) {
    if (!live) throw Error("Historical comparison has not been sealed");
    await durableJSON(path,result,true);
  }
  return {status:previous ? "reproduced" : "sealed", through:result.through, sessions:result.sessions,
    comparisons:comparisons.map(({controlHash,candidateHash,...stats}) => stats), digest:digest(result)};
}
