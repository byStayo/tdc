import { isDeepStrictEqual } from "node:util";
import { contractsForSymbol, PUBLIC_CONTRACT_CODES } from "../public-normalization.ts";
import type { PublicDocument } from "./calendars.ts";
import { reportFrequency, twiceWeekly } from "./cftc-cadence.ts";
import { validateCftcProvenance } from "./cftc-provenance.ts";
import { releaseRow } from "./cftc-release-clocks.ts";
import {
  equityFunds, originalSignal, replayPublicOriginal, retainPublicOriginal, signed,
  type OriginalChange, type OriginalSnapshot,
} from "./public-original-receipt.ts";
import type { Instrument } from "./types.ts";

const provider = "cftc-managers";
const managerFunds=[...equityFunds,"TLT"] as const;
type Fund = (typeof managerFunds)[number];

export function positioningURL() {
  const url = new URL("https://publicreporting.cftc.gov/resource/gpe5-46if.json");
  url.searchParams.set("$limit", "300");
  url.searchParams.set("$order", "report_date_as_yyyy_mm_dd DESC");
  url.searchParams.set(
    "$where",
    `cftc_contract_market_code in (${PUBLIC_CONTRACT_CODES.map((code) => `'${code}'`).join(",")})`,
  );
  url.searchParams.set(
    "$select",
    "id,report_date_as_yyyy_mm_dd,contract_market_name,market_and_exchange_names,cftc_contract_market_code,contract_units,open_interest_all,asset_mgr_positions_long,asset_mgr_positions_short,lev_money_positions_long,lev_money_positions_short,dealer_positions_long_all,dealer_positions_short_all,futonly_or_combined,:created_at,:updated_at",
  );
  return url.href;
}

function funds(instrument: Instrument) {
  return managerFunds.filter(fund => instrument === "MARKET" ? fund !== "TLT" : instrument === fund);
}

// The row decoder validates native Futures Only identity, counts and both Socrata clocks.
// A conflict, absent clock or future revision cannot be skipped to expose an earlier pair.
function nativeSeries(rows: unknown, fund: Fund, receivedAt: string, purpose: "capture" | "vote" = "vote") {
  if (!Array.isArray(rows) || !rows.length || rows.length > 300) throw Error("Invalid TFF delivery size");
  const [code] = contractsForSymbol(fund);
  const series = rows.filter(row => row?.cftc_contract_market_code === code).map(releaseRow)
    .sort((a,b) => a.date.localeCompare(b.date));
  // The agency sometimes moves a Tuesday observation for a holiday. Retain
  // that delivery for the published comparison. Keep the signed seven-day rule.
  const gap=series.length<2?0:(Date.parse(series.at(-1)!.date)-Date.parse(series.at(-2)!.date))/86_400_000;
  const previous = series.at(-2), current = series.at(-1);
  const shorter = previous && current && reportFrequency(previous.date, current.date,
    previous.createdAt, current.createdAt) === twiceWeekly;
  if (series.length < 2 || series.some((row,i) => row.contract !== code || row.updatedAt > receivedAt ||
      (i && series[i-1].date === row.date)) ||
      series.at(-2)!.createdAt > series.at(-1)!.createdAt ||
      (purpose==="vote" ? gap!==7 : !shorter && (gap<5 || gap>9)))
    throw Error("Invalid TFF delivery observations");
  return series;
}

/** Called only by the authored collector after a bounded public response, never by replay. */
export async function retainCftcOriginal(root: string, doc: PublicDocument, rows: unknown[]) {
  if (!managerFunds.some(fund => {
    try { return nativeSeries(rows, fund, doc.retrievedAt, "capture").length >= 2; } catch { return false; }
  })) return;
  await retainPublicOriginal(root, provider, positioningURL(), doc);
}

function fundChange(snapshot: OriginalSnapshot, fund: Fund) {
  const [code] = contractsForSymbol(fund);
  const issued = originalSignal(snapshot, `cftc-${code}-asset`, 14);
  if (!issued) return null;
  const { signal, through, receivedAt, sourceHash } = issued;
  const { source, series } = signal;
  const prior = series.at(-2)!, current = series.at(-1)!;
  if (!source.releasedAt || !source.vintageAt || source.approvedAt !== undefined ||
      source.name !== "CFTC · TFF futures only" || source.frequency !== "weekly" ||
      source.attribution !== "US Commodity Futures Trading Commission" ||
      source.usage !== "Official public observations; modifications attributed to The Daily Consensus" ||
      signal.family !== "institutions" || signal.unit !== "% OI" || signal.directionalInstruments !== undefined ||
      !isDeepStrictEqual(signal.instruments, fund === "TLT" ? ["TLT"] : ["MARKET", fund]) || series.length > 300 ||
      series.some(p => Math.abs(p.value) > 100) ||
      Date.parse(through) - Date.parse(prior.date) !== 7 * 86_400_000 ||
      !isDeepStrictEqual(signal.metrics, [{ label: "Net position / open interest", value: current.value, unit: "%", date: through }]))
    return null;
  validateCftcProvenance(signal);
  return { signal, from: prior.date, through, receivedAt, sourceHash,
    releasedAt: source.releasedAt, value: current.value - prior.value };
}

/** Public arithmetic only. Require verifyCftcOriginal on the same issue before admission.
 * One fund uses percentage points. MARKET uses the sum of four aligned signs. */
export function extractCftcChange(snapshot: OriginalSnapshot, instrument: Instrument): OriginalChange | null {
  try {
    const changes = funds(instrument).map(fund => fundChange(snapshot, fund));
    const first = changes[0];
    if (!first || changes.some(row => !row || row.from !== first.from || row.through !== first.through ||
        row.receivedAt !== first.receivedAt || row.sourceHash !== first.sourceHash)) return null;
    const { from, through, receivedAt, sourceHash } = first;
    const value = instrument === "MARKET" ? changes.reduce((total, row) => total + signed(row!.value), 0) : first.value;
    const releasedAt = changes.map(row => row!.releasedAt).sort().at(-1)!;
    return { releaseKey: `cftc-managers:${instrument}:${through}`, from, through, receivedAt, releasedAt, sourceHash,
      value, direction: signed(value) };
  } catch { return null; }
}

export async function verifyCftcOriginal(root: string, snapshot: OriginalSnapshot, instrument: Instrument): Promise<boolean> {
  try {
    const change = extractCftcChange(snapshot, instrument);
    if (!change) return false;
    const rows: unknown = JSON.parse(await replayPublicOriginal(root, provider, positioningURL(), change));
    return funds(instrument).every(fund => {
      const issued = fundChange(snapshot, fund);
      const native = nativeSeries(rows, fund, change.receivedAt);
      const current = native.at(-1)!;
      return !!issued && current.createdAt === issued.releasedAt && current.updatedAt === issued.signal.source.vintageAt &&
        isDeepStrictEqual(issued.signal.series, native.map(({ date, sharePercent }) => ({ date, value: sharePercent })));
    });
  } catch { return false; }
}
