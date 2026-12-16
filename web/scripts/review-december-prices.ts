import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { durableDirectory, durableJSON } from "../lib/publication-storage.ts";
import { ETF_CASH_SOURCES, type CashDistribution } from "../lib/consensus/corporate-adjustment.ts";
import { compareDecemberPriceTapes, EOD_REVIEW_DAYS as days } from "../lib/consensus/december-price-review.ts";
import { exchangeSession } from "../lib/consensus/exchange-calendar.ts";
import { readVerifiedPrivateRegularDaily } from "../lib/consensus/free-regular-daily.ts";
import { digest } from "../lib/consensus/history.ts";
import { collectKibotSeries, kibotHistorySource, kibotRequestWindows, parseKibotDaily } from "../lib/consensus/kibot.ts";
import { firstRateIssuerActionProof, marketHistoryActionCachePath, marketHistoryIssuerActionProofFromCapture,
  type MarketHistoryActionCapture } from "../lib/consensus/market-history-actions.ts";
import { loadDailySplits } from "../lib/consensus/market-history-auctions.ts";
import { RANGE_FUNDS, type RangeFund, rangeInstant } from "../lib/consensus/regular-session-range.ts";
import { SourceMissingError } from "../lib/consensus/source-failure.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
if (args.length > 1 || (args.length && args[0] !== "--capture")) throw Error("Use [--capture] for the fixed private source review");
const capture = args[0] === "--capture";
const folder = resolve(root,".consensus/private-research/2026-12-etf-source-review");
const sha = (s:string) => createHash("sha256").update(s).digest("hex");
const rawPlan = await readFile(resolve(root,"scripts/december-etf-source-review.json"),"utf8");
const planHash = sha(rawPlan);
if (planHash !== "6fd44e6d67dacc492a1238d9e3174340752a4098d7c5ad7ba1dea0f58f3d2624")
  throw Error("Changed review plan");
const { method,chosenAt,from,through,funds } = JSON.parse(rawPlan);
const now = () => new Date().toISOString();
if (digest(funds) !== digest(RANGE_FUNDS) || from !== days[0] || through !== days.at(-1) ||
    !rangeInstant(chosenAt) || chosenAt > now()) throw Error("Unexpected scope or clock");
type Native = { source:string; receivedAt:string; sha256:string; csv:string };
type Issuer = { symbol:RangeFund; source:string; sha256:string; capturedAt:string; cash:CashDistribution[] };
type ActionFile = { schemaVersion:number; capture:MarketHistoryActionCapture; sha256:string };
const hashPattern = /^[0-9a-f]{64}$/;

const priceFile = (fund:RangeFund,basis:string,from:string,through:string) =>
  resolve(folder,[fund,basis,from,through].join("-")+".json");

async function nativeBlock(fund:RangeFund, basis:"raw"|"splits", periodDays:string[]) {
  const from = periodDays[0], through = periodDays.at(-1)!;
  const source = kibotHistorySource(fund,from,through,basis), path = priceFile(fund,basis,from,through);
  let saved = await readResearchReceipt<Native>(path);
  if (capture && !saved) {
    let csv = "";
    const result = await collectKibotSeries(fund,periodDays,{ unadjusted:basis === "raw", splitAdjusted:basis === "splits",
      onVerifiedResponse:value => { csv = value; } });
    if (!csv || sha(csv) !== result.sha256) throw Error("Source digest mismatch");
    await durableJSON(path,{ source,receivedAt:now(),sha256:result.sha256,csv },true);
    saved = await readResearchReceipt<Native>(path);
  }
  if (!saved || Object.keys(saved).sort().join() !== "csv,receivedAt,sha256,source" ||
      saved.source !== source || typeof saved.csv !== "string" || sha(saved.csv) !== saved.sha256 ||
      !rangeInstant(saved.receivedAt) || saved.receivedAt <= chosenAt || saved.receivedAt > now())
    throw Error("Missing or changed private evaluation receipt for " + fund + " " + basis);
  return { rows:parseKibotDaily(saved.csv,periodDays), proof:digest(saved) };
}

async function native(fund:RangeFund, basis:"raw"|"splits") {
  const blocks = [];
  for (const window of kibotRequestWindows(days)) {
    // Some multi-date responses lag a single-day request for the final close.
    // Keep every complete original. Request the last day separately on new captures.
    const first = window[0], last = window.at(-1)!;
    if (last === through && window.length > 1 && !await readResearchReceipt(priceFile(fund,basis,first,last))) {
      blocks.push(await nativeBlock(fund,basis,window.slice(0,-1)), await nativeBlock(fund,basis,[last]));
    } else blocks.push(await nativeBlock(fund,basis,window));
  }
  return { rows:blocks.flatMap(block => block.rows), proof:blocks.map(block => block.proof) };
}

function issuers() {
  // Replay the full year to include each parser's mandatory issuer checkpoint.
  const doc = JSON.parse(execFileSync("python3",["-B","scripts/collect-firstrate-inputs.py",through,
    "--cached-issuer-history-from","2026-01-01"],{ cwd:root,encoding:"utf8",maxBuffer:200000,timeout:30_000 }));
  const data: Issuer[] = doc.issuers;
  if (!Array.isArray(data) || data.length !== funds.length || data.some((r,i) => r.symbol !== funds[i] ||
      r.source !== ETF_CASH_SOURCES[r.symbol] || !hashPattern.test(r.sha256) ||
      !Number.isFinite(Date.parse(r.capturedAt)) || Date.parse(r.capturedAt) <= Date.parse(exchangeSession(through)!.closeAt) ||
      Date.parse(r.capturedAt) > Date.parse(chosenAt))) throw Error("Invalid post-close issuer capture");
  return data;
}

async function actions(symbol:RangeFund, cash:CashDistribution[]) {
  // Reuse overlapping signed captures. No duplicate ex-date and no unreviewed day.
  const cut = days.indexOf(symbol === "TLT" ? "2026-11-19" : "2026-11-27");
  if (cut < 1) throw Error("Unexpected action review boundary");
  const segments = [days.slice(0,cut),days.slice(cut)];
  const results = [];
  for (const segment of segments) {
    const start = segment[0], end = segment.at(-1)!;
    const fileStart = start === from && symbol !== "TLT" ? "2026-11-11" : start;
    if (symbol === "TLT" && start === from && capture)
      await firstRateIssuerActionProof(root,symbol,start,end,cash,false);
    const file = await readResearchReceipt<ActionFile>(marketHistoryActionCachePath(root,symbol,fileStart,end));
    if (!file || file.schemaVersion !== 1 || file.sha256 !== digest(file.capture))
      throw Error("Missing or damaged action file for " + symbol + " through " + end);
    const proof = marketHistoryIssuerActionProofFromCapture(symbol,start,end,cash,file.capture,now());
    if (proof.issuerMirrorCount || proof.primaryCount !== cash.filter(r => segment.includes(r.session)).length)
      throw Error("Independent issuer action proof missing for " + symbol);
    results.push(proof.sha256);
  }
  return results;
}

async function run() {
  if (capture) await durableDirectory(folder,0o700);
  const daily = await readVerifiedPrivateRegularDaily(root,chosenAt);
  const checked = [], failures:Error[] = [];
  for (const issuer of issuers()) {
    try {
      const fund = issuer.symbol;
      const cash = issuer.cash.filter(r => r.session >= from && r.session <= through);
      const dailyFile = daily.find(r => r.fund === fund)!;
      const events = await actions(fund,cash);
      const control = await loadDailySplits(root,fund,from,through,{ live:capture });
      if (!control) throw Error("Missing private split-only receipt for " + fund);
      const raw = await native(fund,"raw"), splits = await native(fund,"splits");
      const result = compareDecemberPriceTapes(fund,{ raw:raw.rows,splits:splits.rows },
        { raw:dailyFile.bars.filter(r => r.session >= from),splits:control.bars },cash);
      checked.push({ result, proof:{ original:raw.proof,split:splits.proof,canonical:dailyFile.receiptSha256,
        splitControl:control.sha256, events, issuer:issuer.sha256, issued:issuer.capturedAt } });
    } catch (error) {
      if (!(error instanceof SourceMissingError)) throw error;
      failures.push(error);
    }
  }
  if (failures.length) throw Error(failures.map(f => f.message).join(" / "));
  const report = { method,planHash,from,through,checked };
  const path = resolve(folder,"report.json");
  if (capture && !await readResearchReceipt(path)) await durableJSON(path,report,true);
  if (digest(await readResearchReceipt(path)) !== digest(report)) throw Error("Saved report differs from source replay");
  const independent = JSON.parse(execFileSync("python3",["-B","scripts/verify-december-prices.py"],
    { cwd:root,encoding:"utf8",maxBuffer:4096,timeout:30_000 }));
  if (independent.sha256 !== digest(report) || independent.funds !== 5 || independent.sessions !== 21 ||
      independent.windows !== 195) throw Error("The independent price review differs from the captured source report");
  return { scope:"private-source-test",from,through,paid:false,settlements:0,independent,
    reviewed:checked.map(r => r.result),reportHash:digest(report) };
}

const release = await acquirePublicationLock(root,"private-five-fund-price-test");
let failure: {error:unknown} | undefined;
try { console.log(JSON.stringify(await run(),null,2)); }
catch (error) { failure = { error }; throw error; }
finally { await finishPublicationLock(release,failure); }
