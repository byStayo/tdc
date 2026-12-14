import { execFileSync } from "node:child_process";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readVerifiedPrivateRegularDaily } from "./free-regular-daily.ts";
import { completedListingWindow } from "./listing-comparison.ts";
import { loadListingCloses } from "./market-history-auctions.ts";

const dates = ["2026-11-24", "2026-12-02", "2026-12-07", "2026-12-10"] as const;
const stockFilesAt = "2026-12-14T16:35:00.000Z";
const script = fileURLToPath(new URL("../../scripts/sec_contract_closes.py", import.meta.url));
type Result = {session: string; contracts: number; executionAgrees: boolean; regularWithin15bp: boolean};

export function verifiedBankRows(value: unknown): Result[] {
  if (!Array.isArray(value) || value.length !== dates.length || !value.every((r, i) =>
    !!r && Object.keys(r).sort().join() === "contracts,executionAgrees,regularWithin15bp,session" &&
    r.session === dates[i] && r.contracts === (i ? 1 : 2) && typeof r.executionAgrees === "boolean" &&
    typeof r.regularWithin15bp === "boolean")) throw Error("Inconsistent contract comparisons");
  return value;
}

/** Corroboration only. These strikes may have contractual fallbacks. They do not
 * establish the official opening, later trade cancellations or any share basis. */
export async function compareBankCloses(root: string, asOf = new Date().toISOString()) {
  const folder = join(root, ".consensus/private-sec-tlt-contract-closes/dec14");
  const present = await stat(folder).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (!present || asOf < stockFilesAt) return null;
  const w = completedListingWindow("2026-12-11");
  const [listing, funds] = await Promise.all([
    loadListingCloses(root, "TLT", w.from, w.through, {live: false, asOf: stockFilesAt}),
    readVerifiedPrivateRegularDaily(root, stockFilesAt)
  ]);
  const daily = funds.find(f => f.fund === "TLT");
  if (!daily || !listing) throw Error("Missing TLT comparison inputs");
  const controls = Object.fromEntries(dates.map(day => {
    const cross = listing.rows.filter(r => r.session === day);
    const regular = daily.bars.filter(r => r.session === day);
    if (cross.length !== 1 || cross[0].earlyClose || regular.length !== 1)
      throw Error("A complete regular and listing observation is required");
    return [day, {execution: cross[0].price, regular: regular[0].close}];
  }));
  const raw = execFileSync("python3", ["-B", script], {
    cwd: root, input: JSON.stringify({asOf, controls}), stdio: "pipe",
    encoding: "utf8", maxBuffer: 8192, timeout: 15_000
  });
  return verifiedBankRows(JSON.parse(raw));
}
