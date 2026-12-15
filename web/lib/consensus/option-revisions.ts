import { OCC_VOLUME_SYMBOLS as funds } from "./occ-volume.ts";
import type { ProfileFund } from "./option-profile.ts";
import { profileBands, readDailyOptions, readOptionEvidence, readRetainedOptionEvidence,
  verifyOptionOriginals, type OptionEvidence } from "./option-profile-source.ts";
import type { Snapshot } from "./types.ts";

type Bands = ReturnType<typeof profileBands>;
const fields = ["atmIv", "atmIv60", "atmIv90", "iv25p", "iv25c", "skew25d", "putOi", "callOi", "putVol", "callVol"] as const;
const metrics = ["turnover", "skew", "term"] as const;
const changedBands = (a:Bands, b:Bands) => metrics.filter(k => a[k] !== b[k]);
const side = (b:Bands) => Math.sign(3 - b.turnover);
type Change = {
  fund: ProfileFund;
  date: string;
  fields: (typeof fields[number])[];
  reference: boolean;
  basis: "original window" | "later benchmark" | "unavailable";
  bandsChanged: (keyof Bands)[] | null;
  turnoverSideChanged: boolean | null;
};

// No quote, volume, outcome, or post-cutoff observation leaves the check.
// Compare full windows where retained. Otherwise isolate a revision to the
// observation itself by holding its later 60-session benchmark fixed.
async function compare(root:string, evidence:OptionEvidence[]) {
  if (!evidence.length) return null;
  const {observedAt:reportDate,retrievedAt} = evidence[0].signal.source;
  if (!reportDate || !retrievedAt) throw Error("Missing option review clock");
  const prior = evidence[0].rows.slice(-65,-1).map(row => row.date);
  const restored = evidence.map(e => e.rows.slice(-65));
  const changes: Change[] = [];
  let checked=0, fullWindows=0, referenceSessions=0, unavailable=0;
  for (const [index,date] of prior.entries()) {
    const originals=await readRetainedOptionEvidence(root,date,retrievedAt);
    const daily=await readDailyOptions(root,date,retrievedAt);
    if (!daily) continue;
    const reference=index<60;
    if (reference) referenceSessions++;
    for (const [i,fund] of funds.entries()) {
      const rows=evidence[i].rows;
      const end=rows.length-65+index;
      const original=daily.reports[i].session;
      const revised=rows[end];
      if (revised.date!==date || original.date!==date || daily.reports[i].symbol!==fund)
        throw Error("Misaligned options comparison");
      checked++;
      if (originals.length) fullWindows++;
      restored[i][index]=original;
      const changed=fields.filter(k=>original[k]!==revised[k]);
      if (!changed.length && !originals.length) continue;
      const basis=originals.length ? "original window" : "later benchmark";
      let before:Bands, after:Bands;
      try {
        after=profileBands(rows.slice(0,end+1),date);
        before=profileBands(originals[i]?.rows ?? [...rows.slice(0,end),original],date);
      } catch {
        // The provider may supply just the most recent 65 complete dates.
        // Missing earlier history does not establish that a band stayed put.
        unavailable++;
        changes.push({fund,date,fields:changed,reference,basis:"unavailable",
          bandsChanged:null,turnoverSideChanged:null});
        continue;
      }
      const bandsChanged=changedBands(before,after);
      if (changed.length || bandsChanged.length)
        changes.push({fund,date,fields:changed,reference,basis,bandsChanged,turnoverSideChanged:side(before)!==side(after)});
    }
  }

  // Hold the current observation fixed and put all first-captured sessions
  // back together. The four intervening days are deliberately out of rank.
  const latestBandChanges:{fund:ProfileFund; bands:(keyof Bands)[]}[]=[];
  const latestSideChanges:ProfileFund[]=[];
  let publishedNet=0, restoredNet=0;
  for (const [i,fund] of funds.entries()) {
    const current=profileBands(evidence[i].rows,reportDate);
    const first=profileBands(restored[i],reportDate);
    const bands=changedBands(current,first);
    if (bands.length) latestBandChanges.push({fund,bands});
    if (side(current)!==side(first)) latestSideChanges.push(fund);
    if (fund!=="TLT") {
      publishedNet+=side(current);
      restoredNet+=side(first);
    }
  }
  return {version:1 as const,reportDate,checked,fullWindows,referenceSessions,unavailable,changes,
    latestBandChanges,latestSideChanges,marketSideChanged:Math.sign(publishedNet)!==Math.sign(restoredNet)};
}

export async function reviewOptionUpdates(root:string,cutoff:string) {
  return compare(root,await readOptionEvidence(root,cutoff));
}

export async function archivedOptionUpdates(root:string,snapshot:Snapshot) {
  return compare(root,await verifyOptionOriginals(root,snapshot.signals,snapshot.cutoff));
}

export type OptionRevisionCheck = Awaited<ReturnType<typeof reviewOptionUpdates>> | "review";
