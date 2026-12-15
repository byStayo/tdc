import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { digest } from "./history.ts";
import { readReservations, reservationAnchors, type EvaluationReservation } from "./learning-audit.ts";
import { auctionDispersionStudy } from "./auction-dispersion-study.ts";
import { analystStudy } from "./analyst-study.ts";
import { optionPressureStudy } from "./option-pressure-study.ts";
import { inflationOddsStudy } from "./inflation-odds-study.ts";
import { twseSectorStudy } from "./twse-sector-study.ts";
import { dealerStudy } from "./dealer-study.ts";
import { morningHourStudy } from "./morning-hour-study.ts";
import { revisionStudy } from "./target-revision-study.ts";
import { premarketStudy } from "./premarket-study.ts";
import { etfFlowStudy } from "./etf-flow-study.ts";
import { jointRetailStudy } from "./retail-joint.ts";
import { secondaryFamilyStudies } from "./secondary-family-studies.ts";
import { earningsStudy } from "./earnings-study.ts";
import { PROSPECTIVE_FAMILY_RULES, recordProspectiveFamilyFeatures, type FeatureLane } from "./prospective-family-features.ts";
import type { NewCoreSettlement } from "./secondary-study.ts";
import { studyIntake, type IntakeStudy, type StudyIntakeObserver } from "./study-intake-receipt.ts";
import type { HistoryEntry, Outcome } from "./types.ts";

const directStudies = [
  { name: "analysts", study: analystStudy },
  { name: "institutions", study: dealerStudy },
  { name: "international", study: twseSectorStudy },
  { name: "events", study: auctionDispersionStudy },
  { name: "inflation-odds", study: inflationOddsStudy },
  { name: "option-pressure", study: optionPressureStudy },
] as const;

// These are complementary diagnostics for a scope that already has a
// registered study. Never add them to readiness or the voting denominator.
export const revisionDiagnostic = { name: "target-revisions", study: revisionStudy } as const;
export const morningDiagnostic = { name: "morning-hour", study: morningHourStudy } as const;

export const publisherSecondaryStudies = [
  { name: "retail", study: jointRetailStudy },
  { name: "premarket", study: premarketStudy },
  { name: "fund-flows", study: etfFlowStudy },
  ...directStudies,
  ...secondaryFamilyStudies,
  { name: "earnings", study: earningsStudy },
] as const;

/** The live verifier calls this once, after the public archive and every view
 * matched on the target morning. Existing native readers still verify all clocks. */
export async function enrollWitnessedStudies(root: string, session: string, edition: string) {
  const intake = studyIntake({ phase: "preopen", session, edition });
  type Entry = (typeof publisherSecondaryStudies)[number];
  type Capture = Awaited<ReturnType<typeof recordProspectiveFamilyFeatures>> | { status: "failed" };
  async function capture(lane: FeatureLane): Promise<Capture> {
    try {
      const features = await recordProspectiveFamilyFeatures(root, session, edition, lane);
      for (const missing of features.missing) {
        const study = lane === "core" ? PROSPECTIVE_FAMILY_RULES.find(rule =>
          rule.id === missing.id && rule.instrument === missing.instrument)?.family ?? "core" : lane;
        intake.observe(study)(missing.reason === "native-proof-mismatch" ? "proof_mismatch" :
          missing.reason === "native-proof-missing" ? "proof_missing" : "no_source");
      }
      return features;
    } catch {
      intake.observe(lane)("capture_failed");
      return { status: "failed" } as const;
    }
  }
  async function enroll(name: IntakeStudy, study: Entry["study"], alreadyMissing = false) {
    const report = intake.observe(name);
    try {
      // The earnings recorder and its study can report the same missing release.
      return await study.enroll(root, session, edition, reason => {
        if (!alreadyMissing || reason !== "no_source") report(reason);
      });
    }
    catch {
      report("enrollment_failed");
      return { status: "failed", enrolled: 0 };
    }
  }
  const familyFeatures = await capture("core");
  const retailFeatures = await capture("retail");
  const earningsFeatures = await capture("earnings");
  const secondaryFamilies: Record<string, {status: string; enrolled: number}> = {};
  secondaryFamilies.earnings = "available" in earningsFeatures
    ? await enroll("earnings", earningsStudy, !earningsFeatures.available) : { status: "failed", enrolled: 0 };
  const priorPremarket = await enroll("premarket", premarketStudy);
  const sameMorning = await enroll(morningDiagnostic.name, morningDiagnostic.study);
  const targetRevisions = await enroll(revisionDiagnostic.name, revisionDiagnostic.study);
  const fundFlows = await enroll("fund-flows", etfFlowStudy);
  for (const {name, study} of directStudies) secondaryFamilies[name] = await enroll(name, study);
  if ("available" in familyFeatures) {
    const missing = new Set(familyFeatures.missing.map(m => m.id + "/" + m.instrument));
    for (const {name, study} of secondaryFamilyStudies) {
      const eligible = PROSPECTIVE_FAMILY_RULES.some(rule => rule.family === name && !missing.has(rule.id + "/" + rule.instrument));
      secondaryFamilies[name] = eligible ? await enroll(name, study) : { status: "no_witnessed_source_input", enrolled: 0 };
    }
  }
  const jointRetail = "available" in retailFeatures && retailFeatures.available ? await enroll("retail", jointRetailStudy) : undefined;
  const {dailyRuleTrials,withDailyRuleBatch}=await import("./daily-rule-trials.ts");
  const trials=await withDailyRuleBatch(async()=>{
    let enrolled=0,failed=0;
    for(const {rule,study} of dailyRuleTrials) {
      const next=await enroll(rule,study);
      enrolled+=next.enrolled;
      if(next.status==="failed")failed++;
    }
    return {studies:dailyRuleTrials.length,enrolled,failed};
  });
  const counts = (a: Capture) => "available" in a ? {available: a.available, missing: a.missing.length} : a;
  return { familyFeatures: counts(familyFeatures), retailFeatures: counts(retailFeatures), earningsFeatures: counts(earningsFeatures),
    jointRetail, priorPremarket, sameMorning, targetRevisions, fundFlows, secondaryFamilies, trials,
    studyIntake: await intake.save(root) };
}

export type NativeStudyIntake = {
  firstNewOutcome: number;
  historySha256: string;
  reservationHeadsSha256: string;
};

export function nativeStudyIntake(firstNewOutcome: number, history: HistoryEntry[], reservations: EvaluationReservation[]): NativeStudyIntake {
  return { firstNewOutcome, historySha256: digest(history), reservationHeadsSha256: digest(reservationAnchors(reservations)) };
}

// Stage and recover the same set of trials. The diagnostics have the
// same transaction lifecycle but never enter publisherSecondaryStudies.
type Study = (typeof publisherSecondaryStudies)[number]["study"];
async function forEachSettlementStudy(visit:(name:IntakeStudy,study:Study)=>Promise<void>) {
  for (const {name,study} of [...publisherSecondaryStudies,morningDiagnostic,revisionDiagnostic])
    await visit(name,study);
  const {dailyRuleTrials,withDailyRuleBatch}=await import("./daily-rule-trials.ts");
  await withDailyRuleBatch(async()=>{
    for(const {rule,study} of dailyRuleTrials)await visit(rule,study);
  });
}

/** Under the evaluator lock, resume only work journaled by the first settlement. */
export async function advancePendingStudies(root:string) {
  await forEachSettlementStudy(async (name,study)=>{
    try {
      const pending=await lstat(join(root,study.advanceMarker)).catch((e:NodeJS.ErrnoException)=>{
        if(e.code==="ENOENT") return null;
        throw e;
      });
      if(!pending) return;
      if(!pending.isFile()) throw Error("Invalid study marker");
      const status=await study.status(root,true);
      console.error("Private secondary study",name,JSON.stringify({status:status.status,
        cohorts:status.cohorts.length, needsReview:status.cohorts.filter(c=>c.stage==="private_evidence_needs_review").length}));
    } catch { console.error("Private secondary advance failed for",name); }
  });
}

/** Called only by a pending native transaction before its first core release write. */
export async function stageNativeStudyIntake(root: string, transaction: string, plan: NativeStudyIntake, suffix: Outcome[],
  observe?: (name: IntakeStudy) => StudyIntakeObserver) {
  const history: HistoryEntry[] = JSON.parse(await readFile(join(root, "public/consensus/index.json"), "utf8"));
  if (digest(history) !== plan.historySha256) throw Error("The original archive index for private studies has changed");
  const reservations = await readReservations(root);
  if (digest(reservationAnchors(reservations)) !== plan.reservationHeadsSha256)
    throw Error("The original reservation heads for private studies have changed");
  const fresh: NewCoreSettlement[] = suffix.map(row => ({
    snapshotId: row.snapshotId, instrument: row.instrument, horizon: row.horizon, source: row.source,
    issuedAt: row.issuedAt, entryAt: row.entryAt, exitAt: row.exitAt, adjustment: row.adjustment, calendarVersion: row.calendarVersion,
    direction: () => row.returnPct > 0 ? 1 : 0,
  }));
  await forEachSettlementStudy(async (name,study)=>{
    const report = observe?.(name);
    try { await study.stage(root, transaction, fresh, history, reservations, report); }
    catch {
      if (report) report("stage_failed");
      else console.error("Private secondary settlement failed for", name);
    }
  });
}
