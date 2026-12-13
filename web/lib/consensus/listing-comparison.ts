import { adjustETFPrices, type CashDistribution } from "./corporate-adjustment.ts";
import { exchangeSession, exchangeSessions } from "./exchange-calendar.ts";
import { readVerifiedPrivateRegularDaily } from "./free-regular-daily.ts";
import { firstRateIssuerActionProof } from "./market-history-actions.ts";
import { loadListingCloses, loadTltDailySplits, type NasdaqFund } from "./market-history-auctions.ts";
import { checkSavedCrossVolumes } from "./short-cross-volumes.ts";
import { readTltIssuer } from "./market-history-settlement.ts";

type Bar = { session: string; open: number; close: number };
type Closing = NonNullable<Awaited<ReturnType<typeof loadListingCloses>>>;
const now = () => new Date().toISOString();
const shift = (d: string, days: number) => new Date(Date.parse(d) + days * 86_400_000).toISOString().slice(0,10);

/** One bounded batch per completed exchange week. Weekends do not initiate a second retrieval. */
export function completedListingWindow(last: string) {
  if (!exchangeSession(last)) throw Error("Expected a completed exchange session");
  const friday = shift(last, 5 - new Date(last).getUTCDay());
  const thisWeek = exchangeSessions(shift(friday, -4), friday);
  const through = thisWeek.at(-1)! <= last ? thisWeek.at(-1)! : exchangeSessions(shift(friday,-11), shift(friday,-7)).at(-1)!;
  const days = exchangeSessions(shift(through, -35), through).slice(-16);
  if (days.length !== 16) throw Error("Insufficient session history for Nasdaq comparison");
  return { from: days[0], through };
}

function validDays(bars: Bar[], days: string[]) {
  if (bars.length !== days.length || bars.some((r,i) => r.session !== days[i] ||
      ![r.open,r.close].every(p => Number.isFinite(p) && p > 0))) throw Error("Different or invalid Nasdaq session sets");
}

/** Compare the prices without substituting a listing cross for a continuous close. */
export function compareListingExecutions(daily: Bar[], listing: Closing) {
  const days = exchangeSessions(listing.from, listing.through);
  validDays(daily, days);
  if (listing.rows.length !== days.length || listing.rows.some((r,i) => r.session !== days[i] ||
      !Number.isFinite(r.price) || r.price <= 0)) throw Error("Incomplete Nasdaq execution set");
  const directionDifferences: string[] = [], closeDifferences: string[] = [], earlyCloses: string[] = [];
  daily.forEach(({session,open,close}, i) => {
    const auction = listing.rows[i];
    if (Math.sign(close-open) !== Math.sign(auction.price-open)) directionDifferences.push(session);
    if (Math.abs(close / auction.price - 1) * 10000 > 15) closeDifferences.push(session);
    if (auction.earlyClose) earlyCloses.push(session);
  });
  return { fund: listing.symbol, checked: days.length, earlyCloses, directionDifferences, closeDifferences,
    listingReceipt: listing.sha256, listingRetrievedAt: listing.receivedAt };
}

export function compareTltShareBasis(daily: Bar[], splits: Bar[], listing: Closing, cash: CashDistribution[]) {
  const days = exchangeSessions(listing.from, listing.through);
  if (listing.symbol !== "TLT") throw Error("Comparison requires TLT closing executions");
  compareListingExecutions(daily, listing);
  validDays(splits, days);
  const basisDifferences = days.filter((_,i) => daily[i].open !== splits[i].open || daily[i].close !== splits[i].close);
  const exDates = cash.map(c => c.session);
  if (basisDifferences.length || exDates.includes(days[0])) {
    return { basisDifferences, exDates, status: basisDifferences.length ? "share_basis_difference" : "prior_close_required" };
  }
  const adjusted = [false, true].map(useAuction => adjustETFPrices(daily.map((r,i) => ({
    ...exchangeSession(r.session)!, ...r, close: useAuction ? listing.rows[i].price : r.close,
  })), cash, []));
  const windows = days.slice(4);
  const differentEndDates = windows.filter((_, i) => {
    const [first, second] = adjusted.map(prices => Math.sign(prices[i+4].close - prices[i].open));
    return first !== second;
  });
  return { status: "compared", basisDifferences, exDates, fiveSessionWindows: windows.length, differentEndDates };
}

/** The caller holds the publication lock. Only receipt IDs and comparisons leave the private ledger. */
export async function reviewListingWindow(root: string, {from,through}: {from:string;through:string},
  { live = false, dailyCutoff = now(), signal }: { live?:boolean;dailyCutoff?:string;signal?:AbortSignal } = {}) {
  const daily = await readVerifiedPrivateRegularDaily(root, dailyCutoff);
  const selected = (symbol: NasdaqFund) => daily.find(r => r.fund === symbol)!.bars
    .filter(r => r.session >= from && r.session <= through);
  const days = exchangeSessions(from, through);
  const shortSessionVolumes: Awaited<ReturnType<typeof checkSavedCrossVolumes>> = [];
  const result = { shortSessionVolumes, scope: "private-listing-comparison", from, through, settlement: false, openingExecutions: false,
    dailyReceipt: daily[0].receiptSha256 };
  const executions = [];
  const unavailable: string[] = [];
  let tlt: Closing | null = null;
  for (const symbol of ["QQQ","TLT"] as const) {
    const bars = selected(symbol);
    validDays(bars, days);
    try {
      const listing = await loadListingCloses(root, symbol, from, through, {live,signal});
      if (!listing) { unavailable.push(symbol + "_close_missing"); continue; }
      executions.push(compareListingExecutions(bars, listing));
      const crossChecks = await checkSavedCrossVolumes(root, listing);
      shortSessionVolumes.push(...crossChecks);
      for (const cross of crossChecks)
        if (cross.status==="difference" || cross.status==="unverified")
          unavailable.push(symbol+"_cross_volume_"+cross.status+"_"+cross.session);
      if (symbol === "TLT") tlt = listing;
    } catch { unavailable.push(symbol + "_close_unverified"); }
  }
  if (!tlt) return { ...result, executions, unavailable };
  const splits = await loadTltDailySplits(root, from, through, {live,signal}).catch(() => null);
  if (!splits) unavailable.push("TLT_split_control");
  const issuer = await readTltIssuer(root, {kind:"firstrate", session:through}, now()).catch(() => null);
  if (!issuer || issuer.capturedAt <= exchangeSession(through)!.closeAt || issuer.cash[0].session > from) {
    unavailable.push("TLT_issuer_history");
    return { ...result, executions, unavailable };
  }
  if (!splits) return { ...result, executions, unavailable };
  const action = await firstRateIssuerActionProof(root, "TLT", from, through, issuer.cash, !live, {signal}).catch(() => null);
  const cash = issuer.cash.filter(r => r.session >= from && r.session <= through);
  if (!action || action.primaryCount !== cash.length || action.issuerMirrorCount !== 0) {
    unavailable.push("TLT_independent_cash");
    return { ...result, executions, unavailable };
  }
  const tltComparison = compareTltShareBasis(selected("TLT"), splits.bars, tlt, cash);
  return { ...result, executions, unavailable, tltComparison: { ...tltComparison, issuerReceipt: issuer.sha256,
    issuerCapturedAt: issuer.capturedAt, actionReceipt: action.sha256, splitReceipt: splits.sha256 } };
}
