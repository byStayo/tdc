import { isDeepStrictEqual } from "node:util";
import type { PublicDocument } from "./calendars.ts";
import { policyCsv } from "./policy.ts";
import { replayPublicOriginal, retainPublicOriginal } from "./public-original-receipt.ts";
import { taiwanObservations, taiwanMonthSeal, TWSE_SERIES, twseURL, validateTaiwan } from "./taiwan.ts";
import { taiwanTurnAttribution } from "./taiwan-attribution.ts";
import { priorTaiwanURL, previousTaiwanMonth, type TaiwanMonthTurn } from "./taiwan-month-turn.ts";
import { datedSectorCsv, twseIndexBucket, twseSectorUrls } from "./twse-sector.ts";
import type { Signal } from "./types.ts";

const name = "發行量加權股價報酬指數";
const spec = TWSE_SERIES[1];

/** The archive supplies the prior level. Never invert the daily move to invent it.
 * The second table must independently report the same level, delta and rounded return. */
export function matchTaiwanTurn(date: string, current: string, archive: string, daily: string) {
  const rows = taiwanObservations(current, spec, date + "T23:59:59.999Z");
  if (rows.length !== 1 || rows[0].date !== date) throw Error("Expected the first dated TAIEX return observation");
  const [columns, ...month] = policyCsv(archive.replace(/^\uFEFF/, ""));
  if (columns?.length !== 2 || columns[0] !== "日　期" || columns[1] !== name ||
      !month.length || month.length > 31 || month.some((r,i) => r.length !== 2 ||
        !/^\d{7}$/.test(r[0]) || !/^\d+\.\d{2}$/.test(r[1]) || (i > 0 && r[0] <= month[i-1][0])))
    throw Error("Invalid previous TAIEX return month");
  const native = month.map(([Date, TAIEXTotalReturnIndex]) => ({Date, TAIEXTotalReturnIndex}));
  const prior = taiwanObservations(JSON.stringify(native), spec, date + "T00:00:00.000Z").at(-1)!;
  if (prior.date.slice(0, 7) !== previousTaiwanMonth(date) || Date.parse(date) - Date.parse(prior.date) > 16 * 86_400_000)
    throw Error("Wrong or incomplete TAIEX archive month");
  const values = datedSectorCsv(daily, date).filter(r => r[0] === name);
  if (values.length !== 1) throw Error("Missing or duplicated TWSE daily return index");
  const {close, change, percent} = twseIndexBucket(values[0]);
  if (rows[0].value !== close / 100 || prior.value !== (close - change) / 100 ||
      Math.abs(percent - 10_000 * change / (close - change)) > 0.5 + 1e-10)
    throw Error("Prior and current TAIEX observations disagree with the daily return report");
  return [prior, rows[0]];
}

export async function joinTaiwanTurn(root: string, signal: Signal, current: PublicDocument,
  read: (url: string) => Promise<PublicDocument>, now: () => string) {
  const date = signal.source.observedAt!;
  const monthURL = priorTaiwanURL(date), dailyURL = twseSectorUrls(date).csv;
  const previous = await read(monthURL);
  const confirmation = await read(dailyURL);
  const series = matchTaiwanTurn(date, current.text, previous.text, confirmation.text);
  if (!isDeepStrictEqual(signal.series, series.slice(1)) || current.sha256 !== signal.source.sha256 ||
      current.retrievedAt !== signal.source.retrievedAt) throw Error("Mismatched current TWSE original");
  const delivery = (doc: PublicDocument) => ({ receivedAt: doc.retrievedAt, sourceHash: doc.sha256 });
  const proof: TaiwanMonthTurn = {
    method: "twse-total-return-month-turn-v1",
    current: delivery(current), previous: delivery(previous), confirmation: delivery(confirmation),
  };
  const retrievedAt = [current, previous, confirmation].map(d => d.retrievedAt).sort().at(-1)!;
  if (retrievedAt > now()) throw Error("Future TWSE source receipt");
  const change = (series[1].value / series[0].value - 1) * 100;
  const joined: Signal = {
    ...signal, series, twseMonthStart: proof,
    metrics: [...signal.metrics, { label: "Observed-session change", value: change, unit: "%", date }],
    summary: `TAIEX total-return index closed at ${series[1].value.toFixed(2)} on ${date}. Its change since ${series[0].date} matches the daily exchange report.`,
    methodology: "Compare the first total-return index close with the final close in the exchange’s prior monthly file. Verify both levels, the signed change and the rounded percentage against the daily closing report. TWSE datasets https://data.gov.tw/dataset/11871 and https://data.gov.tw/dataset/11555.",
    limitation: "This measures Taiwan listed equities with distributions reinvested. The exchange supplies a session date. Availability uses the last of three receipts.",
    source: { ...signal.source, retrievedAt, sha256: taiwanMonthSeal(proof), attribution: taiwanTurnAttribution(series[0].date, date) },
  };
  validateTaiwan(joined);
  await retainPublicOriginal(root, "twse-return-month", monthURL, previous);
  await retainPublicOriginal(root, "twse-return-daily", dailyURL, confirmation);
  await verifyTaiwanTurn(root, joined, retrievedAt);
  return joined;
}

/** Checked before publication even for context-only rows, without refetching. */
export async function verifyTaiwanTurn(root: string, signal: Signal, cutoff: string) {
  validateTaiwan(signal);
  const proof = signal.twseMonthStart, date = signal.source.observedAt;
  if (!proof || !date || signal.source.retrievedAt > cutoff) throw Error("TWSE month receipts outside collection");
  const [current, previous, daily] = await Promise.all([
    replayPublicOriginal(root, "twse-taiex-return", twseURL(spec), proof.current),
    replayPublicOriginal(root, "twse-return-month", priorTaiwanURL(date), proof.previous),
    replayPublicOriginal(root, "twse-return-daily", twseSectorUrls(date).csv, proof.confirmation),
  ]);
  if (!isDeepStrictEqual(matchTaiwanTurn(date, current, previous, daily), signal.series))
    throw Error("TWSE month boundary differs from retained originals");
}
