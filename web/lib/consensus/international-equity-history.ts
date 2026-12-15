import {join} from "node:path";
import {durableDirectory} from "../publication-storage.ts";
import {INTERNATIONAL_FUNDS, type InternationalFund} from "./international-equity.ts";
import {internationalReturn} from "./international-equity-source.ts";
import {archiveDates,archiveUrl,checkArchive,readArchive,type Original,type FetchOptions} from "./prelaunch-bar-history.ts";

export type {Original};
export const internationalDates = archiveDates;
export const internationalMethod = "prelaunch-international-regular-v1";
export const internationalDirectory = (root: string) => join(root, ".consensus/private-market-history", internationalMethod);

export function internationalHistoryUrl(fund: InternationalFund) {
  if (!INTERNATIONAL_FUNDS.includes(fund)) throw Error("Unknown international security");
  return archiveUrl(fund,"raw");
}

export function checkInternationalHistory(fund: InternationalFund, original: Original, cutoff: string) {
  if (!INTERNATIONAL_FUNDS.includes(fund)) throw Error("Unknown international security");
  return checkArchive(fund,"raw",original,cutoff).map(bar=>internationalReturn(bar.open,bar.close));
}

/** Private, one-time signed historical read. Never called from the daily publisher. */
export async function internationalHistory(root: string, options: FetchOptions = {}) {
  const directory = internationalDirectory(root);
  if (options.live) await durableDirectory(directory, 0o700);
  const histories = [];
  for (const fund of INTERNATIONAL_FUNDS) {
    const file = join(directory, fund + ".json");
    const {bars,receivedAt,digest} = await readArchive(root,fund,"raw",file,options);
    const values = bars.map(bar=>internationalReturn(bar.open,bar.close));
    histories.push({fund, values, receivedAt, digest});
  }
  return histories;
}
