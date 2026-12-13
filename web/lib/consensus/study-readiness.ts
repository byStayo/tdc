import { dirname, join } from "node:path";
import { ANALYST_STUDY_POLICY } from "./analyst-study-policy.ts";
import { AUCTION_DISPERSION_POLICY } from "./auction-dispersion-policy.ts";
import { DEALER_STUDY_POLICY } from "./dealer-study-policy.ts";
import { EARNINGS_STUDY_POLICY } from "./earnings-study.ts";
import { ETF_FLOW_STUDY_POLICY } from "./etf-flow-study-policy.ts";
import { digest } from "./history.ts";
import { resamplesForAlpha } from "./learning-audit.ts";
import { OPTION_PRESSURE_POLICY } from "./option-pressure-policy.ts";
import { PREMARKET_STUDY_POLICY } from "./premarket-study-policy.ts";
import { PROSPECTIVE_FAMILY_RULES } from "./prospective-family-features.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { JOINT_RETAIL_POLICY } from "./retail-joint-model.ts";
import { publisherSecondaryStudies } from "./secondary-studies.ts";
import type { Family } from "./types.ts";
import type { Fitted, StudyFund, StudyPolicy, scoreSecondary } from "./secondary-study-model.ts";
import { INFLATION_ODDS_POLICY } from "./inflation-odds-study-policy.ts";
import { TWSE_SECTOR_STUDY_POLICY } from "./twse-sector-study-policy.ts";

type NativeEntry = (typeof publisherSecondaryStudies)[number];
type Entry = {name:NativeEntry["name"]|"liquidity"|"fx";study:NativeEntry["study"]};
type Status = Awaited<ReturnType<Entry["study"]["status"]>>;
type Cohort = Status["cohorts"][number];
type Registration = NonNullable<Awaited<ReturnType<Entry["study"]["registration"]>>>;
type Summary = ReturnType<typeof scoreSecondary>;
type Phase = { parent: string; members: unknown[]; frozenAt: string };
type Counts = { train: number; validation: number; test: number };

// Keep every intended cohort visible even if a registration is missing or unreadable.
const scopes = {
  retail: JOINT_RETAIL_POLICY.instruments, premarket: PREMARKET_STUDY_POLICY.instruments,
  "fund-flows": ETF_FLOW_STUDY_POLICY.instruments, analysts: ANALYST_STUDY_POLICY.instruments,
  institutions: DEALER_STUDY_POLICY.instruments, international: TWSE_SECTOR_STUDY_POLICY.instruments,
  "option-pressure": OPTION_PRESSURE_POLICY.instruments,
  "inflation-odds": INFLATION_ODDS_POLICY.instruments,
  events: AUCTION_DISPERSION_POLICY.instruments, earnings: EARNINGS_STUDY_POLICY.instruments,
  technicals: PROSPECTIVE_FAMILY_RULES.filter(r => r.family === "technicals").map(r => r.instrument),
  options: PROSPECTIVE_FAMILY_RULES.filter(r => r.family === "options").map(r => r.instrument),
  news: PROSPECTIVE_FAMILY_RULES.filter(r => r.family === "news").map(r => r.instrument),
} satisfies Record<NativeEntry["name"], readonly StudyFund[]>;
const familyOf = (name: Entry["name"]) => name === "fund-flows" ? "capital" : name === "inflation-odds" ? "events" : name === "option-pressure" ? "options" : name;
/** Public scope is fixed by the registered policies. No private counts,
 * stage, paths, source details or test outcomes are read by this function. */
export function prospectiveStudyScope() {
  const rows=publisherSecondaryStudies.flatMap(({name})=>
    (scopes[name] as readonly StudyFund[]).map(instrument=>({
      family:familyOf(name) as Family,instrument,horizon:"daily" as const,
    })));
  if (new Set(rows.map(r=>[r.family,r.instrument,r.horizon].join("/"))).size!==rows.length)
    throw Error("Multiple studies address the same ETF, horizon and family. Review overlapping coverage.");
  return rows;
}

const inactive = (name: Entry["name"], instrument: StudyFund, stage = "private_evidence_needs_review") => ({
  family: familyOf(name), instrument, horizon: "daily" as const, stage, registeredAt: null as string | null,
  enrolled: null, confirmed: null, train: null, validation: null, test: null, remaining: null,
  blockers: [stage === "not_registered" ? "Register the policy before the first eligible opening bell."
    : "Verify the original private registration, witnesses, admissions and phase seals before review."],
  reviewCandidate: null,
});

async function sealed<T>(dir: string, filename: string) {
  const row = await readResearchReceipt<{ value: T; sha256: string }>(join(dir, filename + ".json"));
  if (!row || Object.keys(row).sort().join() !== "sha256,value" || row.sha256 !== digest(row.value))
    throw Error("Unverified phase");
  return row;
}

// The one-shot scorer already consumed the test window. Check its sealed aggregate
// against the registered rule without opening labels, refitting or rerunning tests.
function assess(s: Summary, policy: StudyPolicy, fit: Fitted): string[] {
  const validLoss = (x: number) => Number.isFinite(x) && x >= 0 && x <= 1;
  if (s.sampleCount !== policy.train + policy.validation + policy.test || s.testCount !== policy.test ||
      s.promoted !== false || !validLoss(s.testBrier) || !Number.isFinite(s.coefficient) ||
      s.coefficient !== fit.candidate.weights[1] || !Array.isArray(s.comparators) || s.comparators.length !== 3)
    throw Error("Invalid secondary summary");
  const failures: string[] = [];
  if (s.coefficient <= 0) failures.push("The signed candidate coefficient must be positive.");
  const resamples = resamplesForAlpha(policy.alpha);
  for (const [i, name] of (["control", "base", "coin"] as const).entries()) {
    const c = s.comparators[i];
    if (c.name !== name || c.resamples !== resamples || c.blockLength !== Math.ceil(Math.cbrt(policy.test)) ||
        !validLoss(c.brier) || (name === "coin" && c.brier !== 0.25) ||
        !Number.isFinite(c.meanImprovement) || Math.abs(c.brier - s.testBrier - c.meanImprovement) > 1e-12 ||
        !Array.isArray(c.interval95) || c.interval95.length !== 2 || !c.interval95.every(Number.isFinite) ||
        c.interval95[0] > c.interval95[1] || !validLoss(c.pValue) || c.pValue < 1 / (resamples + 1) ||
        Math.abs(c.pValue * (resamples + 1) - Math.round(c.pValue * (resamples + 1))) > 1e-8)
      throw Error("Invalid comparison");
    if (c.meanImprovement <= 0.01) failures.push(name + " Brier improvement must exceed 0.01.");
    if (c.interval95[0] <= 0) failures.push(name + " paired lower bound must exceed zero.");
    if (c.pValue > policy.alpha) failures.push(name + " exceeds the preregistered significance threshold.");
  }
  if (s.passes !== (failures.length === 0)) throw Error("Conflicting secondary gate");
  return failures;
}

async function review(root: string, entry: Entry, registration: Registration, instrument: StudyFund) {
  const dir = join(root, dirname(entry.study.registrationPath), instrument);
  const [training, validation, model, test, result, head] = await Promise.all([
    sealed<Phase>(dir, "training"), sealed<Phase>(dir, "validation"),
    sealed<Phase & {model: Fitted}>(dir, "model"), sealed<Phase>(dir, "test"),
    sealed<{parent: string; aggregate: Summary}>(dir, "result"), sealed<string>(dir, "result-head"),
  ]);
  const { policy, policySha } = registration;
  if (training.value.parent !== digest(registration) || training.value.members.length !== policy.train ||
      validation.value.parent !== training.sha256 || validation.value.members.length !== policy.validation ||
      model.value.parent !== training.sha256 || digest(model.value.members) !== digest(validation.value.members) ||
      test.value.parent !== model.sha256 || test.value.members.length !== policy.test ||
      result.value.parent !== test.sha256 || head.value !== result.sha256)
    throw Error("Secondary evidence chain changed");
  const failures = assess(result.value.aggregate, policy, model.value.model);
  if (failures.length) return { stage: "failed_gates", reviewCandidate: null,
    blockers: [...failures, "Keep this one-time result closed. A different rule needs a new preregistration and future evidence."] };
  const candidate = {
    version: "secondary-human-review-v1", automaticPromotion: false, family: familyOf(entry.name),
    instrument, horizon: "daily" as const, method: policy.method, policySha256: policySha,
    registrationSha256: digest(registration), trainingSha256: training.sha256, validationSha256: validation.sha256,
    modelSha256: model.sha256, testSha256: test.sha256, resultSha256: result.sha256,
  };
  return { stage: "ready_for_review", blockers: [], reviewCandidate: {...candidate, sha256: digest(candidate)} };
}

function progress(c: Cohort, required: Counts) {
  if (!("train" in c) || c.train === undefined || c.validation === undefined || c.test === undefined)
    throw Error("Incomplete cohort");
  const counts = { train: c.train, validation: c.validation, test: c.test };
  const remaining = { train: required.train - counts.train, validation: required.validation - counts.validation,
    test: required.test - counts.test };
  if (Object.values(remaining).some(n => !Number.isInteger(n) || n < 0) ||
      Object.values(counts).some(n => n < 0) || c.confirmed < counts.train + counts.validation + counts.test ||
      c.confirmed > c.enrolled || (remaining.train && counts.validation) || (remaining.validation && counts.test))
    throw Error("Inconsistent private cohort counts");
  const blockers: string[] = [];
  if (c.awaitingTransaction) blockers.push("Complete the pending core evaluation transaction before review.");
  if (c.stage !== "evaluated_privately") {
    if (c.awaitingFirstCoreSettlement) blockers.push("Verify the first native settlement for " + c.awaitingFirstCoreSettlement + " pending targets.");
    if (c.firstCoreSettlementNotCaptured) blockers.push("Audit missed first settlements. Enroll future targets only.");
    if (c.unsealedPreopen) blockers.push("Obtain the original public witness before the next eligible open.");
    if (c.supersededEnrollments) blockers.push("Use the final witnessed pre-open edition for each target.");
    const phase = (["train", "validation", "test"] as const).find(p => c.stage === "collecting_" + p);
    if (!phase) throw Error("Unknown secondary phase");
    blockers.push(remaining[phase] ? "Collect " + remaining[phase] + " more eligible " + (phase === "train" ? "training" : phase) + " observations for this ETF."
      : "Advance the sealed " + phase + " phase through the existing private evaluator.");
  }
  return { ...counts, remaining, enrolled: c.enrolled, confirmed: c.confirmed, blockers };
}

async function studyRows(root: string, entry: Entry, funds:readonly StudyFund[]) {
  const { name, study } = entry;
  try {
    const status = await study.status(root, false);
    if (status.status === "not_registered") return funds.map(f => inactive(name, f, "not_registered"));
    const r = await study.registration(root);
    if (!r || status.status !== "registered" || status.automaticPromotion !== false ||
        r.registeredAt !== status.registeredAt || r.policySha !== status.policySha || digest(r.policy) !== status.policySha ||
        r.policy.method !== status.method || digest(r.policy.instruments) !== digest(funds) ||
        status.cohorts.length !== funds.length || r.policy.train !== 300 || r.policy.validation !== 100 || r.policy.test !== 100)
      throw Error("Secondary policy or cohort mismatch");
    return await Promise.all(funds.map(async instrument => {
      const cohort = status.cohorts.find(c => c.instrument === instrument);
      if (!cohort || cohort.stage === "private_evidence_needs_review") return inactive(name, instrument);
      try {
        const counts = progress(cohort, r.policy);
        const row = { ...inactive(name, instrument), ...counts, stage: cohort.stage, registeredAt: r.registeredAt };
        if (cohort.stage !== "evaluated_privately") return row;
        if (counts.blockers.length || Object.values(counts.remaining).some(n => n !== 0))
          return { ...row, stage: "private_evidence_needs_review", blockers: [...counts.blockers, "Confirm every locked phase before review."] };
        return { ...row, ...await review(root, entry, r, instrument) };
      } catch { return inactive(name, instrument); }
    }));
  } catch { return funds.map(f => inactive(name, f)); }
}

/** Only the dedicated post-registration trials can reach the rule approval
 * process. Prior private studies stay permanently separate. */
export async function dailyTrialReadiness(root:string) {
  const {withDailyRuleBatch}=await import("./daily-rule-trials.ts");
  return withDailyRuleBatch(()=>verifiedDailyTrials(root));
}

async function verifiedDailyTrials(root:string) {
  const {dailyRuleTrials}=await import("./daily-rule-trials.ts");
  const {ruleFunds,ruleInstrument,dailyRuleHashes,dailyTrialPolicy}=await import("./daily-rule-protocol.ts");
  const rows=[];
  for(const entry of dailyRuleTrials) {
    const {rule}=entry;
    if(entry.study.registrationPath!==".consensus/private-daily-rule-trials/v1/"+rule+"/registration.json" ||
      digest(dailyTrialPolicy(rule))!==dailyRuleHashes[rule])throw Error("Changed daily rule qualification identity");
    for (const row of await studyRows(root,entry,ruleFunds(rule))) {
      const candidate=row.reviewCandidate;
      if(candidate && (candidate.method!==dailyTrialPolicy(rule).method || candidate.policySha256!==dailyRuleHashes[rule] ||
        candidate.instrument!==row.instrument || candidate.family!==row.family)) throw Error("Mismatched review identity");
      rows.push({...row,rule,scope:ruleInstrument(rule,row.instrument)});
    }
  }
  return rows;
}

/** Private read-only inventory. No stage advancement, holdout inspection or model activation. */
export async function studyReadiness(root: string) {
  const rows = (await Promise.all(publisherSecondaryStudies.map(entry => studyRows(root, entry, scopes[entry.name])))).flat();
  return { studies: publisherSecondaryStudies.length, cohorts: rows.length,
    readyForReview: rows.filter(row => row.reviewCandidate !== null).length, automaticPromotion: false as const, rows };
}
