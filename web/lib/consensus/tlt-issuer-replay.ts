import { AsyncLocalStorage } from "node:async_hooks";
import { ETF_CASH_SOURCES, type CashDistribution } from "./corporate-adjustment.ts";

// Only a single read-only owner report may reuse Python's decoding of identical bytes.
// The caller must still check the private directory, delivery path, clock and digest
// from disk each time. Do not share a cache with settlement, enrollment or publication.
const reports = new AsyncLocalStorage<Map<string,string>>();
export function withTltReport<T>(fn:()=>Promise<T>):Promise<T> {
  return reports.run(new Map(),fn);
}

function readOriginal(run:()=>string) {
  try { return run(); }
  catch (cause) {
    // No retry for a bad document, a parser failure or an arbitrary killed process.
    const code=(cause as NodeJS.ErrnoException|null)?.code;
    if (!reports.getStore() || (code!=="ETIMEDOUT" && code!=="EAGAIN")) throw cause;
    return run();
  }
}

export function tltCashFromOriginal(digest:string,run:()=>string):CashDistribution[] {
  const cache=reports.getStore();
  const prior=cache?.get(digest);
  const output=prior??readOriginal(run);
  const decoded=JSON.parse(output) as {symbol:string;source:string;sha256:string;cash:CashDistribution[]};
  if (decoded.source!==ETF_CASH_SOURCES.TLT || decoded.symbol!=="TLT" || decoded.sha256!==digest ||
      !Array.isArray(decoded.cash) || !decoded.cash.length)
    throw Error("TLT issuer history could not be reproduced");
  if (cache && !prior && cache.size<32) cache.set(digest,output);
  // Reparse the original response on hits so the caller can never mutate another comparison.
  return decoded.cash;
}
