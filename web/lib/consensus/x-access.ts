import { lstat } from "node:fs/promises";
import { resolve } from "node:path";
import { readResearchReceipt } from "./research-price-capture.ts";

export const xCreditFile = "x-access-current.json";
const outcomes = {
  empty: "App accepted · No usable credits",
  positive: "App accepted · Credits available",
  unauthorized: "X did not accept the credential",
  forbidden: "Credit information unavailable for this app",
  limited: "Usage limit reached",
  unavailable: "Could not verify the account",
  unconfigured: "App access missing"
} as const;

type Outcome = keyof typeof outcomes;
const lifetime = 24 * 60 * 60 * 1000;
type Receipt = { version: 1; checkedAt: string; state: Outcome };
type Reader = (url: string, init: RequestInit) => Promise<Response>;

// Usage only. No search query, account lookup, post ID, purchase or retry.
async function readOnly(token: string, request: Reader): Promise<Outcome> {
  const response = await request("https://api.x.com/2/usage/credits", {
    method: "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(12_000),
    headers: { Authorization: "Bearer " + token, Accept: "application/json" },
  });
  const reader = response.body?.getReader();
  try {
    if (response.status === 401) return "unauthorized";
    if (response.status === 403) return "forbidden";
    if (response.status === 429) return "limited";
    const served = Date.parse(response.headers.get("date") ?? "");
    if (response.status !== 200 || !reader || !Number.isFinite(served) ||
      Math.abs(Date.now() - served) > 120_000 ||
      !/^application\/json(?:;|$)/i.test(response.headers.get("content-type") ?? "")) return "unavailable";
    const parts: Uint8Array[] = [];
    let bytes = 0;
    for (; ;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > 32_768) return "unavailable";
      parts.push(part.value);
    }
    const body = JSON.parse(Buffer.concat(parts).toString("utf8"));
    if (body.errors !== undefined && (!Array.isArray(body.errors) || body.errors.length)) return "unavailable";
    const { total_balance: total, prepaid_balance: prepaid, free_balance: free } = body.data;
    if (![total, prepaid, free].every(Number.isFinite) || total < 0 || free < 0 ||
      Math.abs(total - Math.max(0, prepaid + free)) > 1e-6) return "unavailable";
    return total > 0 ? "positive" : "empty";
  } finally {
    await reader?.cancel().catch(() => undefined);
  }
}

export async function checkXAccess(input: unknown, request: Reader = fetch): Promise<Receipt> {
  const token = (input as { bearerToken?: unknown } | undefined)?.bearerToken;
  const state = input === undefined ? "unconfigured" :
    typeof token !== "string" || !/^[\x21-\x7e]{1,2048}$/.test(token) ? "unavailable" :
      await readOnly(token, request).catch(() => "unavailable" as const);
  return { version: 1, checkedAt: new Date().toISOString(), state };
}

// A fresh status can explain a failed search. It can never authorize a search.
export async function xAccessStatus(folder: string, asOf: string) {
  try {
    const r = await readResearchReceipt<Receipt>(resolve(folder, xCreditFile));
    if (!r || r.version !== 1 || Object.keys(r).sort().join() !== "checkedAt,state,version" ||
      typeof r.state !== "string" || !Object.hasOwn(outcomes, r.state) ||
      typeof r.checkedAt !== "string" || new Date(r.checkedAt).toISOString() !== r.checkedAt) return null;
    const checked = Date.parse(r.checkedAt);
    const elapsed = Date.parse(asOf) - checked;
    if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed >= lifetime) return null;
    const config = await lstat(resolve(folder, "following-config.json")).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
      return null;
    });
    if (!config && r.state !== "unconfigured") return null;
    if (config && (!config.isFile() || config.uid !== process.getuid?.() || config.nlink !== 1 ||
      (config.mode & 0o777) !== 0o600 || Math.floor(config.ctimeMs) > checked)) return null;
    return { label: outcomes[r.state], checkedAt: r.checkedAt };
  } catch { return null; }
}
