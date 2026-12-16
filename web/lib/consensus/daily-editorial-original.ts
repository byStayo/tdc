import { isAbsolute } from "node:path";
import type { EditorialFamily } from "./daily-editorial-point.ts";
import { verifyEtfOriginals } from "./etf-evidence-source.ts";
import type { Snapshot } from "./types.ts";

/** Reopen the original directory and the exact dated pages used by this
 * family. The existing publisher handles hashes, identities and remeasurement.
 * No collection, credentials or alternative family can fill a missing page. */
export async function verifyEditorialDailyInput(root: string, family: EditorialFamily, snapshot: Snapshot): Promise<void> {
  if (!isAbsolute(root) || (family !== "news" && family !== "analysts")) throw Error("Invalid editorial replay request");
  const prefix = family === "news" ? "etf-news-tone-" : "etf-analyst-range-";
  const rows = snapshot.signals.filter(s => s.id.startsWith(prefix));
  if (!rows.length || rows.some(s => s.family !== family)) throw Error("Missing or mismatched editorial evidence");
  await verifyEtfOriginals(root, rows, snapshot.cutoff);
}
