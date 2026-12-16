import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { durableDirectory, durableJSON } from "../lib/publication-storage.ts";
import { asIssuedConsensus } from "../lib/consensus/as-issued.ts";
import type { CashDistribution } from "../lib/consensus/corporate-adjustment.ts";
import { evaluateOutcome, outcomeKey, outcomeTrainingRow, outcomeWindowSessions, performance, selectScoredOutcomes } from "../lib/consensus/evaluation.ts";
import { observationCutoff, outcomeClockMap, researchOutcomeAvailability, type OutcomeAvailability } from "../lib/consensus/outcome-availability.ts";
import type { Outcome } from "../lib/consensus/types.ts";
import { permitsModelInputs } from "../lib/consensus/model.ts";
import { exchangeCalendarVersion, exchangeSession, REVIEWED_EXCHANGE_THROUGH, availableExchangeSessions } from "../lib/consensus/exchange-calendar.ts";
import { verifyPublicationTree } from "../lib/consensus/history.ts";
import { planCandidate } from "../lib/consensus/learning.ts";
import { assertCommittedReservations, MINIMUM_TEST_LABELS, PROSPECTIVE_MINIMUM, readReservations } from "../lib/consensus/learning-audit.ts";
import { preserveMarketParquetSample } from "../lib/consensus/marketparquet-sample-snapshots.ts";
import { marketParquetHoldouts } from "../lib/consensus/marketparquet-learning.ts";
import { ETF_SYMBOLS, MARKETPARQUET_SOURCE, marketParquetEvidence, marketParquetIssuerFingerprints, matchesMarketParquetReview, reviewedMarketParquetDays, type MarketParquetDay } from "../lib/consensus/marketparquet.ts";
import { MARKETPARQUET_AGGREGATE_FILE, validateMarketParquetAggregate } from "../lib/consensus/marketparquet-aggregate.ts";
import { loadLicensedSettlement, MarketParquetHorizonDisagreement, type LicensedCapture } from "../lib/consensus/marketparquet-settlement.ts";
import { ENGINE_VERSION, FAMILIES } from "../lib/consensus/registry.ts";
import { newYorkDate } from "../lib/consensus/time.ts";
import { HORIZONS } from "../lib/consensus/types.ts";

type Issuer = { symbol: typeof ETF_SYMBOLS[number]; source: string; sha256: string; cash: CashDistribution[] };
type UnavailableDay = { session: string; httpStatus: number };
type Capture = { sessions: (MarketParquetDay | UnavailableDay)[]; distributions: Issuer[]; licensedCapture?: LicensedCapture };
type Ledger = { schemaVersion: 1; capturedAt?: string; expectedSessions?: string[]; bars: MarketParquetDay[];
  distributions: Issuer[]; licensedCapture?: LicensedCapture };
const arguments_ = process.argv.slice(2);
if (arguments_.length > 1 || arguments_.some(arg => !["--publish", "--scheduled"].includes(arg)))
  throw new Error("Usage: evaluate-marketparquet.ts [--publish | --scheduled]");
const root = fileURLToPath(new URL("../", import.meta.url));
const directory = resolve(root, ".consensus/private-marketparquet");
let credential = process.env.MARKETPARQUET_ARCHIVE_LICENSE === "confirmed" ?
  process.env.MARKETPARQUET_API_KEY : undefined;
if (!credential && arguments_[0]) {
  const path = resolve(directory, "credentials.json");
  try {
    if ((await stat(path)).mode & 0o077) throw new Error("MarketParquet credentials must be private");
    const file = JSON.parse(await readFile(path, "utf8"));
    if (file.archiveLicense !== "confirmed" || typeof file.apiKey !== "string" || !/^bt_[A-Za-z0-9_-]+$/.test(file.apiKey))
      throw new Error("Invalid MarketParquet credentials");
    credential = file.apiKey;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}
const licensed = !!credential;
if (arguments_[0] === "--publish" && !licensed)
  throw new Error("Public results require an activated MarketParquet archive license and licensed API key");
if (arguments_[0] === "--scheduled" && !licensed) {
  console.log("MarketParquet production collection is waiting for an activated archive license");
  process.exit(0);
}

const ledgerPath = resolve(directory, licensed ? "licensed.json" : "sample.json");
const release = await acquirePublicationLock(root, "marketparquet-evaluation");
let failure: { error: unknown } | undefined;
try {
  const now = new Date().toISOString();
  const { current, snapshots } = await verifyPublicationTree(root);
  const from = newYorkDate(snapshots[0].issuedAt);
  const yesterday = new Date(Date.parse(newYorkDate(now)) - 86400000).toISOString().slice(0, 10);
  const completed = availableExchangeSessions(from, yesterday);
  const calendar = availableExchangeSessions(from, REVIEWED_EXCHANGE_THROUGH);
  const through = completed.at(-1)!;
  let old: Ledger | undefined;
  try {
    old = JSON.parse(await readFile(ledgerPath, "utf8"));
    if (old?.schemaVersion !== 1 || !Array.isArray(old.bars) || !Array.isArray(old.distributions))
      throw new Error("Invalid private MarketParquet ledger");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const saved = new Map((old?.bars ?? []).map(file => [file.session, file]));
  // Reconcile every available day in the evaluated range together. Daily
  // labels can use cached days, since within-day scale cancels. Short sessions
  // are captured for reconciliation and stay out of the evidence until reviewed.
  const requests = completed.filter(day => licensed || Date.parse(through) - Date.parse(day) <= 7 * 86400000);
  const { stdout } = await promisify(execFile)("uv", ["run", "--script", resolve(root, "scripts/collect-marketparquet.py"),
    licensed ? "licensed" : "sample", ...requests], {
    timeout: 120000, maxBuffer: 2_000_000,
    env: { ...process.env, MARKETPARQUET_API_KEY: credential, PYTHONDONTWRITEBYTECODE: "1" },
  });
  const capturedAt = new Date().toISOString();
  const incoming = JSON.parse(stdout) as Capture;
  const issuerBySymbol = new Map(incoming.distributions.map(issuer => [issuer.symbol, issuer]));
  if (issuerBySymbol.size !== ETF_SYMBOLS.length || ETF_SYMBOLS.some(symbol => !issuerBySymbol.has(symbol)))
    throw new Error("All five issuer histories are required");
  for (const issuer of old?.distributions ?? []) {
    const updated = issuerBySymbol.get(issuer.symbol);
    if (!updated || issuer.cash.filter(event => event.session <= through).some(event =>
      !updated.cash.some(candidate => candidate.session === event.session && candidate.amount === event.amount)))
      throw new Error(`Issuer revised a previously recorded distribution for ${issuer.symbol}`);
  }
  const fetchedDays = new Set<string>();
  for (const file of incoming.sessions) {
    if (!("bars" in file)) continue;
    fetchedDays.add(file.session);
    const previous = saved.get(file.session);
    if (previous && ETF_SYMBOLS.some(symbol =>
      Math.abs(file.bars[symbol].close / previous.bars[symbol].close - 1) > 0.02))
      throw new Error("MarketParquet changed the cached price basis. Reconcile the complete series before evaluation.");
    saved.set(file.session, file);
  }
  const captured = [...saved.values()].sort((a, b) => a.session.localeCompare(b.session));
  // Only an independent price and issuer review can release a holding period or an early close.
  let multiSessionReviewedThrough: string | null = null;
  let reviewedEarlyCloses: string[] = [];
  try {
    const review = JSON.parse(await readFile(resolve(directory, licensed ? "licensed-actions-review.json" : "actions-review.json"), "utf8"));
    const early = review.earlyClosesVerified ?? [];
    if (typeof review.through !== "string" || !exchangeSession(review.through) ||
        review.through < from || review.through > through ||
        review.splitBasisVerified !== true || review.issuerActionsVerified !== true ||
        !Array.isArray(early) || early.some((day: unknown) => typeof day !== "string" || !exchangeSession(day) ||
          day > review.through || Date.parse(exchangeSession(day)!.closeAt) - Date.parse(exchangeSession(day)!.openAt) >= 6.5 * 3600000))
      throw new Error("Invalid MarketParquet corporate-action review");
    if (typeof review.evidence !== "string" || !/^reconciliation-[0-9TZ-]+\.json$/.test(review.evidence))
      throw new Error("MarketParquet review needs its reconciliation evidence");
    const evidence = JSON.parse(await readFile(resolve(directory, review.evidence), "utf8"));
    if (matchesMarketParquetReview(evidence, licensed ? "licensed" : "sample", review.through,
      captured, marketParquetIssuerFingerprints(incoming.distributions, licensed ? from : captured[0]?.session ?? from, review.through)) &&
      JSON.stringify(evidence.earlyClosesVerified) === JSON.stringify(early) && (!licensed ||
        (evidence.reconciledAt === review.reviewedAt && (await loadLicensedSettlement(root, now, {
          through: review.through, reviewedAt: review.reviewedAt, ledgerSha256: evidence.ledgerSha256,
        })).length === ETF_SYMBOLS.length))) {
      multiSessionReviewedThrough = review.through;
      reviewedEarlyCloses = early;
    }
  } catch (error) {
    if (error instanceof MarketParquetHorizonDisagreement) {
      console.error(error.message + ". Earlier approval withheld. Continuing private price collection.");
    } else if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const bars = reviewedMarketParquetDays(captured, reviewedEarlyCloses);
  if (!bars.length) throw new Error("MarketParquet returned no usable completed ETF sessions");
  const usable = new Set(bars.map(file => file.session));
  const unreviewedEarlyCloses = captured.map(file => file.session).filter(session => !usable.has(session));
  const refetched = new Set(fetchedDays);
  for (const session of unreviewedEarlyCloses) fetchedDays.delete(session);
  const cash = Object.fromEntries(incoming.distributions.map(issuer => [issuer.symbol, issuer.cash])) as
    Parameters<typeof marketParquetEvidence>[2];
  const evidence = marketParquetEvidence(calendar, bars, cash);
  const outcomes = snapshots.flatMap(snapshot => evidence.flatMap(prices => HORIZONS.flatMap(horizon => {
    if (horizon !== "daily") {
      const window = outcomeWindowSessions(snapshot.issuedAt, horizon, calendar);
      if (!multiSessionReviewedThrough || !window.length || window.at(-1)! > multiSessionReviewedThrough || window.some(day => !fetchedDays.has(day)))
        return [];
    }
    const row = evaluateOutcome(snapshot, prices, horizon, now);
    return row ? [row] : [];
  })));
  const { selected, policy } = selectScoredOutcomes(outcomes);
  const evaluationFile = resolve(directory, licensed ? "licensed-evaluation.json" : "sample-evaluation.json");
  const previous = await readFile(evaluationFile, "utf8").then(t => JSON.parse(t) as { outcomes: Outcome[]; availability?: OutcomeAvailability })
    .catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") return undefined; throw e; });
  const verifiedAt = new Date().toISOString();
  const availability = researchOutcomeAvailability(outcomes, verifiedAt, previous);
  const clocks = outcomeClockMap(outcomes, availability);
  const evaluatedAt = await observationCutoff(verifiedAt);
  const reservations = await readReservations(root);
  const byId = new Map(snapshots.map(snapshot => [snapshot.id, snapshot]));
  const savedHoldout = licensed && reservations.length ? await marketParquetHoldouts(root, snapshots, reservations) : null;
  const cohorts = [];
  // Only evaluate-consensus owns new reservations, tests and model activation.
  const trainingPerformed = false;
  const publish = !!arguments_[0] && licensed && multiSessionReviewedThrough === through && selected.length > 0 &&
    completed.every(day => refetched.has(day));
  if (publish) await assertCommittedReservations(root);
  await durableDirectory(directory, 0o700);
  for (const instrument of ETF_SYMBOLS) for (const horizon of HORIZONS) {
    const rows = selected.filter(row => row.instrument === instrument && row.horizon === horizon &&
      row.engineVersion === ENGINE_VERSION);
    const prior = reservations.filter(row => row.instrument === instrument && row.horizon === horizon)
      .sort((a, b) => b.attempt - a.attempt)[0];
    const eligible = rows.filter(row => permitsModelInputs(byId.get(row.snapshotId)!, instrument, horizon));
    const trainingRows = eligible.map(row => outcomeTrainingRow(row, byId.get(row.snapshotId)!, clocks.get(outcomeKey(row))!));
    const plan = planCandidate(trainingRows, evaluatedAt, {
      engineVersion: ENGINE_VERSION, consumedThrough: prior?.consumedThrough,
      minimumSamples: PROSPECTIVE_MINIMUM, minimumTestSamples: MINIMUM_TEST_LABELS, nonOverlappingTest: true,
    });
    const stats = performance(rows, 2, ENGINE_VERSION);
    const holdout = savedHoldout ? await savedHoldout(instrument, horizon, trainingRows, ENGINE_VERSION, plan.datasetHash, eligible) : null;
    cohorts.push({ instrument, horizon, resolved: rows.length, calls: stats.calls, abstentions: stats.abstentions,
      minimumSamples: plan.minimum, eligibility: plan.status, holdout });
  }
  const daily = selected.filter(row => row.horizon === "daily" && row.engineVersion === ENGINE_VERSION);
  const readings = daily.map(row => asIssuedConsensus(byId.get(row.snapshotId)!, row.instrument, "daily").families);
  const families = FAMILIES.map(({ id }) => ({
    family: id,
    pairedVotes: readings.filter(families => families.some(family => family.id === id && family.score !== null)).length,
    pairedObservations: readings.filter(families => families.some(family => family.id === id && family.available > 0)).length,
  }));
  const missingSessions = completed.filter(day => !usable.has(day));
  const report = { schemaVersion: 1, source: MARKETPARQUET_SOURCE, engineVersion: ENGINE_VERSION,
    edition: current.id, through: bars.at(-1)!.session, scoringPolicy: policy,
    minimumTestLabels: MINIMUM_TEST_LABELS,
    missingCompletedSessions: missingSessions.length, multiSessionReviewedThrough, cohorts, families };
  if (!licensed && old) await preserveMarketParquetSample(directory);
  await durableJSON(ledgerPath, { schemaVersion: 1, capturedAt, expectedSessions: licensed ? completed : undefined, bars: captured,
    distributions: incoming.distributions, ...(licensed ? { licensedCapture: incoming.licensedCapture } : {}) } satisfies Ledger);
  const evaluation = { ...report, evaluatedAt, missingSessions, unreviewedEarlyCloses, outcomes, availability, trainingPerformed,
    // Inputs that reproduce this run from the private ledger.
    inputs: {
      mode: licensed ? "licensed" : "sample",
      calendar: exchangeCalendarVersion(captured[0].session, captured.at(-1)!.session), editions: snapshots.length,
      sameRunSessions: [...fetchedDays].sort(),
      unavailable: incoming.sessions.filter(file => !("bars" in file)),
      files: bars.map(({ session, sha256 }) => ({ session, sha256 })),
      issuers: incoming.distributions.map(({ symbol, sha256 }) => ({ symbol, sha256 })),
      reviewedEarlyCloses,
    } };
  await durableJSON(evaluationFile, evaluation);
  // Later runs replace the latest report. Each run also keeps its own record.
  await durableJSON(resolve(directory, "runs", `${licensed ? "licensed" : "sample"}-${now.replace(/[:.]/g, "-")}.json`),
    evaluation, true);
  if (publish) {
    validateMarketParquetAggregate(report, snapshots.map(snapshot => snapshot.id));
    const destination = resolve(root, "public/consensus", MARKETPARQUET_AGGREGATE_FILE);
    let prior = "";
    try { prior = await readFile(destination, "utf8"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    if (prior !== JSON.stringify(report, null, 2) + "\n")
      await durableJSON(destination, report);
  }

  console.log(JSON.stringify({ mode: licensed ? "licensed" : "sample", edition: report.edition,
    through: report.through, sessions: bars.length, resolved: outcomes.length, selected: selected.length,
    missingSessions, trainingPerformed, issuerDistributions: incoming.distributions.map(({ symbol, cash }) =>
      ({ symbol, verified: cash.filter(event => event.session <= through).length })), cohorts, families }, null, 2));
  if (arguments_[0] && !publish) {
    if (multiSessionReviewedThrough !== through) {
      console.log("Licensed capture saved. Reconcile the latest completed session before staging the public aggregate.");
    } else {
      console.error("Public aggregate preserved. MarketParquet did not refresh the required completed sessions.");
      process.exitCode = 2;
    }
  }
} catch (error) {
  failure = { error };
  // Keep the child environment and stdout, which contains price rows, out of logs.
  if (error instanceof Error && "cmd" in error && "stderr" in error)
    throw new Error(String(error.stderr).trim() || "MarketParquet collector failed");
  throw error;
} finally {
  await finishPublicationLock(release, failure);
}
