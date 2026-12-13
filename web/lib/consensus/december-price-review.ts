import type { CashDistribution } from "./corporate-adjustment.ts";
import { exchangeSession, exchangeSessions } from "./exchange-calendar.ts";
import { compareHoldingPeriods } from "./holding-periods.ts";
import { kibotCashBoundary, kibotPrimaryPriceCheck } from "./kibot-eod-primary.ts";
import { RANGE_FUNDS, type RangeFund } from "./regular-session-range.ts";

type Bar = { session: string; open: number; close: number };
type Tape = { raw: Bar[]; splits: Bar[] };
export const EOD_REVIEW_DAYS = exchangeSessions("2026-11-12","2026-12-11");
const bp = (value:number, reference:number) => Math.abs(value / reference - 1) * 10_000;
const same = (a:Bar, b:Bar) => a.open === b.open && a.close === b.close;

function complete(bars: Bar[], days: string[]) {
  if (bars.length !== days.length || bars.some((bar,i) => bar.session !== days[i] ||
      ![bar.open,bar.close].every(n => Number.isFinite(n) && n > 0)))
    throw Error("Incomplete, mistimed or invalid ETF price tape");
  return bars.map(bar => ({ ...exchangeSession(bar.session)!, open:bar.open, close:bar.close }));
}

/** Private evaluation on a fixed calendar. Never returns a price, label, signed return or settlement. */
export function compareDecemberPriceTapes(fund: RangeFund, sample:Tape, reference:Tape, cash:CashDistribution[]) {
  if (!RANGE_FUNDS.includes(fund) || EOD_REVIEW_DAYS.length !== 21) throw Error("Unknown price comparison scope");
  return comparePrivatePriceTapes(fund, EOD_REVIEW_DAYS, sample, reference, cash);
}

/** A separate complete calendar may be checked without changing the locked December comparison. */
export function comparePrivatePriceTapes(fund: RangeFund, days:string[], sample:Tape, reference:Tape, cash:CashDistribution[]) {
  if (!RANGE_FUNDS.includes(fund) || days.length < 21 || days.length > 100 ||
      days.join() !== exchangeSessions(days[0],days.at(-1)!).join()) throw Error("Incomplete private comparison calendar");
  const a = complete(sample.raw,days), b = complete(reference.raw,days);
  complete(sample.splits,days);
  complete(reference.splits,days);
  const cashChecks = cash.map(({session,amount},i) => {
    const pos = days.indexOf(session);
    if (pos < 1 || (i > 0 && cash[i-1].session >= session) || !Number.isFinite(amount) || amount <= 0)
      throw Error("Expected unique, ordered ex-dates with verified preceding closes");
    const prior = pos - 1;
    return { session, verified:same(b[prior],reference.splits[prior]) &&
      kibotCashBoundary(amount,a[prior],sample.splits[prior],b[prior]) };
  });
  const checks = a.map((row,i) => {
    const r = b[i];
    const open = bp(row.open,r.open), close = bp(row.close,r.close);
    const early = Date.parse(row.closeAt) - Date.parse(row.openAt) !== 390 * 60_000;
    const disagreement = [];
    if (!same(row,sample.splits[i])) disagreement.push("sample_share_basis");
    if (!same(r,reference.splits[i])) disagreement.push("reference_share_basis");
    if (open > 3) disagreement.push("open");
    if (close > 15) disagreement.push("close");
    if (Math.sign(row.close-row.open) !== Math.sign(r.close-r.open)) disagreement.push("direction");
    if (cashChecks.some(c => c.session === row.session && !c.verified)) disagreement.push("ex_date_basis");
    if (!early && !disagreement.length && !kibotPrimaryPriceCheck(row.session,row,sample.splits[i],r))
      throw Error("Regular price test differs from the subscriber checker");
    return { session:row.session, early, open, close, disagreement };
  });
  const holding = compareHoldingPeriods(days,a,b,cash);
  const windows = (horizon:"weekly"|"monthly") => {
    const group = holding.filter(row => row.horizon === horizon);
    if (group.length !== days.length - (horizon === "weekly" ? 4 : 20)) throw Error("Incomplete holding calendar");
    const details = group.map(w => {
      const inside = checks.filter(r => r.session >= w.from && r.session <= w.through);
      const agrees = w.vendorDirection === w.referenceDirection;
      return { from:w.from, through:w.through, agrees, cashBasis:w.cashBasisVerified,
        includesEarlyClose:inside.some(r => r.early),
        withinLimits:agrees && w.cashBasisVerified && inside.every(r => !r.disagreement.length) };
    });
    return { checked:details.length, agreeing:details.filter(w => w.agrees).length,
      withinLimits:details.filter(w => w.withinLimits).length,
      withShortSession:details.filter(w => w.includesEarlyClose).length,
      exceptions:details.filter(w => !w.withinLimits) };
  };
  return { fund, checked:checks.length,
    dailyAgreement:checks.filter(r => !r.disagreement.includes("direction")).length,
    withinLimits:checks.filter(r => !r.disagreement.length).length,
    regularWithinLimits:checks.filter(r => !r.early && !r.disagreement.length).length,
    earlyCloseNeedsExecutionProof:checks.filter(r => r.early).map(r => r.session),
    maxOpenBp:+Math.max(...checks.map(c => c.open)).toFixed(4),maxCloseBp:+Math.max(...checks.map(c => c.close)).toFixed(4),
    exceptions:checks.filter(r => r.disagreement.length).map(({session,disagreement}) => ({session,disagreement})),
    cashChecks, weekly:windows("weekly"), monthly:windows("monthly") };
}
