import { extendedResearchSessions } from "./extended-research-calendar.ts";
import { oneDay, pairPolicy, type PairSeries } from "./paired-flow-source.ts";

const windows = [
  ["2025-09-01", "2025-11-30"],
  ["2025-12-01", "2026-02-28"],
  ["2026-03-01", "2026-05-31"],
  ["2026-06-01", "2026-08-31"],
] as const;
const dates = extendedResearchSessions("2025-09-01", "2026-09-01");
const periods = windows.map(([start, end]) => ({
  start, end, orders: dates.flatMap((date, i) =>
    date >= start && date <= end ? [{ nav: date, next: dates[i + 1] }] : []),
}));
type Filing = {
  symbol: string; registrantCik: number; seriesId: string; classId: string; accession: string;
  periodStart: string; periodEnd: string; currency: string; netShareSalesUsd: string;
  shareSalesUsd: string; redemptionsUsd: string; distributionReinvestmentsUsd: string;
};
type Series = Record<string, { filings: Filing[] }>;
type Difference = { computed: bigint; reported: bigint; days: number };
// The upstream reader permits up to twelve decimal places. Avoid dollar rounding
// before differencing, including when the reported net is within a cent of zero.
const unit = 1_000_000_000_000n;
function dollars(raw: string, signed = false) {
  if (typeof raw !== "string" || !/^-?\d{1,26}(?:\.\d{1,12})?$/.test(raw) || (!signed && raw.startsWith("-")))
    throw Error("Unrecognized B.6 amount");
  const [integer, fraction = ""] = raw.replace(/^-/, "").split(".");
  return (BigInt(integer) * unit + BigInt(fraction.padEnd(12, "0"))) * (raw.startsWith("-") ? -1n : 1n);
}

function measure(values: (Difference | null)[]) {
  const present = values.filter((v): v is Difference => v !== null);
  const abs = (n: bigint) => n < 0n ? -n : n;
  const sign = (n: bigint) => n === 0n ? 0 : n > 0n ? 1 : -1;
  return {
    expected: values.length, complete: present.length, missing: values.length - present.length,
    sameSign: present.filter(v => sign(v.computed) === sign(v.reported)).length,
    roundingMatches: present.filter(v => 2n * abs(v.computed - v.reported) <= unit * BigInt(v.days)).length,
  };
}

/** Only call with the original readPairs packet and verified SEC child output. */
export function reconcileFilings(history: PairSeries[], filings: Series) {
  if (Object.keys(filings).length !== 10) throw Error("Expected ten filed classes");
  const accessions = new Set<string>();
  const funds: (Difference | null)[] = [], pairs: (Difference | null)[] = [];
  const gaps: { ticker: string; period: string; missingOrderDates: string[] }[] = [];
  const signDifferences: { ticker: string; period: string }[] = [];
  let reinvested = 0;
  function leg(item: typeof pairPolicy.pairs[number]["long"], period: typeof periods[number]) {
    const { ticker, series, shareClass } = item;
    const sources = history.filter(s => s.ticker === ticker);
    const source = sources[0], reports = filings[ticker]?.filings;
    const selected = reports?.filter(r => r.periodEnd === period.end);
    const r = selected?.[0];
    if (sources.length !== 1 || source.series !== series || source.issuer !== "ProShares" || source.desk !== "leverage"
        || reports?.length !== 4 || selected.length !== 1 || r.registrantCik !== 1174610 || r.symbol !== ticker
        || r.seriesId !== series || r.classId !== shareClass || r.periodStart !== period.start || r.currency !== "USD"
        || !/^\d{10}-\d{2}-\d{6}$/.test(r.accession) || accessions.has(r.accession))
      throw Error("Filing and registered daily source disagree for " + ticker);
    accessions.add(r.accession);
    const reported = dollars(r.shareSalesUsd) - dollars(r.redemptionsUsd);
    if (reported !== dollars(r.netShareSalesUsd, true)) throw Error("Incorrect filed net");
    if (dollars(r.distributionReinvestmentsUsd) > 0n) reinvested++;
    let computed = 0n;
    const missingOrderDates: string[] = [];
    for (const { nav, next } of period.orders) {
      const amount = oneDay(source, next, nav);
      if (amount === null) missingOrderDates.push(nav);
      else computed += BigInt(amount) * unit;
    }
    if (missingOrderDates.length) {
      gaps.push({ ticker, period: period.end, missingOrderDates });
      return null;
    }
    const result = { computed, reported, days: period.orders.length };
    if (!measure([result]).sameSign) signDifferences.push({ ticker, period: period.end });
    return result;
  }
  const byMarket = pairPolicy.pairs.map(({ fund, long, inverse }) => {
    const quarterly = periods.map(period => {
      const a = leg(long, period), b = leg(inverse, period);
      funds.push(a, b);
      return a && b ? { computed: a.computed - b.computed, reported: a.reported - b.reported, days: a.days + b.days } : null;
    });
    pairs.push(...quarterly);
    return { fund, ...measure(quarterly) };
  });
  return {
    source: "Computed by ETFIQ https://etfiq.com/flows/ and SEC Form N-PORT B.6",
    ordersPerFund: dates.length - 1, funds: measure(funds), pairs: measure(pairs),
    nonzeroReinvestmentReports: reinvested, gaps, signDifferences, byMarket, votesAdded: 0,
  };
}
