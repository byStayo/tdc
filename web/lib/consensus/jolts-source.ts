import { createHash } from "node:crypto";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { decodeJolts, fetchJolts, joltsIndex, joltsLinks, type JoltsLink } from "./jolts-originals.ts";
import { parseJolts, previousJoltsPeriod } from "./jolts.ts";
import { JOLTS_ID, joltsSignal, validateJolts } from "./jolts-signal.ts";
import type { Fetcher } from "./public-source.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { SourceTransportError } from "./source-failure.ts";
import { newYorkTimestamp } from "./time.ts";
import type { Signal } from "./types.ts";

type Original = Awaited<ReturnType<typeof fetchJolts>>;
type Packet = { version: 1; catalog: Original; previous: Original; current: Original };
type State = { sha256: string | null; day: string | null; checkedAt: string };
const directory = (root: string) => join(root, ".consensus/private-jolts-live/v1");
const state = (root: string) => join(directory(root), "latest.json");
const hash = (packet: Packet) => createHash("sha256").update(JSON.stringify(packet)).digest("hex");
const packetPath = (root: string, sha: string) => {
  if (!/^[a-f0-9]{64}$/.test(sha)) throw Error("Invalid JOLTS packet hash");
  return join(directory(root), sha + ".json");
};

function latest(catalog: Original, cutoff: string) {
  const { body } = decodeJolts(catalog, joltsIndex, cutoff);
  const links = joltsLinks(body);
  const [previous, current] = links.slice(-2);
  const seen = new Set(links.map(l => l.url));
  if (!previous || !current || current.period < "2026-09" ||
      previous.period !== previousJoltsPeriod(current.period) ||
      [...body.matchAll(/\/news\.release\/archives\/jolts_\d{8}\.htm/gi)].some(m => !seen.has("https://www.bls.gov" + m[0])))
    throw Error("Unresolved JOLTS archive entries");
  return { previous, current };
}

export function nextJoltsTime(body: string, period: string) {
  const text = body.replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ");
  const notices = [...text.matchAll(/Job Openings and Labor Turnover news release for ([a-z]+) (20\d{2}) is scheduled to be (?:published|released) on ([a-z]+), ([a-z]+) (\d{1,2}), (20\d{2}), at 10:00 a\.m\. \(ET\)/gi)];
  if (notices.length !== 1) throw Error("Missing or ambiguous JOLTS expiry");
  const [, ref, year, weekday, month, date, y] = notices[0];
  const names = "January February March April May June July August September October November December".split(" ");
  const number = (name: string) => String(names.indexOf(name) + 1).padStart(2, "0");
  const day = y + "-" + number(month) + "-" + date.padStart(2, "0");
  const at = newYorkTimestamp(day.replaceAll("-", "") + "T100000");
  if (!at || previousJoltsPeriod(year + "-" + number(ref)) !== period ||
      day.slice(0, 7) <= year + "-" + number(ref) ||
      new Date(at).toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "long" }) !== weekday)
    throw Error("Unexpected BLS next release period or clock");
  return at;
}

function release(original: Original, link: JoltsLink, cutoff: string) {
  const { body } = decodeJolts(original, link.url, cutoff);
  const row = parseJolts(body, link);
  if (row.publishedAt > original.retrievedAt) throw Error("Premature JOLTS delivery");
  return { row, next: nextJoltsTime(body, link.period) };
}

export function replayJolts(packet: Packet, cutoff: string) {
  if (!packet || packet.version !== 1 || Object.keys(packet).sort().join() !== "catalog,current,previous,version")
    throw Error("Invalid JOLTS original packet");
  const pair = latest(packet.catalog, cutoff);
  const a = release(packet.previous, pair.previous, cutoff);
  const b = release(packet.current, pair.current, cutoff);
  if (a.next !== b.row.publishedAt || packet.catalog.retrievedAt < b.row.publishedAt)
    throw Error("BLS dates disagree across releases");
  const retrievedAt = [packet.catalog, packet.previous, packet.current].map(r => r.retrievedAt).sort().at(-1)!;
  return joltsSignal({ current: b.row, previous: a.row, nextReleaseAt: b.next }, retrievedAt, hash(packet), cutoff);
}

async function saved(root: string, digest: string, cutoff: string) {
  const packet = await readResearchReceipt<Packet>(packetPath(root, digest));
  if (!packet || hash(packet) !== digest) throw Error("JOLTS source packet changed");
  return replayJolts(packet, cutoff);
}

export async function loadJolts(root: string, cutoff: string): Promise<Signal | null> {
  const last = await readResearchReceipt<State>(state(root));
  if (!last || !last.sha256) return null;
  if (last.checkedAt !== new Date(last.checkedAt).toISOString() || last.checkedAt > cutoff)
    throw Error("JOLTS receipt follows the cutoff");
  const row = await saved(root, last.sha256, last.checkedAt);
  if (row.jolts!.current.day !== last.day) throw Error("Mismatched JOLTS date");
  return cutoff < row.jolts!.nextReleaseAt ? row : null;
}

export async function collectJolts(root: string, fetcher: Fetcher = fetch, now = () => new Date().toISOString()) {
  await durableDirectory(directory(root), 0o700);
  const previousState = await readResearchReceipt<State>(state(root));
  try {
    const catalog = await fetchJolts(joltsIndex, fetcher);
    const links = latest(catalog, now());
    const previous = await fetchJolts(links.previous.url, fetcher);
    const current = await fetchJolts(links.current.url, fetcher);
    const packet: Packet = { version: 1, catalog, previous, current };
    const checkedAt = now();
    const row = replayJolts(packet, checkedAt);
    const day = links.current.day;
    if (previousState?.day && previousState.day > day) throw Error("BLS index went backwards");
    const witness = join(directory(root), day + ".json");
    const original = await readResearchReceipt<{ sha256: string }>(witness);
    if (original) {
      // The archive navigation may change. Reuse the first verified capture when all
      // printed observations and both clocks still agree. Never rewrite a vintage.
      const first = await saved(root, original.sha256, checkedAt);
      if (!isDeepStrictEqual(first.jolts, row.jolts)) throw Error("BLS original was revised");
      await durableJSON(state(root), { day, checkedAt, sha256: original.sha256 });
      return first;
    }
    const sha256 = hash(packet);
    await durableJSON(packetPath(root, sha256), packet, true);
    await durableJSON(witness, { sha256 }, true);
    await durableJSON(state(root), { day, checkedAt, sha256 });
    return row;
  } catch (error) {
    if (!(error instanceof SourceTransportError))
      await durableJSON(state(root), { day: previousState?.day ?? null, checkedAt: now(), sha256: null });
    throw error;
  }
}

export async function verifyJoltsOriginals(root: string, signals: Signal[], cutoff: string) {
  validateJolts(signals, cutoff);
  const row = signals.find(s => s.id === JOLTS_ID);
  if (row && (!isDeepStrictEqual(row, await saved(root, row.source.sha256!, cutoff)) ||
              !isDeepStrictEqual(row, await loadJolts(root, cutoff))))
    throw Error("JOLTS originals no longer support this publication");
}
