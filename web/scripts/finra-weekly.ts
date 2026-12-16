/** Public dataset readiness and private, all-or-nothing verification.
 * Never import this local publisher module into a client or public archive. */
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { newYorkDate } from "../lib/consensus/time.ts";
import { collectFinraPrivate, finraQuery, readFinraResponse, type TieredWeek } from "../lib/consensus/finra.ts";
import { publicDate } from "../lib/public-normalization.ts";
import { durableDirectory, durableJSON } from "../lib/publication-storage.ts";
import type { FinraCredentials } from "./finra-credentials.ts";

type Request = (url:string, init?:RequestInit) => Promise<Response>;
type Weeks = Record<TieredWeek["tier"],string>;
const source = "/group/otcMarket/name/weeklySummary";
const partitionFields = ["weekStartDate","tierIdentifier"];
const today = () => new Date().toISOString();

function dataset(value:unknown) {
  const data = value as Record<string, unknown>;
  if (!data || typeof data.datasetName !== "string" || data.datasetName.toLowerCase() !== "weeklysummary" ||
      typeof data.datasetGroup !== "string" || data.datasetGroup.toLowerCase() !== "otcmarket" ||
      JSON.stringify(data.partitionFields) !== JSON.stringify(partitionFields))
    throw Error("Unexpected FINRA dataset");
  return data;
}

export async function finraAvailability(get:Request=fetch, at=today()) {
  const read = async (resource:"metadata"|"partitions") => {
    const response = await get("https://api.finra.org/"+resource+source,{
      headers:{Accept:"application/json"},credentials:"omit",redirect:"error",signal:AbortSignal.timeout(12_000),
    });
    const body = await readFinraResponse(response,240_000);
    return dataset(body.data);
  };
  const schema = (await read("metadata")).fields;
  const required = finraQuery(at).fields;
  if (!Array.isArray(schema) || schema.length > 100) throw Error("Missing FINRA field definitions");
  for (const name of required) {
    const columns = schema.filter(field => field?.name === name);
    const type = name.endsWith("Date") ? "Date" : name.startsWith("total") ? "Number" : "String";
    if (columns.length !== 1 || columns[0].type !== type) throw Error("Unexpected FINRA field definition");
  }
  const dates = (await read("partitions")).availablePartitions;
  if (!Array.isArray(dates) || !dates.length || dates.length > 5_000) throw Error("Missing FINRA partitions");
  const latest:Weeks = {T1:"",T2:""};
  for (const entry of dates) {
    const values = entry?.partitions;
    if (!Array.isArray(values) || values.length !== 2) throw Error("Invalid FINRA partition");
    const [week,tier]:unknown[] = values;
    if (tier !== "T1" && tier !== "T2") continue; // OTC equities are outside the five-fund request.
    if (typeof week !== "string" || week.length !== 10 || publicDate(week) !== week ||
        new Date(week+"T12:00:00Z").getUTCDay() !== 1) throw Error("Invalid FINRA week");
    if (week > latest[tier]) latest[tier] = week;
  }
  // A week starting Monday ends before the two/four week reporting delay.
  // Wait over a holiday or delayed first publication for the actual partition.
  const day = Date.parse(newYorkDate(at));
  for (const tier of ["T1","T2"] as const) {
    const age = (day - Date.parse(latest[tier]))/86_400_000;
    const due = tier === "T1" ? 21 : 35;
    if (!(age >= due && age < due+7)) throw Error("FINRA weekly partitions require review");
  }
  return { checkedAt:at, requiredFields:required.length, availableFields:schema.length, latest };
}

export function verifiedFinraDates(weeks:TieredWeek[],latest:Weeks,at:string) {
  const symbols = finraQuery(at).domainFilters[0].values;
  const dates:Record<string,string> = {};
  const through=newYorkDate(at);
  for (const observation of weeks) {
    const {instrument,weekStart,tier,initialPublished,lastUpdated} = observation;
    if (weekStart > latest[tier] || initialPublished > through || lastUpdated > through ||
        (Date.parse(initialPublished)-Date.parse(weekStart))/86_400_000 < (tier==="T1"?21:35))
      throw Error("FINRA observation outside its publication window");
    if (!dates[instrument] || dates[instrument] < weekStart) dates[instrument] = weekStart;
  }
  for (const symbol of symbols) {
    const row = weeks.find(w=>w.instrument===symbol && w.weekStart===dates[symbol]);
    if (!row || row.weekStart !== latest[row.tier]) throw Error("Missing current FINRA pair for one or more ETFs");
  }
  return dates;
}

/** Caller holds the publication lock. Never replace a prior capture with
 * partial data or refresh an unchanged receipt's seven-day display clock. */
export async function refreshFinra(root:string, credential:FinraCredentials,
  get:Request=fetch, now=today) {
  const dir=join(root,".consensus/finra-private");
  const file=join(dir,"latest.json");
  await durableDirectory(dir,0o700);
  const privateOwner = (s:{mode:number;uid:number}) => !(s.mode & 0o077) && (!process.getuid || s.uid === process.getuid());
  const info=await lstat(dir);
  if (!info.isDirectory() || !privateOwner(info)) throw Error("Invalid FINRA source folder");
  const prev=await lstat(file).catch(error=>{if (error.code==="ENOENT") return null; throw error;});
  if (prev && (!prev.isFile() || prev.nlink!==1 || !privateOwner(prev) || !prev.size || prev.size>512_000))
    throw Error("Invalid local FINRA receipt");
  const availability=await finraAvailability(get,now());
  const result=await collectFinraPrivate(credential,get,now);
  if (newYorkDate(result.cutoff)!==newYorkDate(availability.checkedAt) ||
      newYorkDate(result.retrievedAt)!==newYorkDate(result.cutoff)) throw Error("Recheck FINRA after midnight");
  const dates=verifiedFinraDates(result.weeks,availability.latest,result.cutoff);
  const summary={weeks:result.weeks.length,latestByFund:dates,published:false};
  if (prev) {
    const prior=JSON.parse(await readFile(file,"utf8"));
    if (prior.source!==result.source || !Array.isArray(prior.weeks) || !prior.weeks.length ||
        !(Date.parse(prior.retrievedAt)<=Date.parse(result.retrievedAt)))
      throw Error("Invalid previous FINRA receipt");
    const byKey = new Map(result.weeks.map(w=>[w.instrument+"/"+w.weekStart,w]));
    let changed=false;
    for (const old of prior.weeks) {
      if (old.weekStart<finraQuery(result.cutoff).dateRangeFilters[0].startDate) continue;
      const key=old.instrument+"/"+old.weekStart;
      const row=byKey.get(key);
      if (!row || row.lastUpdated < old.lastUpdated || row.initialPublished !== old.initialPublished ||
          (old.tier && row.tier !== old.tier)) throw Error("FINRA coverage regressed");
      if (row.lastUpdated===old.lastUpdated &&
          (["atsShares","nonAtsShares","atsTrades","nonAtsTrades"] as const).some(k=>old[k]!==row[k]))
        throw Error("Unexplained FINRA revision");
      if (row.lastUpdated>old.lastUpdated) changed=true;
      byKey.delete(key);
    }
    if (!changed && !byKey.size) return {status:"unchanged",...summary};
  }
  await durableJSON(file,{...result,availability});
  return {status:"private-verified",...summary};
}
