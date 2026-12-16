import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { durableDirectory, durableJSON } from "../lib/publication-storage.ts";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { extendedResearchSession } from "../lib/consensus/extended-research-calendar.ts";
import { isFullKibotSession, kibotHistorySource, MAX_KIBOT_RESPONSE_BYTES } from "../lib/consensus/kibot.ts";
import { chronologicalSplit, predict, trainCandidate, type TrainingRow } from "../lib/consensus/learning.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";
import { sourceChunk, sourceResponse } from "../lib/consensus/source-failure.ts";
import { newYorkTimestamp } from "../lib/consensus/time.ts";
import { JoltsDataError, parseJolts, type JoltsObservation, type JoltsSeries } from "../lib/consensus/jolts.ts";
import { joltsIndex, joltsLinks, storedJolts } from "../lib/consensus/jolts-originals.ts";
import { selectReservedPrices } from "./research-h6-retail-iwm.ts";

const web = fileURLToPath(new URL("../", import.meta.url));
const directory = resolve(web, ".consensus/private-jolts-iwm");
const prior = resolve(web, ".consensus/private-h6-retail-iwm");
const method = "prelaunch-iwm-jolts-openings-hires-v1";
const before = "2026-11-03T06:28:30.460Z";
const policyHash = "7a6d4786a21e4e739205d71b1cc96ccca6479b9ef175c2f212ef53c8203d0760";
const catalogHash = "cea5bca795c1522de44bfa2e8eba0d322ac85d2a49e44ba86b223f84da009e35";
const hash = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const digest = async (path: string) => hash(await readFile(resolve(web, path)));
type Clock = typeof extendedResearchSession;
type Feature = { day: string; release: string; month: string; issuedAt: string; closeAt: string; features: number[] };
type Draw = [number, number, number];
interface PriceFile { source: string; basis: "raw" | "splits"; receivedAt: string; sha256: string; csv: string }

async function pinned<T>(name: string, checksum: string) {
  const file = resolve(prior, name + ".json");
  const record = await readResearchReceipt<T>(file);
  if (!record || await digest(file) !== checksum) throw Error("Prior research receipt differs");
  return record;
}
async function save<T>(path: string, value: T) {
  const existing = await readResearchReceipt<T>(path);
  if (existing) assert.deepEqual(value, existing, "Immutable study record differs");
  else await durableJSON(path, value, true);
}
const dayAfter = (day: string) => new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10);
export function buildJoltsCohort(releases: JoltsObservation[], dol: Set<string>, h6: Set<string>, clock: Clock) {
  const rows: Feature[] = [];
  const excluded: { release: string; day: string; reason: string }[] = [];
  const features = (s: JoltsSeries) => Math.max(-1, Math.min(1, Math.log(s.current / s.prior) / 0.1));
  const entries = releases.map((r, index) => {
    let day = dayAfter(r.day), session = clock(day);
    for (let i = 0; !session && i < 8; i++) session = clock(day = dayAfter(day));
    if (!session || session.session !== day || day < "2008-01-01" || day >= "2022-01-01")
      throw Error("Invalid or missing JOLTS session");
    return { r, index, day, session };
  });
  for (const { r, index, day, session } of entries) {
    const issuedAt = newYorkTimestamp(day.replaceAll("-", "") + "T074800");
    if (!issuedAt || issuedAt >= session.openAt || session.closeAt >= before || r.publishedAt >= issuedAt)
      throw Error("Invalid JOLTS information clock");
    const reason = !isFullKibotSession(session.openAt, session.closeAt) ? "short_session"
      : dol.has(day) ? "dol" : h6.has(day) ? "h6"
      : entries.some(entry => entry.index !== index && (entry.day === day || entry.r.period === r.period)) ? "duplicate" : null;
    if (reason) excluded.push({ release: r.day, day, reason });
    else rows.push({ day, month: r.period, release: r.day, issuedAt, closeAt: session.closeAt,
      features: [features(r.hires), features(r.openings)] });
  }
  if (rows.some((r, i) => i > 0 && r.day <= rows[i - 1].day)) throw Error("Out-of-order JOLTS sessions");
  return { rows, excluded };
}

export function joltsIntervals(differences: Draw[]) {
  if (differences.length < 20 || differences.some(row => row.length !== 3 ||
      row.some(x => !Number.isFinite(x) || Math.abs(x) > 1))) throw Error("Expected complete paired loss differences");
  const draws = Array.from({ length: 3 }, () => new Float64Array(161_999));
  let state = 20261213;
  const n = differences.length;
  for (let iteration = 0; iteration < draws[0].length; iteration++) {
    const sum = [0, 0, 0];
    for (let used = 0; used < n; used += 3) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      const start = Math.floor((state / 4294967296) * (n - 2));
      for (let offset = 0; offset < Math.min(3, n - used); offset++)
        for (let j = 0; j < 3; j++) sum[j] += differences[start + offset][j];
    }
    for (let j = 0; j < 3; j++) draws[j][iteration] = sum[j] / n;
  }
  return draws.map((data, j) => ({
    mean: differences.reduce((s, row) => s + row[j], 0) / n,
    correctedLower: data.sort()[Math.floor((data.length + 1) / 40500) - 1],
  }));
}

function sourceClock(older: Record<string, { early: boolean }>): Clock {
  return (day: string) => {
    if (day >= "2016-01-01") return extendedResearchSession(day);
    if (day < "2008-01-01") throw Error("Date outside the JOLTS research calendar");
    if (!older[day]) return null;
    const compact = day.replaceAll("-", "");
    return {
      session: day,
      openAt: newYorkTimestamp(compact + "T093000")!,
      closeAt: newYorkTimestamp(compact + (older[day].early ? "T130000" : "T160000"))!,
    };
  };
}
async function historicalPrices(
  root: string,
  rows: Feature[],
  clock: Clock,
  capture: boolean,
  reservedAt: string,
) {
  const sign = new Map<string, number>(),
    sourceHashes: Record<string, string> = {};
  for (const year of new Set(rows.map((r) => r.day.slice(0, 4)))) {
    const targets = rows.filter((r) => r.day.startsWith(year)).map((r) => r.day);
    const [from, through] = [targets[0], targets.at(-1)!];
    const allDays: string[] = [];
    for (let day = from; day <= through; day = dayAfter(day)) if (clock(day)) allDays.push(day);
    for (const basis of ["raw", "splits"] as const) {
      const name = "IWM-" + from + "-" + through + "-" + basis + ".json";
      const file = resolve(root, "prices", name),
        source = kibotHistorySource("IWM", from, through, basis);
      let receipt = await readResearchReceipt<PriceFile>(file);
      if (!receipt && capture) {
        await wait(1280);
        const url = new URL(source);
        url.searchParams.set("user", "guest");
        url.searchParams.set("password", "guest");
        const response = await sourceResponse(fetch, url.href, {
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(15000),
        });
        const reader = response.body!.getReader(),
          parts: Uint8Array[] = [];
        let bytes = 0;
        try {
          for (;;) {
            const chunk = await sourceChunk(reader);
            if (chunk.done) break;
            bytes += chunk.value.byteLength;
            if (bytes > MAX_KIBOT_RESPONSE_BYTES) throw Error("Oversized research price response");
            parts.push(chunk.value);
          }
        } catch (error) {
          await reader.cancel().catch(() => undefined);
          throw error;
        } finally {
          reader.releaseLock();
        }
        const raw = Buffer.concat(parts),
          csv = raw.toString("utf8");
        selectReservedPrices(csv, allDays, targets, clock);
        receipt = { source, basis, receivedAt: new Date().toISOString(), sha256: hash(raw), csv };
        await save(file, receipt);
      }
      if (
        !receipt ||
        receipt.source !== source ||
        receipt.basis !== basis ||
        hash(receipt.csv) !== receipt.sha256 ||
        !receipt.receivedAt || new Date(receipt.receivedAt).toISOString() !== receipt.receivedAt ||
        receipt.receivedAt <= reservedAt ||
        receipt.receivedAt > new Date().toISOString()
      )
        throw Error("Invalid or missing native evaluation-price receipt " + name);
      for (const bar of selectReservedPrices(receipt.csv, allDays, targets, clock)) {
        const direction = Math.sign(bar.close - bar.open);
        if (basis === "splits" && direction !== sign.get(bar.session))
          throw Error("Native bases disagree on reserved outcome " + bar.session);
        if (basis === "raw") sign.set(bar.session, direction);
      }
      sourceHashes[name] = hash(await readFile(file));
    }
  }
  return { sign, sourceHashes };
}

async function runStudy(action: "reserve" | "capture" | "replay") {
  const policyFile = resolve(web, "scripts/jolts-iwm-policy.json");
  assert.equal(await digest(policyFile), policyHash);
  const policy = JSON.parse(await readFile(policyFile, "utf8"));
  const pins = policy.pins;
  assert.equal(policy.before, before);
  assert.equal(policy.id, method);
  const scripts = [
    "scripts/research-jolts-iwm.ts", "scripts/collect-jolts-originals.ts", "scripts/research-h6-retail-iwm.ts",
    "lib/consensus/jolts-originals.ts", "lib/consensus/jolts.ts", "lib/consensus/time.ts",
    "lib/consensus/extended-research-calendar.ts", "lib/consensus/kibot.ts",
    "lib/consensus/model.ts", "lib/consensus/learning.ts", "lib/consensus/research-price-capture.ts",
    "lib/consensus/exchange-calendar.ts", "lib/consensus/research-session-calendar.ts", "lib/public-normalization.ts",
  ];
  const implementation = Object.fromEntries(await Promise.all(scripts.map(async f => [f, await digest(f)] as const)));
  assert.equal(implementation[scripts[6]], pins.extended);
  for (const k of ["model", "learning", "kibot"]) assert.equal(implementation["lib/consensus/" + k + ".ts"], pins[k]);
  const calendar = await pinned<{ days: Record<string, { early: boolean }> }>("historical-sessions", pins.calendar);
  const clock = sourceClock(calendar.days);
  const old = await pinned<{ previousIWM2016To2019: unknown[] }>("earlier-overlap", pins.otherStudies);
  assert.deepEqual(old.previousIWM2016To2019, []);
  const exclusions = await pinned<{ releases: { day: string }[] }>("excluded-roster", pins.dol);
  const bank = await pinned<{ rows: { day: string }[] }>("cohort", pins.h6);
  const dol = new Set(exclusions.releases.map(r => r.day));
  const h6 = new Set(bank.rows.map(r => r.day));
  assert.equal(dol.size, 147);
  assert.equal(h6.size, 136);
  const catalog = await storedJolts(directory, "index", joltsIndex);
  assert.equal(catalog.sha256, catalogHash);
  const candidates = joltsLinks(catalog.body).filter(l => l.day >= "2008-01-01" && l.day < "2022-01-01");
  assert.equal(candidates.length, 168);
  const releases: JoltsObservation[] = [];
  const rejected: { release: string; reason: string }[] = [];
  const sources = [];
  for (const link of candidates) {
    const original = await storedJolts(resolve(directory, "originals"), link.day, link.url);
    sources.push({ ...link, sha256: original.sha256, retrievedAt: original.retrievedAt });
    try {
      const parsed = parseJolts(original.body, link);
      if (parsed.publishedAt > original.retrievedAt) throw Error("Historical release arrived before publication");
      releases.push(parsed);
    } catch (error) {
      if (!(error instanceof JoltsDataError) ||
          !["Correction or reissue notice", "Contradictory index entry"].includes(error.message)) throw error;
      rejected.push({ release: link.day, reason: error.message });
    }
  }
  assert.equal(rejected.length, 20);
  const { rows, excluded } = buildJoltsCohort(releases, dol, h6, clock);
  const metadata = rows.map(r => ({ id: "IWM-" + r.day, engineVersion: method,
    issuedAt: r.issuedAt, labelKnownAt: r.closeAt, features: r.features, up: 0 as const }));
  const split = chronologicalSplit(metadata);
  assert.equal(split.train.length + split.validation.length + split.test.length, rows.length);
  const cohort = { method, policyHash, before, catalogHash, sources, rejected, excluded, rows,
    train: split.train.map(r => r.id), validation: split.validation.map(r => r.id), test: split.test.map(r => r.id) };
  const cohortFile = resolve(directory, "cohort.json");
  const reservationFile = resolve(directory, "reservation.json");
  if (action === "reserve") await save(cohortFile, cohort);
  assert.deepEqual(await readResearchReceipt(cohortFile), cohort);
  const fields = { method, policyHash, implementation, cohortSha256: await digest(cohortFile),
    status: rows.length >= 120 ? "ready" : "insufficient_data" };
  let reservation = await readResearchReceipt<typeof fields & { frozenAt: string }>(reservationFile);
  if (!reservation && action === "reserve") {
    reservation = { ...fields, frozenAt: new Date().toISOString() };
    await save(reservationFile, reservation);
  }
  if (!reservation || reservation.frozenAt !== new Date(reservation.frozenAt).toISOString() ||
      reservation.frozenAt > new Date().toISOString() ||
      sources.some(s => s.retrievedAt >= reservation!.frozenAt)) throw Error("Missing prior reservation");
  assert.deepEqual(reservation, { ...fields, frozenAt: reservation.frozenAt });
  const stats = {
    originals: sources.length, rejected: rejected.length, excluded: excluded.length,
    pairedCandidates: rows.length, train: cohort.train.length, validation: cohort.validation.length, test: cohort.test.length,
    reservation: await digest(reservationFile),
  };
  if (action === "reserve" || fields.status !== "ready") return { ...stats, status: fields.status };
  if (action === "capture") await durableDirectory(resolve(directory, "prices"), 0o700);
  const { sign, sourceHashes } = await historicalPrices(directory, rows, clock, action === "capture", reservation.frozenAt);
  assert.equal(sign.size, rows.length);
  const combined: TrainingRow[] = metadata.map((r, i) => ({ ...r, up: sign.get(rows[i].day)! > 0 ? 1 : 0 }));
  const control = combined.map(r => ({ ...r, features: [r.features[1]] }));
  const result = trainCandidate(combined, before), baseline = trainCandidate(control, before);
  if (result.status !== "evaluated" || baseline.status !== "evaluated")
    throw Error("Existing learning gate did not admit this cohort");
  const { train, test } = chronologicalSplit(combined);
  const rate = train.reduce((s, r) => s + r.up, 0) / train.length;
  const differences = test.map((r): Draw => {
    const loss = (p: number) => (p - r.up) ** 2;
    const candidate = loss(predict(result.model, r.features));
    return [loss(predict(baseline.model, [r.features[1]])) - candidate, loss(rate) - candidate, loss(0.5) - candidate];
  });
  const uncertainty = joltsIntervals(differences);
  const passed = result.model.weights[0] > 0 && uncertainty.every(d => d.mean > 0.01 && d.correctedLower > 0);
  const scores = { method, before, ...stats, combined: result.candidateBrier, control: baseline.candidateBrier,
    trainingBase: result.baseRateBrier, coin: 0.25, coefficient: result.model.weights[0], uncertainty, passed };
  const resultFile = resolve(directory, "result.json");
  const report = { ...scores, sourceHashes, combinedHash: result.datasetHash, controlHash: baseline.datasetHash };
  if (action === "capture") await save(resultFile, report);
  assert.deepEqual(await readResearchReceipt(resultFile), report);
  return { ...scores, resultHash: await digest(resultFile) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const action = process.argv[2];
  if (process.argv.length !== 3 || (action !== "reserve" && action !== "capture" && action !== "replay"))
    throw Error("Usage: research-jolts-iwm.ts reserve|capture|replay");
  const release = await acquirePublicationLock(web, "research-jolts-iwm");
  let failure;
  try { console.log(JSON.stringify(await runStudy(action), null, 2)); }
  catch (error) { failure = { error }; throw error; }
  finally { await finishPublicationLock(release, failure); }
}
