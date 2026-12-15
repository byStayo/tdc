import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { durableDirectory, durableJSON } from "../publication-storage.ts";

const digest = (raw: string) => createHash("sha256").update(raw).digest("hex");
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

async function readSample(path: string) {
  const info = await lstat(path);
  if (!info.isFile() || info.mode & 0o077 || info.size < 1 || info.size > 4_000_000)
    throw Error("Expected bounded owner-only MarketParquet sample");
  const raw = await readFile(path, "utf8");
  const data = JSON.parse(raw);
  if (data?.schemaVersion !== 1 || !Array.isArray(data.bars) || !Array.isArray(data.distributions) ||
      data.licensedCapture || data.expectedSessions || raw !== JSON.stringify(data, null, 2) + "\n")
    throw Error("Expected original private sample ledger bytes");
  return { data, sha256: digest(raw) };
}

export const readWorkingMarketParquetSample = (directory:string) => readSample(join(directory,"sample.json"));

async function archiveDirectory(directory: string, create: boolean) {
  const path = join(directory, "sample-history");
  if (create) await durableDirectory(path, 0o700);
  const info = await lstat(path);
  if (!info.isDirectory() || info.mode & 0o077) throw Error("Expected owner-only sample history");
  return path;
}

// Before the anonymous collector replaces its working ledger, retain the exact
// bytes for offline replay. Never scan licensed evidence or reuse its files.
export async function preserveMarketParquetSample(directory: string) {
  const sample = await readSample(join(directory, "sample.json"));
  const path = join(await archiveDirectory(directory, true), sample.sha256 + ".json");
  try {
    await durableJSON(path, sample.data, true);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  if ((await readSample(path)).sha256 !== sample.sha256) throw Error("MarketParquet sample snapshot changed");
  return sample.sha256;
}

export async function readPinnedMarketParquetSample(directory: string, pins: readonly string[]) {
  if (!pins.length || pins.some(pin => !/^[a-f0-9]{64}$/.test(pin))) throw Error("Expected sample pins");
  for (const pin of pins) {
    try {
      const path = join(await archiveDirectory(directory, false), pin + ".json");
      const sample = await readSample(path);
      if (sample.sha256 !== pin) throw Error("Frozen MarketParquet sample differs");
      return sample;
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }
  const working = await readSample(join(directory, "sample.json"));
  if (!pins.includes(working.sha256)) throw Error("Missing frozen MarketParquet sample");
  return working;
}
