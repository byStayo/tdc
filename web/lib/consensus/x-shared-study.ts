import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { extendedResearchSession, extendedResearchSessions } from "./extended-research-calendar.ts";
import { digest } from "./history.ts";
import type { TrainingRow } from "./learning.ts";
import { scoreAddition } from "./prelaunch-addition.ts";
import { prelaunchPrices } from "./prelaunch-domestic-prices.ts";
import { RANGE_FUNDS } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";

export const method = "x-shared-attention-five-funds-v1";
const plan = "5204d48e81b92eb4f59d494d82ae24ad878bae7043bf3aa6341f6f601ef26ef8";
const manifest = "45cca16bdbf688d36f1e421b6e8dafc86c626a42269d0ec73169f9ad9cdfd212";
const source = "c2dda3cf02d77c2cc6954a7de28ae5866eec050f313dd62426f7a364a6cb7bd2";
export const folder = (root: string) => join(root, ".consensus/private-research", method);

export type Day = [date: string, mentions: number[], accounts: number[], units: number[],
  posts: number, shared: number, collections: number, search: boolean];
type Packet<T> = {payload: T; sha256: string};
type Month = {days: Day[]; month: string; sha256: string; plan: string};
type Archive = {days: Day[]; receipts: string[]; manifest: string; plan: string; method: string};
const sum = (xs: number[]) => xs.reduce((a,b) => a+b, 0);

export function dailyShares(row: Day) {
  const [day, n, a, u, posts, shared, groups, search] = row;
  if (row.length !== 8 || !/^\d{4}-\d\d-\d\d$/.test(day) ||
      ![n,a,u].every(values => Array.isArray(values) && values.length === RANGE_FUNDS.length &&
        values.every(x => Number.isSafeInteger(x) && x > 0)) ||
      ![posts,shared,groups].every(Number.isSafeInteger) || typeof search !== "boolean" ||
      groups < 1 || groups > 6 || posts < Math.max(...n) || shared < 0 || shared > posts ||
      sum(n)-posts < shared || sum(n)-posts > 4*shared || sum(u) !== 60*posts ||
      n.some((v,i) => a[i] < 10 || v < a[i] || u[i] > 60*v || u[i] < 12*v))
    throw Error("Invalid daily attention totals");
  const total = sum(n), accounts = sum(a);
  return n.map((value,i) => {
    const raw = Math.log(value / total);
    return [raw, Math.log(a[i] / accounts), Math.log(total), groups, Math.log(u[i] / (60*posts)) - raw];
  });
}

// Use a calendar day for the source and a trading day for the price control.
// In particular a normal Monday reads Sunday's bucket and Friday's price.
export function sourceDates(days: Day[]) {
  const books = new Map<string, number[][]>();
  for (const [i, row] of days.entries()) {
    const features = dailyShares(row);
    if (i && row[0] <= days[i-1][0]) throw Error("Repeated or reordered attention date");
    if (row[7]) books.set(row[0], features);
  }
  const sessions = extendedResearchSessions("2024-01-02", "2026-05-01");
  const ordinary = sessions.map(t => {
    const clock = extendedResearchSession(t)!;
    return Date.parse(clock.closeAt) - Date.parse(clock.openAt) === 390 * 60_000;
  });
  return sessions.flatMap((target,i) => {
    if (!i || !ordinary[i] || !ordinary[i-1]) return [];
    const observed = new Date(Date.parse(target + "T00:00:00Z") - 86_400_000).toISOString().slice(0,10);
    const features = books.get(observed);
    if (!features) return [];
    return [{ target, previous: sessions[i-1], observed, features }];
  });
}

async function originals(root: string) {
  const read = async (name: string, hash: string) => {
    const bytes = await readFile(join(root,name));
    if (createHash("sha256").update(bytes).digest("hex") !== hash) throw Error("Different attention study design");
    return bytes;
  };
  await read("docs/X_SHARED_ATTENTION.md",plan);
  const catalog: {funds: string[]; months: Record<string,[number,string]>} =
    JSON.parse((await read("scripts/x-shared-inventory.json",manifest)).toString("utf8"));
  const receipt = await readResearchReceipt<Packet<Archive>>(join(folder(root),"source.json"));
  if (!receipt || digest(receipt) !== source || digest(receipt.payload) !== receipt.sha256 ||
      receipt.payload.method !== method || receipt.payload.plan !== plan || receipt.payload.manifest !== manifest ||
      receipt.payload.receipts.length !== 28 || !isDeepStrictEqual(catalog.funds,RANGE_FUNDS))
    throw Error("Expected the registered aggregate X inventory");
  const merged: Day[] = [];
  for (const [i,month] of Object.keys(catalog.months).entries()) {
    const packet = await readResearchReceipt<Packet<Month>>(join(folder(root),month+".json"));
    if (!packet || digest(packet) !== receipt.payload.receipts[i] || digest(packet.payload) !== packet.sha256 ||
        packet.payload.plan !== plan || packet.payload.month !== month || packet.payload.sha256 !== catalog.months[month][1] ||
        packet.payload.days.some(d => !d[0].startsWith(month+"-"))) throw Error("Different monthly attention evidence");
    merged.push(...packet.payload.days);
  }
  if (!isDeepStrictEqual(receipt.payload.days, merged)) throw Error("Missing daily attention records");
  return merged;
}

export async function reviewShared(root: string) {
  const days = await originals(root);
  const rows = sourceDates(days);
  if (rows.length !== 530 || rows[0].target !== "2024-01-03" || rows[529].target !== "2026-04-24")
    throw Error("Recheck the price-free screen");
  const prices = await prelaunchPrices(root);
  const runs = prices.map(({fund,prices,hash},i) => {
    if (fund !== RANGE_FUNDS[i]) throw Error("Different order of funds");
    const tape = new Map(prices.map(p => [p.session,p]));
    const data = rows.map(({target,previous,features}): TrainingRow => {
      const prior = tape.get(previous), current = tape.get(target);
      const clock = extendedResearchSession(target)!, before = extendedResearchSession(previous)!;
      if (!prior || !current || prior.closeAt >= current.openAt || prior.openAt !== before.openAt ||
          prior.closeAt !== before.closeAt || current.openAt !== clock.openAt || current.closeAt !== clock.closeAt)
        throw Error("Incompatible historical sessions");
      return {id: fund+":"+target, engineVersion:method, issuedAt:current.openAt, labelKnownAt:current.closeAt,
        up:current.close > current.open ? 1 : 0, features:[Math.sign(prior.close-prior.open), ...features[i]]};
    });
    const {summary,combined,base,prevalence,coin} = scoreAddition(fund,data,{
      method,plan,control:"raw",train:330,testStart:430,width:6,
    });
    const {priorPenalty, ...metrics} = summary;
    return {hash, metrics:{...metrics,rawPenalty:priorPenalty}, predictions:{combined,raw:base,prevalence,coin}};
  });
  const results = runs.map(r=>r.metrics);
  const summary = {method,plan,source,manifest,train:330,validate:100,test:100,days:days.length,
    posts:sum(days.map(row=>row[4])), shared:sum(days.map(row=>row[5])), mentions:sum(days.map(row=>sum(row[1]))),
    first:rows[0].target,trainThrough:rows[329].target,testFrom:rows[430].target,last:rows.at(-1)!.target,
    passed:results.filter(r=>r.pass).length,results,promoted:false};
  return {summary, dates:rows.map(r=>[r.observed,r.previous,r.target]),
    priceControls:runs.map(r=>r.hash), predictions:runs.map(r=>r.predictions)};
}
