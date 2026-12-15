import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { join } from "node:path";
import { durableDirectory } from "../publication-storage.ts";
import { exchangeSession, hasReviewedCalendar } from "./exchange-calendar.ts";
import { sentisenseResponse } from "./sentisense.ts";
import { newYorkDate } from "./time.ts";

// The provider returns minute headers only. This is a local request count,
// never the account balance. Do not store request URLs, headers or content.
const groups = ["discovery", "options", "issuer", "ratings", "news", "morning", "social", "continuity", "x", "other"] as const;
type Group = (typeof groups)[number];
const states = ["ok", "access", "limited", "error"] as const;
type Result = (typeof states)[number];
type Entry = [number, Group, Result, number];
const clock = () => new Date().toISOString();
const directory = (root: string) => join(root, ".consensus", "private-sentisense", "usage");
const maxBytes = 2_000_000;
const freeLimit = 1000;
const dayMs = 86_400_000;

// https://sentisense.ai/docs/api/ lists exactly which routes are Discovery.
// Treat other routes as metered even when they only return metadata.
export function usageGroup(url: URL): Group {
  const path = url.pathname;
  if (url.origin !== "https://app.sentisense.ai" || url.username || url.password ||
    !/^\/api\/v[12]\//.test(path)) throw Error("Unexpected data host");
  if (/^\/api\/v1\/(?:etfs|calendar|institutional\/institutions|stocks\/(?:with-kpis|[A-Z0-9.-]+\/kpis\/types))$/.test(path))
    return "discovery";
  if (path.startsWith("/api/v2/metrics/entity/")) return path.endsWith("/mean-by/source") ? "continuity" : "social";
  if (path.endsWith("/options/history")) return "options";
  if (path.startsWith("/api/v1/analyst/") || path === "/api/v1/stocks") return "issuer";
  if (path.endsWith("/aggregates/analyst")) return "ratings";
  if (path.startsWith("/api/v1/documents/ticker/")) {
    if (url.searchParams.get("source") === "NEWS") return "news";
    if (url.searchParams.get("source") === "X") return "x";
  }
  if (path === "/api/v1/stocks/chart") return "morning";
  return "other";
}

const minute = (at: string) => Math.floor(Date.parse(at) / 60_000);
function file(root: string, at: string) {
  if (!Number.isFinite(Date.parse(at)) || new Date(at).toISOString() !== at) throw Error("Invalid usage clock");
  return join(directory(root), at.slice(0, 7) + ".jsonl");
}
async function verifiedDirectory(root: string, write: boolean) {
  const path = directory(root);
  if (write) await durableDirectory(path, 0o700);
  const stat = await lstat(path);
  if (!stat.isDirectory() || (stat.mode & 0o077)) throw Error("Private usage folder required");
}
async function handle(root: string, at: string, write: boolean) {
  await verifiedDirectory(root, write);
  const flags = write ? constants.O_CREAT | constants.O_WRONLY | constants.O_APPEND : constants.O_RDONLY;
  const stream = await open(file(root, at), flags | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
  try {
    const stat = await stream.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > maxBytes || (stat.mode & 0o077)) throw Error("Private request log required");
    return stream;
  } catch (error) { await stream.close(); throw error; }
}
async function record(root: string, at: string, entry: Entry) {
  const stream = await handle(root, at, true);
  try {
    const line = JSON.stringify(entry) + "\n";
    if ((await stream.write(line)).bytesWritten !== Buffer.byteLength(line)) throw Error("Incomplete request counter");
  } finally { await stream.close(); }
}

export function measuredSentiSense(root: string, request: typeof fetch = fetch, now = clock) {
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const group = usageGroup(url);
    const at = now();
    let state: Result = "error", ceiling = 0;
    try {
      const response = await request(input, init);
      state = response.status === 200 ? "ok" : response.status === 429 ? "limited" : [401, 403].includes(response.status) ? "access" : "error";
      const header = response.headers.get("x-ratelimit-limit");
      if (header && /^[1-9]\d{0,4}$/.test(header)) ceiling = Number(header);
      return response;
    } finally {
      // Never lose a provider response because the diagnostic could not be stored.
      await record(root, at, [minute(at), group, state, ceiling]).catch(() => {
        console.warn("The private provider request count is incomplete.");
      });
    }
  };
  const receive = (path: string, key: unknown) => sentisenseResponse(path, key, fetcher);
  return { fetcher, receive };
}

async function entries(root: string, at: string): Promise<Entry[]> {
  let stream;
  try { stream = await handle(root, at, false); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  try {
    const body = await stream.readFile("utf8");
    if (!body) return [];
    if (!body.endsWith("\n")) throw Error("Incomplete request observation");
    return body.slice(0, -1).split("\n").map(line => {
      const data = JSON.parse(line);
      if (!Array.isArray(data) || data.length !== 4 || !Number.isSafeInteger(data[0]) ||
        !groups.includes(data[1]) || !states.includes(data[2]) || !Number.isSafeInteger(data[3]) || data[3] < 0 || data[3] > 99999 ||
        new Date(data[0] * 60_000).toISOString().slice(0, 7) !== at.slice(0, 7) || data[0] > minute(at))
        throw Error("Unrecognized request observation");
      return data as Entry;
    });
  } finally { await stream.close(); }
}

// Calculate a successful, warmed, single pass. Hold the 5 options, 5 targets,
// 5 estimates, 9 additional targets (one MSFT reuse), directory, 4 ratings,
// 5 new ETF article pages and 10 chart requests fixed. Exclude holidays,
// restarts, cold caches, unrelated clients and work outside the core paths.
const core = { options: 5, issuer: 20, ratings: 4, news: 5, morning: 10 };
const sum = (items: number[]) => items.reduce((n, v) => n + v, 0);
const corePerDay = sum(Object.values(core));
export function estimateSentiSenseMonth(month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw Error("Invalid allowance month");
  let sessions = 0, additional = 0;
  for (let ms = Date.parse(month + "-01"); ; ms += dayMs) {
    const day = new Date(ms).toISOString().slice(0, 10);
    if (!day.startsWith(month)) break;
    const weekday = new Date(ms).getUTCDay();
    if (!weekday || weekday === 6) continue;
    if (!hasReviewedCalendar(day)) return null;
    if (!exchangeSession(day)) continue;
    sessions++;
    // On Mondays and after a holiday the prior trading date differs from yesterday.
    const prior = new Date(ms - dayMs).toISOString().slice(0, 10);
    if (!hasReviewedCalendar(prior)) return null;
    if (!exchangeSession(prior)) additional++;
  }
  const coreRequests = sessions * corePerDay;
  // 3 positive-activity checks per fund, 2 repeated coverage windows, then
  // one X document request per fund with up to 20 total when days need splitting.
  const subtotal = coreRequests + (15 + 10) * sessions + 15 * additional;
  return {
    month, sessions, additionalTradingDateChecks: additional, corePerDay, coreRequests,
    fullWithFiveX: subtotal + 5 * sessions, fullWithTwentyX: subtotal + 20 * sessions, freeLimit
  };
}

export async function readSentiSenseUsage(root: string, at = clock()) {
  const data = await entries(root, at);
  const byGroup = Object.fromEntries(groups.map(k => [k, 0])) as Record<Group, number>;
  const todayCore = { options: 0, issuer: 0, ratings: 0, news: 0, morning: 0 };
  let errors = 0, limits = 0, freeSuccesses = 0, first: number | undefined;
  let latest = -1, observedCeiling = 0;
  const today = newYorkDate(at);
  let todayCalls = 0;
  for (const [stamp, group, status, ceiling] of data) {
    byGroup[group]++;
    first = first === undefined ? stamp : Math.min(first, stamp);
    const sameDay = newYorkDate(new Date(stamp * 60_000).toISOString()) === today;
    if (sameDay) todayCalls++;
    if (status === "ok" && stamp >= latest) {
      observedCeiling = stamp === latest && observedCeiling !== ceiling ? 0 : ceiling;
      latest = stamp;
    }
    if (sameDay && status === "ok" && ceiling === 30 && Object.hasOwn(core, group)) todayCore[group as keyof typeof core]++;
    if (status !== "ok") errors++;
    if (status === "limited") limits++;
    if (status === "ok" && group !== "discovery" && ceiling === 30) freeSuccesses++;
  }
  const month = at.slice(0, 7);
  const scenario = estimateSentiSenseMonth(month);
  const completed = sum((Object.keys(core) as (keyof typeof core)[]).map(k => Math.min(core[k], todayCore[k])));
  const hasFreeReading = observedCeiling === 30 && minute(at) - latest < 36 * 60;
  const reserve = scenario && hasFreeReading ? reserveOpeningCalls(at, freeSuccesses, completed) : null;
  return {
    month, since: first === undefined ? null : new Date(first * 60_000).toISOString(),
    currentDate: today, todayCalls, attempts: data.length, discovery: byGroup.discovery, byGroup,
    freeSuccesses, errors, limits, scenario, reserve
  };
}

// The scheduled digest precedes the other collectors. On a recently observed
// Free tier, set aside one normal pass per remaining exchange morning and
// prioritize a first X page for each fund before extra social diagnostics.
// Unknown balances never become claims about entitlement, usage or billing.
export function reserveOpeningCalls(at: string, consumed: number, completed: number) {
  if (!Number.isSafeInteger(consumed) || consumed < 0 || !Number.isSafeInteger(completed) || completed < 0 || completed > corePerDay)
    throw Error("Invalid request count");
  const today = newYorkDate(at);
  if (at.slice(0, 7) !== today.slice(0, 7) || !hasReviewedCalendar(today)) return null;
  let coreReserve = 0, laterSessions = 0;
  for (let ms = Date.parse(today); ; ms += dayMs) {
    const day = new Date(ms).toISOString().slice(0, 10);
    if (day.slice(0, 7) !== today.slice(0, 7)) break;
    if (new Date(ms).getUTCDay() % 6 === 0) continue;
    if (!hasReviewedCalendar(day)) return null;
    const session = exchangeSession(day);
    if (!session || session.openAt <= at) continue;
    coreReserve += day === today ? corePerDay - completed : corePerDay;
    if (day !== today) laterSessions++;
  }
  const beforeSocial = freeLimit - consumed - coreReserve;
  const extraRoom = Math.max(0, beforeSocial - 5 * laterSessions);
  // Permit at least a first page across all five when available today.
  const optionalToday = exchangeSession(today) ? Math.min(Math.max(0, beforeSocial), Math.max(5, extraRoom)) : 0;
  return { coreReserve, laterSessions, optionalToday, coreShortfall: Math.max(0, -beforeSocial) };
}

// An old or absent minute header does not prove that the monthly
// allowance is unlimited. For a healthy counter with no fresh tier reading,
// count every non-discovery attempt, including failures, and take no credit
// for visits that might already be complete. Never guess through a corrupt
// counter, an unresolved calendar or a change of billing month.
export function scheduledSocialPlan(at:string, usage:Awaited<ReturnType<typeof readSentiSenseUsage>>|null, distinct:boolean) {
  const today=newYorkDate(at);
  if(!usage || usage.month!==at.slice(0,7) || usage.currentDate!==today ||
      !hasReviewedCalendar(today) || !exchangeSession(today))
    return socialRequestPlan(0,distinct);
  const budget=usage.reserve ?? reserveOpeningCalls(at,usage.attempts-usage.discovery,0);
  return socialRequestPlan(budget?.optionalToday ?? 0,distinct);
}

export function socialRequestPlan(available: number, repeatTradingDay: boolean) {
  if (!Number.isSafeInteger(available) || available < 0) throw Error("Invalid social request budget");
  let left = available;
  const daily = left >= 20;
  if (daily) left -= 15;
  const session = repeatTradingDay && daily && left >= 20;
  if (session) left -= 15;
  const continuity = left >= 15;
  if (continuity) left -= 10;
  const xRequests = left >= 5 ? Math.min(20, left) : 0;
  return { daily, session, continuity, xRequests };
}
