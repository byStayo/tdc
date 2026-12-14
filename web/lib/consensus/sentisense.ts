import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { durableJSON } from "../publication-storage.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { sourceChunk, sourceResponse } from "./source-failure.ts";

const ORIGIN = "https://app.sentisense.ai/api/v1/";
const MAX_BODY_BYTES = 2_000_000;

const keyFingerprint = (key:string) => createHash("sha256").update("SentiSense provider receipt\n"+key).digest("hex");
type KeptReceipt = {fingerprint:string;checkedAt:string};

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
    const { apiKey, expiresAt } = JSON.parse(await readFile(path, "utf8"));
    if (access === "temporary") {
      const kept = await readResearchReceipt<KeptReceipt>(resolve(directory,"kept-receipt.json"));
      if (typeof apiKey==="string" && kept?.fingerprint===keyFingerprint(apiKey) &&
          Number.isFinite(Date.parse(kept.checkedAt)) && Date.parse(kept.checkedAt)<=Date.now() &&
          Number.isSafeInteger(expiresAt) && Date.parse(kept.checkedAt)<expiresAt*1000)
        return {access:"configured", apiKey};
      if (!(Number.isSafeInteger(expiresAt) && expiresAt > Date.now() / 1000))
        return { access: "temporary-credential-expired" };
    }
    return { access, apiKey };
  }
  return { access: "credential-unavailable" };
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
