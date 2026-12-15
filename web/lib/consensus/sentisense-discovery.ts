import { createHash } from "node:crypto";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { fundDirectory } from "./etf-evidence-reader.ts";
import { ANALYST_NAMES } from "./issuer-analyst.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { discoveryAccess, recognizeDiscovery, sentisenseResponse } from "./sentisense.ts";
import { newYorkDate } from "./time.ts";

const clock = () => new Date().toISOString();
type Read = typeof sentisenseResponse;
type Delivery = Awaited<ReturnType<Read>>;
type Options = { receive?: Read; pause?: (ms: number) => Promise<void> };

// https://sentisense.ai/docs/api/ lists these discovery requests as free
// of monthly charges. They still count against the per-minute limit.
function decoded(response: Delivery, startedAt: string) {
  const { body, retrievedAt, sha256 } = response;
  if (!rangeInstant(retrievedAt) || retrievedAt < startedAt || retrievedAt > clock() ||
    newYorkDate(retrievedAt) !== newYorkDate(startedAt) || body.length > 2_000_000 ||
    createHash("sha256").update(body).digest("hex") !== sha256) throw Error("Invalid discovery response");
  return new TextDecoder("utf-8", { fatal: true }).decode(body);
}
function kpis(response: Delivery, startedAt: string) {
  const rows = JSON.parse(decoded(response, startedAt));
  if (!Array.isArray(rows) || !rows.length || rows.length > 500 ||
    rows.some(r => !r || !["id", "name", "category", "chartType"].every(k =>
      typeof r[k] === "string" && r[k].trim().length > 0 && r[k].length <= 300) ||
      !["bar", "line"].includes(r.chartType)) ||
    new Set(rows.map(r => r.id)).size !== rows.length) throw Error("Unrecognized discovery list");
}

/** A cached options delivery carries no current access information. Under
 * the publisher lock, do a bounded discovery check once per New York day.
 * Nothing here activates a key, signs in, starts a plan or saves a response.
 * Scheduled checks spend no requests on expired or configured access. */
export async function checkRetainedAccess(directory: string, { receive = sentisenseResponse, pause = wait }: Options = {}) {
  return checkDiscovery(directory, false, receive, pause);
}

/** One additional check per date after the owner confirms on the provider's
 * website. Only the quota-free directory and KPI metadata are requested. */
export async function verifyOwnerConfirmation(directory: string, { receive = sentisenseResponse, pause = wait }: Options = {}) {
  return checkDiscovery(directory, true, receive, pause);
}

async function checkDiscovery(directory: string, confirmed: boolean, receive: Read, pause: (ms: number) => Promise<void>) {
  const candidate = await discoveryAccess(directory, confirmed);
  const { access, apiKey } = candidate;
  let requests = 0;
  const state = (status: string) => ({ status, requests });
  if ((access !== "temporary" && access !== "owner-check") || !apiKey) return state(access);
  const startedAt = clock();
  const day = newYorkDate(startedAt);
  const attempts = join(directory, confirmed ? "confirmation-attempts" : "discovery-attempts");
  await durableDirectory(attempts, 0o700);
  try {
    await durableJSON(join(attempts, day + ".json"), { startedAt }, true);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return state("already_checked");
    throw error;
  }
  async function read(path: string) {
    if (requests) await pause(2600);
    const at = clock();
    if (newYorkDate(at) !== day || Date.parse(at) - Date.parse(startedAt) > 75_000 ||
      (await discoveryAccess(directory, confirmed)).apiKey !== apiKey) throw Error("Access changed during discovery");
    requests++;
    return receive(path, apiKey);
  }
  try {
    const response = await read("etfs");
    const { retrievedAt, sha256 } = response;
    fundDirectory({ path: "etfs", text: decoded(response, startedAt), retrievedAt, sha256 }, clock());
    if (response.temporary === true) return state("temporary");
    // Never infer owner activation just because a proxy dropped a header.
    if (response.temporary !== false || response.perMinute !== 30) return state("unconfirmed");
    const flags: boolean[] = [];
    for (const ticker of ANALYST_NAMES) {
      const sample = await read("stocks/" + ticker + "/kpis/types");
      kpis(sample, startedAt);
      if (sample.temporary !== false || sample.perMinute !== response.perMinute) return state("unconfirmed");
      flags.push(sample.temporary);
    }
    return state(await recognizeDiscovery(directory, candidate, flags) ? "confirmed_free" : "unconfirmed");
  } catch {
    // Responses can include a private keep URL. Never send them to logs.
    return state("unconfirmed");
  }
}
