import { createHash } from "node:crypto";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import {
  INTERNATIONAL_FUNDS, INTERNATIONAL_ID, internationalSignal, type InternationalFund,
} from "./international-equity.ts";
import { fetchDailyPreview, parseDailyPreview, priorRegularDay, type DailyDelivery } from "./regular-daily-delivery.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import type { Signal } from "./types.ts";

export const internationalIds: Readonly<Record<InternationalFund, number>> = Object.freeze({VXUS: 12378, VGK: 12155, VPL: 12284, VWO: 12375, EWC: 3922});
export const internationalReturn = (open: number, close: number) => Number((100 * (close / open - 1)).toFixed(1)) || 0;
const method = "international-equities-v1";
const folder = (root: string) => join(root, ".consensus/private-market-history", method);
export const internationalFile = (root: string, session: string) => join(folder(root), session + ".json");
const now = () => new Date().toISOString();
type Delivery = DailyDelivery<InternationalFund>;
type Packet = {method: string; session: string; deliveries: Delivery[]};
type Receipt = {packet: Packet; sha256: string};
const digest = (packet: Packet) => createHash("sha256").update(JSON.stringify(packet)).digest("hex");

function replay({packet, sha256}: Receipt, cutoff: string) {
  const target = priorRegularDay(cutoff);
  if (sha256 !== digest(packet) || packet.method !== method || packet.session !== target ||
      packet.deliveries.length !== INTERNATIONAL_FUNDS.length)
    throw Error("International equity collection differs from its receipt");
  const history = INTERNATIONAL_FUNDS.map((fund, i) =>
    parseDailyPreview(packet.deliveries[i], fund, internationalIds[fund], target, cutoff));
  // Require the same sequence for each fund. An incomplete current-day
  // preview has already been removed by the shared regular-session parser.
  if (history.some(series => series.length !== history[0].length || series.at(-1)?.session !== target))
    throw Error("International equity session windows do not match");
  const values = history.map(series => {
    const {open, close} = series.at(-1)!;
    return internationalReturn(open, close);
  });
  const stamp = packet.deliveries.map(d => d.retrievedAt).sort().at(-1)!;
  return internationalSignal(target, values, stamp, sha256);
}

export async function loadInternationalFunds(root: string, cutoff = now()) {
  const record = await readResearchReceipt<Receipt>(internationalFile(root, priorRegularDay(cutoff)));
  if (!record) throw Error("Missing international fund receipt for " + priorRegularDay(cutoff));
  return replay(record, cutoff);
}

export async function verifyInternationalOriginals(root: string, signals: Signal[], cutoff: string) {
  const declared = signals.find(s => s.id === INTERNATIONAL_ID);
  if (declared && !isDeepStrictEqual(declared, await loadInternationalFunds(root, cutoff)))
    throw Error("International equity summary differs from the original responses");
}

/** Pin the entire five-fund source packet only after all five deliveries pass. */
export async function preserveInternationalOriginals(root: string, deliveries: Delivery[]) {
  const cutoff = now(), session = priorRegularDay(cutoff);
  const packet = {method, session, deliveries};
  const record = {packet, sha256: digest(packet)};
  replay(record, cutoff);
  await durableDirectory(folder(root), 0o700);
  try {
    await durableJSON(internationalFile(root, session), record, true);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  return loadInternationalFunds(root, cutoff);
}

export async function collectInternationalFunds(root: string, fetcher: typeof fetch = fetch) {
  const cutoff = now(), session = priorRegularDay(cutoff);
  const existing = await readResearchReceipt<Receipt>(internationalFile(root, session));
  if (existing) return replay(existing, cutoff);
  const deliveries: Delivery[] = [];
  // One request per fund. Stop the group on throttling or a malformed reply.
  for (const fund of INTERNATIONAL_FUNDS) {
    const response = await fetchDailyPreview(fund, fetcher);
    parseDailyPreview(response, fund, internationalIds[fund], session, now());
    deliveries.push(response);
  }
  return preserveInternationalOriginals(root, deliveries);
}
