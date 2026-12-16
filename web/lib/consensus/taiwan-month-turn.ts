import { publicDate } from "../public-normalization.ts";
import { exchangeSession, hasReviewedCalendar } from "./exchange-calendar.ts";
import type { Signal } from "./types.ts";

type Delivery = { receivedAt: string; sourceHash: string };
export type TaiwanMonthTurn = {
  method: "twse-total-return-month-turn-v1";
  current: Delivery;
  previous: Delivery;
  confirmation: Delivery;
};

export function previousTaiwanMonth(date: string) {
  if (!date || publicDate(date) !== date) throw Error("Invalid TWSE session date");
  const month = Date.parse(date.slice(0, 7) + "-01") - 86_400_000;
  return new Date(month).toISOString().slice(0, 7);
}

export function priorTaiwanURL(date: string) {
  return "https://www.twse.com.tw/indicesReport/MFI94U?response=open_data&date=" +
    previousTaiwanMonth(date).replace("-", "") + "01";
}

export function inTaiwanWindow(date: string, at: string) {
  const us = hasReviewedCalendar(date) && exchangeSession(date);
  return !!us && typeof at === "string" && Number.isFinite(Date.parse(at)) &&
    new Date(at).toISOString() === at && at >= date + "T05:30:00.000Z" && at < us.openAt;
}

function precision(n: number) {
  const units = Math.round(n * 100);
  return Number.isSafeInteger(units) && units > 0 && units / 100 === n;
}

/** Part of the frozen daily transform. Private replay is separately required
 * for publication, intake and release. A date in a different month alone is never proof. */
export function validTaiwanTurn(s: Signal) {
  const proof = s.twseMonthStart;
  const [before, after] = s.series;
  if (s.id !== "twse-taiex-return" || !proof || proof.method !== "twse-total-return-month-turn-v1" ||
      Object.keys(proof).sort().join() !== "confirmation,current,method,previous" ||
      s.series.length !== 2 || !before?.date || !after?.date || publicDate(before.date) !== before.date ||
      publicDate(after.date) !== after.date || s.source.observedAt !== after.date ||
      before.date.slice(0, 7) !== previousTaiwanMonth(after.date) ||
      Date.parse(after.date) - Date.parse(before.date) > 16 * 86_400_000 ||
      !precision(before.value) || !precision(after.value)) return false;
  const deliveries = [proof.current, proof.previous, proof.confirmation];
  return deliveries.every(d => d && Object.keys(d).sort().join() === "receivedAt,sourceHash" &&
    inTaiwanWindow(after.date, d.receivedAt) && typeof d.sourceHash === "string" &&
    /^[0-9a-f]{64}$/.test(d.sourceHash) && !/^0+$/.test(d.sourceHash)) &&
    new Set(deliveries.map(d => d.sourceHash)).size === 3 &&
    s.source.retrievedAt === deliveries.map(d => d.receivedAt).sort().at(-1);
}
