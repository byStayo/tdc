import { createHash } from "node:crypto";
import { lstat } from "node:fs/promises";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { EXCHANGE_CALENDAR, exchangeSession, trailingExchangeSessions } from "./exchange-calendar.ts";
import { digest } from "./history.ts";
import { collectKibotSeries, isFullKibotSession, kibotHistorySource, MAX_KIBOT_RESPONSE_BYTES, parseKibotDaily } from "./kibot.ts";
import type { SessionFundProof, Stamp } from "./kibot-after-close.ts";
import { kibotCashBoundary, kibotPrimaryPriceCheck } from "./kibot-eod-primary.ts";
import { historicalHourReview, kibotPostCloseIssuerActions, nativeCapture, needsPrivateHours, PRIVATE_HOURS, PRIVATE_HOURS_BASIS } from "./kibot-session-witnesses.ts";
import { collectMarketHistoryFundReference } from "./marketparquet-market-history.ts";
import { readResearchReceipt } from "./research-price-capture.ts";

type ETF = SessionFundProof["symbol"];
type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
type Split = Stamp & { csv: string };
const now = () => new Date().toISOString();
const iso = (at: string) => Number.isFinite(Date.parse(at)) && new Date(at).toISOString() === at;
const stamp = ({ source, capturedAt, sha256 }: Stamp): Stamp => ({ source, capturedAt, sha256 });

// A retained JSON null or false must never authorize a new external read.
async function optionalReceipt<T>(file: string) {
  const value = await readResearchReceipt<T>(file);
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  if (value === null) {
    try { await lstat(file); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
  }
  throw Error("Malformed private hourly receipt");
}

// Private endpoint qualification only. Never issue a subscriber approval or
// treat this consolidated comparison as evidence of a Nasdaq auction.
export async function splitCapture(directory: string, symbol: ETF, day: string, collect: boolean, fetcher: Fetcher) {
  const file = resolve(directory, symbol + "-kibot-split.json");
  const source = kibotHistorySource(symbol, day, day, "splits");
  let saved = await optionalReceipt<Split>(file);
  if (!saved && collect) {
    let csv = "";
    const { sha256 } = await collectKibotSeries(symbol, [day], { splitAdjusted: true, fetcher, onVerifiedResponse: text => { csv = text; } });
    saved = { source, capturedAt: now(), sha256, csv };
    await durableDirectory(directory, 0o700);
    await durableJSON(file, saved, true);
  }
  if (!saved || saved.source !== source || typeof saved.csv !== "string" || Buffer.byteLength(saved.csv) > MAX_KIBOT_RESPONSE_BYTES ||
    createHash("sha256").update(saved.csv).digest("hex") !== saved.sha256)
    throw Error("Missing or invalid Kibot split control");
  return { stamp: stamp(saved), bar: parseKibotDaily(saved.csv, [day])[0] };
}

/** The first receipt seals both grids in both price bases, independently
 * checked distributions, issuer data and the two private evaluation CSVs.
 * If a seal exists, even a collecting invocation must replay it offline. */
export async function privateHourlyFund(root: string, sourceRoot: string, symbol: ETF, day: string,
  collect: boolean, declared: SessionFundProof | undefined, fetcher: Fetcher): Promise<SessionFundProof> {
  if (resolve(sourceRoot) !== resolve(root, ".consensus/private-kibot/sources"))
    throw Error("Hourly proof requires the ledger source directory for replay");
  const market = exchangeSession(day);
  const historical=historicalHourReview(symbol,day);
  if (!(needsPrivateHours(symbol, day)||historical) || !market || !isFullKibotSession(market.openAt, market.closeAt) || market.closeAt >= now())
    throw Error("Private hourly comparison needs a completed full session");
  const directory = resolve(sourceRoot, day);
  if(historical){
    // Never replace an earlier primary, a secondary or an adverse comparison.
    // A corrupt old receipt counts as present. No new native trade selection.
    for(const path of [symbol+"-daily.json","stocklake-"+symbol+".json"]){
      const entry=await lstat(resolve(directory,path)).catch(error=>{
        if(error.code!=="ENOENT")throw error;
        return null;
      });
      if(entry)throw Error("Preserve existing historical price control");
    }
    const native=await nativeCapture(directory,symbol,day,false,fetcher);
    if(!iso(native.stamp.capturedAt)||native.stamp.capturedAt<=market.closeAt||native.stamp.capturedAt>now())
      throw Error("Invalid retained historical evaluation");
  }
  const path = resolve(directory, symbol + "-private-hours.json");
  const sealed = await optionalReceipt<Stamp>(path);
  const acquire = collect && !declared && !sealed;
  if (!acquire && !sealed) throw Error("Missing private hourly comparison receipt");
  if (sealed && (sealed.source !== PRIVATE_HOURS || !iso(sealed.capturedAt) || sealed.capturedAt <= market.closeAt ||
    sealed.capturedAt > now())) throw Error("Invalid private hourly comparison clock");

  const response = await kibotPostCloseIssuerActions(root, directory, symbol, day, declared?.sources.issuer, acquire,
    { from: EXCHANGE_CALENDAR.from });
  const { cashHistory, ...issuer } = response;
  if (!cashHistory || issuer.targetExDates.length > 1 || !iso(issuer.capturedAt) || issuer.capturedAt <= market.closeAt ||
    issuer.capturedAt > (sealed?.capturedAt ?? now())) throw Error("Missing post-close issuer evidence");
  const cash = issuer.targetExDates[0];
  const days = cash ? trailingExchangeSessions(EXCHANGE_CALENDAR.from, day).slice(-2) : [day];
  if (cash && days.length !== 2) throw Error("Missing previous session for issuer cash");
  const pairs = [];
  for (const session of days) {
    const clock = exchangeSession(session)!;
    if (!isFullKibotSession(clock.openAt, clock.closeAt)) throw Error("Short session needs separate price controls");
    const folder = resolve(sourceRoot, session);
    const raw = await nativeCapture(folder, symbol, session, acquire && !historical, fetcher);
    const split = await splitCapture(folder, symbol, session, acquire, fetcher);
    if ([raw, split].some(({ stamp: s }) => !iso(s.capturedAt) || s.capturedAt <= clock.closeAt || s.capturedAt > (sealed?.capturedAt ?? now())))
      throw Error("Private price delivery outside the completed session window");
    if (raw.bar.open !== split.bar.open || raw.bar.close !== split.bar.close) throw Error("Kibot share bases differ");
    pairs.push({ raw, split });
  }
  const reference = await collectMarketHistoryFundReference(root, symbol, days, cashHistory, !acquire, {
    asOf: sealed?.capturedAt,
    fetcher: (input, init) => fetcher(input instanceof Request ? input.url : String(input), init),
  });
  if (reference.prices.length !== pairs.length || pairs.some(({ raw, split }, i) =>
    !kibotPrimaryPriceCheck(days[i], raw.bar, split.bar, reference.prices[i])))
    throw Error("Hourly control differs at open or close or on direction");
  if (cash && !kibotCashBoundary(cash.amount, pairs[0].raw.bar, pairs[0].split.bar, reference.prices[0]))
    throw Error("Hourly control differs at the ex-date boundary");

  const capturedAt = sealed?.capturedAt ?? now();
  const sha256 = digest({ method: historical ? "historical-kibot-hours-v1" : "private-kibot-hours-v1", symbol, days, capturedAt, issuer,
    stamps: pairs.map(({ raw, split }) => [raw.stamp, split.stamp]), independent: reference.proof });
  const checked = { source: PRIVATE_HOURS, capturedAt, sha256 };
  if (sealed && !isDeepStrictEqual(checked, sealed)) throw Error("Private hourly comparison differs from its original");
  const fund: SessionFundProof = {
    symbol, asTraded: pairs.map(p => p.raw.bar),
    selectedBars: reference.prices.map(p => ({ ...exchangeSession(p.session)!, ...p })),
    sources: { kibot: pairs.at(-1)!.raw.stamp, issuer, hours: { ...checked, basis: PRIVATE_HOURS_BASIS } },
    ...(cash && { cashBoundary: { native: stamp(pairs[0].raw.stamp), independent: checked } }),
  };
  if (declared && !isDeepStrictEqual(fund, declared)) throw Error("Private hourly proof differs from the original deliveries");
  if (acquire) await durableJSON(path, checked, true);
  return fund;
}
