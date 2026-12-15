import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { durableJSON } from "../publication-storage.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { sourceChunk, sourceResponse } from "./source-failure.ts";

const ORIGIN = "https://app.sentisense.ai/api/v1/";
const MAX_BODY_BYTES = 2_000_000;

const keyFingerprint = (key:string) => createHash("sha256").update("SentiSense provider receipt\n"+key).digest("hex");
type KeptReceipt = {fingerprint:string;checkedAt:string;method?:"free-discovery-v1";expiresAt?:number;keepUntil?:number};
const keepWindow = (expiresAt: number, keepUntil: number) =>
  Number.isSafeInteger(expiresAt) && Number.isSafeInteger(keepUntil) &&
  keepUntil - expiresAt === 11 * 86_400;

// A successful owner confirmation can happen between harvests. The provider
// keeps the original binding for 14 days, including 11 after the 72h trial.
// Normal collectors must never see an expired preview without fresh proof.
function lateProof(proof: KeptReceipt, expiresAt: number, keepUntil: number) {
  const time = Date.parse(proof.checkedAt);
  return proof.method === "free-discovery-v1" && proof.expiresAt === expiresAt &&
    proof.keepUntil === keepUntil && keepWindow(expiresAt, keepUntil) &&
    time >= expiresAt * 1000 && time < keepUntil * 1000;
}

// The provider removes all three temporary headers after the account owner
// keeps their key. Accept a complete options or chart set for the five
// funds, or five issuer lists after a verified directory and tier check.
// This never renews a credential or creates an account. Every request still
// needs provider authorization. A supplied permanent key takes precedence.
export async function recognizeKeptAccess(directory:string, key:unknown, temporary:readonly boolean[]){
  if(typeof key!=="string" || !/^ss_live_[a-zA-Z0-9_-]+$/.test(key) || temporary.length!==5 ||
      !temporary.every(flag=>flag===false))return false;
  const current=await sentisenseCredential(directory);
  if(current.access!=="temporary" || current.apiKey!==key)return false;
  await durableJSON(resolve(directory,"kept-receipt.json"),
    {fingerprint:keyFingerprint(key),checkedAt:new Date().toISOString()});
  return true;
}

export async function sentisenseCredential(directory: string) {
  const fromEnv = process.env.SENTISENSE_API_KEY;
  if (fromEnv) return { apiKey: fromEnv, access: "configured" };
  for (const access of ["configured", "temporary"] as const) {
    const path = resolve(directory, access === "configured" ? "credentials.json" : "temporary-access.json");
    let stat;
    try { stat = await lstat(path); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    if (!stat.isFile() || (stat.mode & 0o077)) throw new Error("SentiSense credentials require an owner-only local file");
    const { apiKey, expiresAt, keepUntil } = JSON.parse(await readFile(path, "utf8"));
    if (access === "temporary") {
      const kept = await readResearchReceipt<KeptReceipt>(resolve(directory,"kept-receipt.json"));
      if (typeof apiKey==="string" && kept?.fingerprint===keyFingerprint(apiKey) &&
          typeof kept.checkedAt === "string" && Number.isFinite(Date.parse(kept.checkedAt)) &&
          new Date(kept.checkedAt).toISOString() === kept.checkedAt && Date.parse(kept.checkedAt) <= Date.now() &&
          Number.isSafeInteger(expiresAt) && (kept.method === undefined
            ? Object.keys(kept).length === 2 && Date.parse(kept.checkedAt) < expiresAt * 1000
            : Object.keys(kept).length === 5 && lateProof(kept, expiresAt, keepUntil)))
        return {access:"configured", apiKey};
      if (!(Number.isSafeInteger(expiresAt) && expiresAt > Date.now() / 1000))
        return { access: "temporary-credential-expired" };
    }
    return { access, apiKey };
  }
  return { access: "credential-unavailable" };
}

// Accessible only to the explicit post-sign-in Discovery check. Do not make
// an expired preview a data source on the strength of a local clock.
export async function discoveryAccess(directory: string, afterOwnerConfirmation: boolean) {
  const state = await sentisenseCredential(directory);
  if (!afterOwnerConfirmation || state.access !== "temporary-credential-expired") return state;
  const record = await readResearchReceipt<{ apiKey: string; expiresAt: number; keepUntil: number }>(
    resolve(directory, "temporary-access.json"));
  if (!record || typeof record.apiKey !== "string" || !/^ss_live_[a-zA-Z0-9_-]+$/.test(record.apiKey) ||
      !keepWindow(record.expiresAt, record.keepUntil) || record.expiresAt * 1000 > Date.now() ||
      record.keepUntil * 1000 <= Date.now()) return state;
  return { access: "owner-check" as const, apiKey: record.apiKey, expiresAt: record.expiresAt, keepUntil: record.keepUntil };
}

export async function recognizeDiscovery(directory: string, candidate: Awaited<ReturnType<typeof discoveryAccess>>,
  flags: readonly boolean[]) {
  if (candidate.access !== "owner-check") return recognizeKeptAccess(directory, candidate.apiKey, flags);
  const current = await discoveryAccess(directory, true);
  if (!("keepUntil" in candidate) || !("keepUntil" in current) || candidate.apiKey !== current.apiKey ||
      current.expiresAt !== candidate.expiresAt || current.keepUntil !== candidate.keepUntil ||
      flags.length !== 5 || flags.some(flag => flag !== false)) return false;
  const receipt: KeptReceipt = {
    method: "free-discovery-v1", fingerprint: keyFingerprint(current.apiKey), checkedAt: new Date().toISOString(),
    expiresAt: current.expiresAt, keepUntil: current.keepUntil,
  };
  if (!lateProof(receipt, current.expiresAt, current.keepUntil)) return false;
  await durableJSON(resolve(directory, "kept-receipt.json"), receipt);
  return true;
}

export async function sentisenseResponse(path: string, apiKey: unknown, fetcher: typeof fetch = fetch) {
  if (typeof apiKey !== "string" || !/^ss_live_[a-zA-Z0-9_-]+$/.test(apiKey))
    throw new Error("Invalid SentiSense API credential format");
  const response = await sourceResponse((url, init) => fetcher(url, init), ORIGIN + path, {
    headers: { "X-SentiSense-API-Key": apiKey },
    signal: AbortSignal.timeout(15_000), redirect: "error", cache: "no-store",
  });
  if (response.status !== 200 || response.redirected || (response.url && response.url !== ORIGIN + path) ||
      response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    await response.body?.cancel().catch(() => undefined);
    throw Error("Incomplete SentiSense JSON response");
  }
  const reader = response.body!.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await sourceChunk(reader);
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BODY_BYTES) throw new Error("SentiSense response exceeds its expected size");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  const body = Buffer.concat(chunks, length);
  const temporary=["key-status","key-expires-at","keep-url"].some(name=>response.headers.has("x-sentisense-"+name));
  // The provider exposes a per-minute ceiling. No claim about remaining
  // monthly calls can be made from this header.
  const ceiling=response.headers.get("x-ratelimit-limit");
  const limit=ceiling && /^[1-9]\d{0,4}$/.test(ceiling) ? {perMinute:Number(ceiling)} : {};
  return { body, temporary, ...limit, retrievedAt: new Date().toISOString(), sha256: createHash("sha256").update(body).digest("hex") };
}
