import { createHash } from "node:crypto";
import { publicDate } from "../public-normalization.ts";
import { inTaiwanWindow } from "./taiwan-month-turn.ts";
import type { Signal } from "./types.ts";

type Stamp = { receivedAt: string; sourceHash: string };
const order = ["calendar", "price", "total", "daily", "apiPrice", "apiTotal"] as const;
export type TaiwanDated = { method: "twse-dated-month-v1" } & Record<(typeof order)[number], Stamp>;

// Both transports are the exchange's own, for the same two government datasets.
// A timestamp is when the complete comparison was available, never the close time.
export function taiwanDatedUrl(date: string, path: "MI_5MINS_HIST" | "MFI94U") {
  return "https://www.twse.com.tw/indicesReport/" + path + "?response=open_data&date=" + date.slice(0, 7).replace("-", "") + "01";
}

export function taiwanDatedIdentity(id: string, date: string, proof: TaiwanDated) {
  if (publicDate(date) !== date || proof.method !== "twse-dated-month-v1" ||
    Object.keys(proof).length !== order.length + 1) throw Error("Invalid TWSE dated transport");
  const stamps = order.map(key => {
    const doc = proof[key];
    if (!doc || Object.keys(doc).length !== 2 || typeof doc.sourceHash !== "string" ||
      !/^[0-9a-f]{64}$/.test(doc.sourceHash) || !Number.isFinite(Date.parse(doc.receivedAt)) ||
      new Date(doc.receivedAt).toISOString() !== doc.receivedAt ||
      (key !== "calendar" && !inTaiwanWindow(date, doc.receivedAt)))
      throw Error("Invalid TWSE dated receipt");
    return [doc.receivedAt, doc.sourceHash];
  });
  const retrievedAt = stamps.slice(1).map(pair => pair[0]).sort().at(-1)!;
  if (proof.calendar.receivedAt > retrievedAt) throw Error("TWSE calendar postdates delivery");
  const sha256 = createHash("sha256").update(JSON.stringify([proof.method, id, date, ...stamps])).digest("hex");
  return { retrievedAt, sha256 };
}

export const DATED_METHOD = "Same TWSE dataset in the exchange’s dated monthly file. Compare every preceding session with OpenAPI and both closes with the daily report, including each signed change and rounded percentage. Convert ROC dates to Gregorian dates. Datasets 11755, 11871 and 11555 at data.gov.tw.";
export const DATED_LIMIT = "The two Taiwan indices describe one equity market. The final receipt time records when all six files were available. No separate release time is supplied.";

export function validateTaiwanDated(s: Signal) {
  const date = s.source.observedAt;
  if (!s.twseDated || s.twseMonthStart !== undefined || !date || s.status !== "available" ||
    (s.id !== "twse-taiex-price" && s.id !== "twse-taiex-return") || s.series.length < 2 ||
    s.source.approvedAt !== undefined || s.source.vintageAt !== undefined ||
    s.methodology !== DATED_METHOD || s.limitation !== DATED_LIMIT)
    throw Error("Invalid TWSE dated publication");
  const { retrievedAt, sha256 } = taiwanDatedIdentity(s.id, date, s.twseDated);
  if (s.source.retrievedAt !== retrievedAt || s.source.sha256 !== sha256)
    throw Error("TWSE dated publication differs from the six source receipts");
}
