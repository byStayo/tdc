import { createHash } from "node:crypto";
import { MINIMUM_PARTICIPANTS as floor, type LanguageCue } from "./bluesky.ts";
import { AUTHOR_CHECK } from "./private-author-language.ts";
import { comparisonSize } from "./stocktwits-discussion.ts";

type Side = "upward" | "downward";
export type Original = { author: number; id: number; at: number; text: string; tag: Side | null };
type Group = { paired: number; matched: number };
type Result = {
  selected: number;
  agreement: Group & { majority: number; groups: { upward: Group; downward: Group } | null } | null;
} | null;

const method = "stocktwits-latest-tagged-by-fund-v1";
export const taggedStart = "2026-12-15T07:00:00.000Z";
const seal = (symbol: string, cutoff: string, result: Result) =>
  createHash("sha256").update(JSON.stringify([method, AUTHOR_CHECK, symbol, cutoff, result])).digest("hex");

// All other comparisons keep the latest eligible author regardless of tag.
// This sample selects by presence first. The classifier receives no identity,
// ordering metadata or reference tag. An abstention consumes its one slot.
export function latestTagged<T extends Original>(originals: readonly T[], owner: ReadonlyMap<string,number>) {
  const selected = new Map<number,T>();
  for (const row of originals) {
    if (row.tag === null || owner.get(row.text) !== row.author) continue;
    const last = selected.get(row.author);
    if (!last || row.at > last.at || (row.at === last.at && row.id > last.id)) selected.set(row.author,row);
  }
  return selected;
}

/** Describes self-applied tags, even when the words abstain. Keep this isolated
 * from all scoring, storage, pooled statistics and forward estimates. */
export function nativeTagCounts(originals:readonly Original[],owner:ReadonlyMap<string,number>) {
  const selected=latestTagged(originals,owner);
  if(selected.size<floor)return null;
  let upward=0,downward=0;
  for (const {tag} of selected.values()) {
    if(tag==="upward")upward++;
    else if(tag==="downward")downward++;
  }
  return {upward,downward};
}

export function taggedCheck<T extends Original>(symbol: string, cutoff: string, originals: readonly T[],
  owner: ReadonlyMap<string,number>, predict: (body: Omit<T, "author" | "at" | "id" | "tag">) => LanguageCue) {
  const result=compareTagged(originals,owner,predict);
  return {method, result, sha256:seal(symbol,cutoff,result)};
}

// Alternative in-memory estimators must not inherit the saved language method or seal.
export function compareTagged<T extends Original>(originals: readonly T[], owner: ReadonlyMap<string,number>,
  predict: (body: Omit<T, "author" | "at" | "id" | "tag">) => LanguageCue): Result {
  const selected=latestTagged(originals,owner);
  const upward = {paired:0, matched:0}, downward = {paired:0, matched:0};
  for (const {author: _author, at: _at, id: _id, tag, ...body} of selected.values()) {
    const estimate = predict(body);
    if (estimate !== "upward" && estimate !== "downward") continue;
    const group = tag === "upward" ? upward : downward;
    group.paired++;
    if (estimate === tag) group.matched++;
  }
  const paired = upward.paired + downward.paired;
  return selected.size < floor ? null : {
    selected:selected.size,
    agreement:paired < floor ? null : {
      paired, matched:upward.matched+downward.matched, majority:Math.max(upward.paired,downward.paired),
      groups:Math.min(upward.paired,downward.paired) >= floor ? {upward,downward} : null,
    },
  };
}

export type TaggedCheck = ReturnType<typeof taggedCheck>;
const count = (v: number) => Number.isSafeInteger(v) && v >= 0 && v <= comparisonSize;
const keys = (v: object, expected: string) => !!v && Object.keys(v).sort().join() === expected;
const valid = (g: Group) => !!g && count(g.paired) && g.paired >= floor && count(g.matched) && g.matched <= g.paired;

export function validTaggedCheck(record: TaggedCheck, symbol: string, cutoff: string,
  people: number | null, latestTags: number | null) {
  if (!record || !keys(record, "method,result,sha256") || record.method !== method || cutoff < taggedStart ||
      people === null || latestTags === null || !count(people) || !count(latestTags) || latestTags > people ||
      record.sha256 !== seal(symbol,cutoff,record.result)) return false;
  const x = record.result;
  if (x === null) return latestTags < floor;
  if (!keys(x,"agreement,selected") || !count(x.selected) ||
      x.selected < Math.max(latestTags,floor) || x.selected > people) return false;
  const r = x.agreement;
  if (r === null) return true;
  if (!keys(r,"groups,majority,matched,paired") || !valid(r) || r.paired > x.selected ||
      !count(r.majority) || 2*r.majority < r.paired || r.majority > r.paired) return false;
  if (r.groups === null) return r.paired - r.majority < floor;
  if (!keys(r.groups,"downward,upward")) return false;
  const {upward,downward} = r.groups;
  return [upward,downward].every(g => keys(g,"matched,paired") && valid(g)) &&
    upward.paired + downward.paired === r.paired &&
    upward.matched + downward.matched === r.matched &&
    Math.max(upward.paired,downward.paired) === r.majority;
}
