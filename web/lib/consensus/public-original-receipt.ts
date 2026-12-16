import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { publicDate } from "../public-normalization.ts";
import type { PublicDocument } from "./calendars.ts";
import type { Snapshot } from "./types.ts";

export type OriginalSnapshot = Pick<Snapshot, "signals" | "cutoff">;
export interface OriginalChange {
  releaseKey: string;
  from: string;
  through: string;
  receivedAt: string;
  releasedAt: string | null;
  sourceHash: string;
  value: number;
  direction: -1 | 0 | 1;
}

export const equityFunds = ["SPY", "QQQ", "IWM", "DIA"] as const;
export const signed = (value: number) => value > 0 ? 1 : value < 0 ? -1 : 0;
export function originalInstant(value: unknown): value is string {
  return typeof value === "string" && value.length === 24 && !!publicDate(value) && new Date(value).toISOString() === value;
}

const hash = (body: string) => createHash("sha256").update(body).digest("hex");
const digest = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const MAX_BYTES = 2_000_000;

/** Same observed-date freshness as the issued panel. A carried-forward failure is not a new delivery. */
export function originalSignal(snapshot: OriginalSnapshot, id: string, days: number) {
  const matches = snapshot.signals.filter(s => s.id === id);
  if (matches.length !== 1 || !originalInstant(snapshot.cutoff)) return null;
  const signal = matches[0], { observedAt, retrievedAt, sha256 } = signal.source;
  if (signal.status !== "available" || signal.staleAfterDays !== days || signal.collectionNote !== undefined ||
      signal.failureKind !== undefined || !digest(sha256) || !originalInstant(retrievedAt) || retrievedAt > snapshot.cutoff ||
      !observedAt || observedAt !== publicDate(observedAt) || observedAt > retrievedAt.slice(0, 10) ||
      Date.parse(snapshot.cutoff) - Date.parse(observedAt) > days * 86_400_000 ||
      signal.series.length < 2 || signal.series.at(-1)?.date !== observedAt ||
      signal.series.some((p,i) => !Number.isFinite(p.value) || !p.date || publicDate(p.date) !== p.date ||
        (i > 0 && signal.series[i-1].date >= p.date))) return null;
  return { signal, through: observedAt, receivedAt: retrievedAt, sourceHash: sha256 };
}

type Provider = "cftc-option-print" | "cftc-option-interest" | "cftc-print" | "cftc-managers" | "twse-taiex-price" | "twse-taiex-return" | "twse-return-month" | "twse-return-daily" | "nyfed-repo-use";
type Identity = Pick<OriginalChange, "receivedAt" | "sourceHash">;
function files(root: string, provider: Provider, { sourceHash, receivedAt }: Identity) {
  if (!isAbsolute(root) || !digest(sourceHash) || !originalInstant(receivedAt)) throw Error("Invalid source delivery identity");
  const directory = join(root, ".consensus", "private-" + provider, "v1");
  return {
    body: join(directory, "bodies", sourceHash + ".json"),
    delivery: join(directory, "deliveries", hash(receivedAt + ":" + sourceHash) + ".json"),
  };
}

function manifest(provider: Provider, url: string, { sourceHash, receivedAt }: Identity, text: string) {
  const bytes = Buffer.byteLength(text, "utf8");
  if (!bytes || bytes > MAX_BYTES || hash(text) !== sourceHash) throw Error("Invalid original bytes");
  return { version: 1, provider, url, sha256: sourceHash, receivedAt, bytes };
}

async function readPrivate(path: string, limit: number): Promise<unknown> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || (stat.mode & 0o077) || !stat.size || stat.size > limit) throw Error("Invalid private source file");
    return JSON.parse(await file.readFile("utf8"));
  } finally { await file.close(); }
}

async function saveOnce(path: string, value: unknown, limit: number) {
  const directory = dirname(path);
  await durableDirectory(directory, 0o700);
  const stat = await lstat(directory);
  if (!stat.isDirectory() || (stat.mode & 0o077)) throw Error("Invalid private source directory");
  try {
    const saved = await readPrivate(path, limit);
    if (!isDeepStrictEqual(saved, value)) throw Error("Conflicting private source receipt");
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  try { await durableJSON(path, value, true); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST" || !isDeepStrictEqual(await readPrivate(path, limit), value)) throw error;
  }
}

// An exact UTF-8 text body can be shared by many captures. Only an immutable,
// timestamp-specific delivery proves receipt by that edition's cutoff.
const BODY_LIMIT = MAX_BYTES * 2 + 16;
const DELIVERY_LIMIT = 2048;
export async function retainPublicOriginal(root: string, provider: Provider, url: string, doc: PublicDocument) {
  const identity = { receivedAt: doc.retrievedAt, sourceHash: doc.sha256 };
  const paths = files(root, provider, identity), delivery = manifest(provider, url, identity, doc.text);
  if (Buffer.byteLength(JSON.stringify(doc.text)) + 1 > BODY_LIMIT) throw Error("Encoded source exceeds receipt limit");
  await saveOnce(paths.body, doc.text, BODY_LIMIT);
  await saveOnce(paths.delivery, delivery, DELIVERY_LIMIT);
}

/** Read only the two names pinned by the public signal. Never collect, repair, search or substitute. */
export async function replayPublicOriginal(root: string, provider: Provider, url: string, identity: Identity) {
  const paths = files(root, provider, identity);
  const delivery = await readPrivate(paths.delivery, DELIVERY_LIMIT);
  const text = await readPrivate(paths.body, BODY_LIMIT);
  if (typeof text !== "string" || !isDeepStrictEqual(delivery, manifest(provider, url, identity, text)))
    throw Error("Source delivery does not match the issued observation");
  return text;
}
