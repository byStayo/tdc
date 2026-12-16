import {hasProfiles} from "./option-profile.ts";
import {verifyOptionOriginals} from "./option-profile-source.ts";
import {rangeInstant} from "./regular-session-range.ts";
import type {Snapshot} from "./types.ts";

/** The publisher tolerates an edition with no profiles. A trial relying on
 * them must instead reconstruct all five from the original private packet. */
export async function verifyOptionDailyInput(root:string,snapshot:Snapshot):Promise<void> {
  if (!rangeInstant(snapshot.cutoff) || !rangeInstant(snapshot.issuedAt) || snapshot.cutoff>snapshot.issuedAt ||
      !snapshot.signals.some(hasProfiles)) throw Error("Missing or mistimed daily option profiles");
  await verifyOptionOriginals(root,snapshot.signals,snapshot.cutoff);
}
