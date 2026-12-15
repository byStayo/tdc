import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { sampleId, samples } from "./analyst-holdings.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { digest, validateSnapshot } from "./history.ts";
import { verifyArchivedTarget } from "./holding-target-source.ts";
import { ANALYST_NAMES, TARGET_ID } from "./issuer-analyst.ts";
import { readTargetSample, readTargets, type AnalystDelivery } from "./issuer-analyst-source.ts";
import { verifyPreopenWithMorningConfirmation } from "./preopen-receipt.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { newYorkDate } from "./time.ts";
import { targetGroups, validateWeeklyTargets, weeklyTargetWindow, type TargetGroup, type WeeklyTargetRow } from "./weekly-targets.ts";
import type { HistoryEntry, Snapshot } from "./types.ts";

type Target = { snapshotDate:string; observedAt:string; numberOfAnalysts:number; targetMean:number; targetLow:number; targetHigh:number };
type Window = NonNullable<ReturnType<typeof weeklyTargetWindow>>;
type Copy = WeeklyTargetRow["copies"][number];
type Issue = { snapshot:Snapshot; confirmedAt:string; day:string };
type Sample = { copy:Copy; ends: { ticker:string; first:Target; last:Target }[] };
type Saved = { originals:AnalystDelivery[]; sha256:string };
const names = (group:TargetGroup) => group === "shared" ? ANALYST_NAMES : samples[group].map(s => s[0]);

export async function readWitnessedOpening(root:string, index:HistoryEntry[], day:string, asOf:string):Promise<Issue> {
  const open = exchangeSession(day)!.openAt;
  const entries = index.filter(row => row.issuedAt < open && newYorkDate(row.issuedAt) === day);
  const item = entries.sort((a,b) => b.issuedAt.localeCompare(a.issuedAt))[0];
  if (!item || !/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(item.id) ||
      entries.filter(r => r.issuedAt === item.issuedAt).length !== 1) throw Error("No unique opening issue");
  const bytes = await readFile(join(root,"public/consensus",item.id+".json"));
  const witness = await verifyPreopenWithMorningConfirmation(root,day,item.id,bytes,asOf);
  const s:Snapshot = JSON.parse(bytes.toString("utf8"));
  validateSnapshot(s,"archive");
  if (s.id !== item.id || s.issuedAt !== item.issuedAt || s.engineVersion !== item.engineVersion ||
      item.sha256 !== digest(s) || newYorkDate(s.cutoff) !== day || newYorkDate(witness.observedAt) !== day ||
      witness.observedAt > asOf || witness.observedAt >= open) throw Error("Opening edition witness mismatch");
  return { snapshot:s, confirmedAt:witness.observedAt, day };
}

async function original(root:string, issue:Issue, group:TargetGroup, w:Window):Promise<Sample> {
  const {snapshot:s,confirmedAt,day} = issue;
  const id = group === "shared" ? TARGET_ID : sampleId(group);
  const signal = s.signals.find(row => row.id === id);
  if (!signal || !signal.source.sha256 || signal.status !== "available") throw Error("No opening sample");
  const dir = join(root,".consensus/private-sentisense");
  let docs:AnalystDelivery[];
  if (group === "shared") {
    const saved = await readResearchReceipt<{packet:{originals:AnalystDelivery[]};sha256:string}>(
      join(dir,"issuer-estimates-v1",day+"-history.json"));
    if (!saved || digest(saved.packet) !== signal.source.sha256 || saved.sha256 !== signal.source.sha256 ||
        !isDeepStrictEqual((await readTargetSample(root,s.cutoff)).signal,signal)) throw Error("Shared targets changed");
    docs = saved.packet.originals;
  } else {
    const file = join(dir,"issuer-universe-v1",day+"-"+group+".json");
    const saved = await readResearchReceipt<Saved>(file);
    if (!saved || saved.sha256 !== signal.source.sha256) throw Error("Fund sample changed");
    // Recheck the SEC holding identities, directories and the original packet.
    await verifyArchivedTarget(root,group,signal,s.cutoff);
    if (!isDeepStrictEqual(saved,await readResearchReceipt<Saved>(file))) throw Error("Fund sample changed during verification");
    docs = saved.originals;
  }
  if (docs.length !== 5) throw Error("Incomplete sample");
  const ends = docs.map((doc,i) => {
    const ticker = names(group)[i];
    readTargets(doc,ticker,s.cutoff);
    const history:Target[] = JSON.parse(doc.text).data.history;
    const point = (date:string) => {
      const row = history.find(r => r.snapshotDate === date);
      if (!row || row.numberOfAnalysts < 3) throw Error("Missing weekly target");
      const {snapshotDate,observedAt,numberOfAnalysts,targetMean,targetLow,targetHigh} = row;
      return {snapshotDate,observedAt,numberOfAnalysts,targetMean,targetLow,targetHigh};
    };
    return {ticker,first:point(w.from),last:point(w.through)};
  });
  return {ends,copy:{edition:s.id,confirmedAt,retrievedAt:signal.source.retrievedAt,sha256:signal.source.sha256}};
}

export function compareWeeklyTargets(group:TargetGroup, w:Window, a:Sample, b:Sample):WeeklyTargetRow {
  if (a.ends.length !== 5 || !isDeepStrictEqual(a.ends,b.ends)) throw Error("Revised weekly observations");
  let higher = 0, lower = 0, unchanged = 0, uncertain = 0;
  for (const [i,{ticker,first,last}] of a.ends.entries()) {
    if (ticker !== names(group)[i] || first.snapshotDate !== w.from || last.snapshotDate !== w.through ||
        ![first,last].every(p => Number.isSafeInteger(p.numberOfAnalysts) && p.numberOfAnalysts >= 3 &&
          [p.targetLow,p.targetMean,p.targetHigh].every(x => Number.isFinite(x) && x > 0) &&
          p.targetLow <= p.targetMean && p.targetMean <= p.targetHigh && newYorkDate(p.observedAt) === p.snapshotDate))
      throw Error("Invalid weekly targets");
    if (first.numberOfAnalysts !== last.numberOfAnalysts) uncertain++;
    else if (last.targetMean > first.targetMean) higher++;
    else if (last.targetMean < first.targetMean) lower++;
    else unchanged++;
  }
  if (uncertain > 2) throw Error("Fewer than three comparable companies");
  const observedAt = new Date(a.ends.map(r => r.last.observedAt).sort().at(-1)!).toISOString();
  return {group,from:w.from,through:w.through,observedAt,higher,lower,unchanged,uncertain,copies:[a.copy,b.copy]};
}

export async function weeklyTargetSamples(root:string, at:string, groups:readonly TargetGroup[]=targetGroups,
  unavailable:(group:TargetGroup)=>void = () => {}) {
  const w = weeklyTargetWindow(at);
  if (!w || !groups.length) return [];
  const index:HistoryEntry[] = JSON.parse(await readFile(join(root,"public/consensus/index.json"),"utf8"));
  const [a,b] = await Promise.all(w.days.map(day => readWitnessedOpening(root,index,day,at)));
  const result:WeeklyTargetRow[] = [];
  for (const group of groups) {
    try {
      const first = await original(root,a,group,w);
      const last = await original(root,b,group,w);
      result.push(compareWeeklyTargets(group,w,first,last));
    } catch { unavailable(group); }
  }
  if (result.length) validateWeeklyTargets({issuedAt:at,cutoff:at,weeklyTargets:result});
  return result;
}

// Called after all daily sources. The publisher keeps the ordinary signal
// inventory intact. Weekly data can only explain an uncovered analyst cell.
export function weeklyGaps(s:Pick<Snapshot,"signals">) {
  const ids = new Set(s.signals.map(x => x.id));
  return targetGroups.filter(g => g === "shared"
    ? !ids.has(TARGET_ID) && ["spy","qqq"].some(f => !ids.has("etf-analyst-range-"+f))
    : !ids.has(sampleId(g)) && !ids.has("etf-analyst-range-"+g.toLowerCase()));
}
export async function attachWeeklyTargets(root:string, s:Snapshot):Promise<Snapshot> {
  const next = {...s};
  delete next.weeklyTargets;
  const gaps = weeklyGaps(s);
  if (!gaps.length || !weeklyTargetWindow(s.cutoff)) return next;
  try {
    const result = await weeklyTargetSamples(root,s.cutoff,gaps,
      g => console.error("Weekly analyst records did not reconcile for "+g+"."));
    if (result.length) next.weeklyTargets = result;
  } catch { console.error("No matching pair of weekly analyst witnesses."); }
  return next;
}
export async function verifyWeeklyTargetSources(root:string,s:Snapshot) {
  validateWeeklyTargets(s);
  if (!s.weeklyTargets) return;
  const groups = s.weeklyTargets.map(row => row.group);
  const gaps = weeklyGaps(s);
  if (groups.some(g => !gaps.includes(g)) ||
      !isDeepStrictEqual(s.weeklyTargets,await weeklyTargetSamples(root,s.cutoff,groups)))
    throw Error("Weekly target comparison differs from the archived sources");
}
