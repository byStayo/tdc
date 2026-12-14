import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { verifyPreopenWithMorningConfirmation } from "./preopen-receipt.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { readStudyArchive } from "./study-input-preview.ts";
import { reviewedRevisions, revisionWindow } from "./target-revision-input.ts";
import { TARGET_REVISION_POLICY as policy } from "./target-revision-policy.ts";
import { revisionStudy } from "./target-revision-study.ts";
import { newYorkDate } from "./time.ts";

const messages = {
  closed: "No full session today", publication: "Awaiting a morning issue", outside: "Outside the morning window",
  missing: "Inputs unavailable", previous: "Before registration", verify: "Verify before the open",
  missed: "No eligible entry", witnessed: "Recorded before the bell", waiting: "Price check pending",
  admitted: "Accepted for study", settling: "Settlement in progress", review: "Review the original files"
} as const;
type State = keyof typeof messages;

export async function targetRevisionBoard(root: string, edition: string, asOf: string) {
  const result = await revisionStudy.status(root);
  if (result.status === "not_registered") return null;
  if (!result.registeredAt || result.registeredAt > asOf || result.automaticPromotion !== false ||
    result.cohorts.length !== 4) throw Error("Invalid target study registration");
  const registered = result.registeredAt;
  const snapshot = await readStudyArchive(root, edition, asOf);
  const session = newYorkDate(asOf), clock = exchangeSession(session);
  const window = revisionWindow(snapshot, session);
  const rejected = new Set<string>();
  const verified = window ? await reviewedRevisions(root, snapshot, session, registered, undefined,
    fund => rejected.add(fund)) : [];
  const observed = window && await readResearchReceipt<{observedAt:string}>(join(root,
    ".consensus/private-preopen", session, edition + ".json"));
  if (observed) {
    const archive = await readFile(join(root, "public/consensus", edition + ".json"));
    const confirmed = await verifyPreopenWithMorningConfirmation(root, session, edition, archive, asOf);
    if (newYorkDate(confirmed.observedAt) !== session || confirmed.observedAt < snapshot.issuedAt)
      throw Error("Analyst study needs the original morning witness");
  }
  const rows = await Promise.all(policy.instruments.map(async fund => {
    const cohort = result.cohorts.find(row => row.instrument === fund);
    const entry = verified.find(row => row.point.instrument === fund);
    async function stateForIssue(): Promise<State> {
      if (rejected.has(fund) || !cohort || !("train" in cohort) || cohort.unsealedPreopen || cohort.firstCoreSettlementNotCaptured)
        return "review";
      if (!clock || Date.parse(clock.closeAt) - Date.parse(clock.openAt) !== 390 * 60_000) return "closed";
      if (!window) return asOf >= clock.openAt ? "outside" : "publication";
      if (!entry) return "missing";
      if (!entry.fresh) return "previous";
      const unseen = asOf < clock.openAt ? "verify" : "missed";
      if (!observed) return unseen;
      const state = await revisionStudy.intakeFor(root, fund, session, edition, entry.point.sourceSeal, asOf);
      if (state === "not_registered") return "review";
      if (state === "not_enrolled") return unseen;
      return state === "witnessed" && asOf >= clock.closeAt ? "waiting" : state;
    }
    const state = await stateForIssue().catch(() => "review" as const);
    const counts = cohort && "train" in cohort && state !== "review" ? {
      train: cohort.train, validation: cohort.validation, test: cohort.test, waiting: cohort.awaitingFirstCoreSettlement
    } : null;
    const input = entry && state !== "review" ? {
      distance: entry.point.control, breadth: entry.point.candidate, companies: entry.companies
    } : null;
    return { fund, counts, state, input };
  }));
  return {
    edition, asOf, session, registered, prior: window?.session ?? null, rows,
    enrolled: rows.filter(row => ["witnessed", "waiting", "admitted", "settling"].includes(row.state)).length,
    review: rows.filter(row => row.state === "review").length
  };
}
export type RevisionReport = Awaited<ReturnType<typeof targetRevisionBoard>> | "review";
const signed = (value: number) => (value > 0 ? "+" : value < 0 ? "−" : "") + Math.abs(value);
const date = (time: string) => new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York",
}).format(new Date(time.length === 10 ? time + "T12:00:00Z" : time));

export function renderRevisions(r: RevisionReport) {
  if (!r) return "";
  if (r === "review") return '<section id="target-revisions"><h2>Analyst targets</h2><p>Check the registration, filings and analyst records.</p></section>';
  const rows = r.rows.map(({fund, state, input, counts}) => {
    const facts = input ? `<small>${input.distance ? signed(input.distance) + " rating points" : "Ratings overlap"} · ${signed(input.breadth)} pp target balance · ${input.companies} of 5 companies</small>` : "";
    return `<tr><th scope="row">${fund}</th><td>${messages[state]}${facts}</td>
      <td>${counts ? counts.train + " / 300" : "—"}</td><td>${counts ? counts.validation + " / 100" : "—"}</td>
      <td>${counts ? counts.test + " / 100" : "—"}</td></tr>`;
  }).join("");
  return `<section id="target-revisions" aria-labelledby="revision-title">
    <h2 id="revision-title">Do changes in price targets add information?</h2>
    <p><strong>${r.enrolled} of 4 funds recorded</strong> for ${date(r.session)} in this issue.
    ${r.prior ? "The rating ranges are from that morning. Target changes cover five sessions through " + date(r.prior) + "." : "Each comparison needs morning ratings and the previous session’s targets."}</p>
    <table class="hour-table"><caption>Analyst readings and cumulative qualifying sessions</caption>
      <thead><tr><th scope="col">Fund</th><th scope="col">This issue</th><th scope="col">Training</th><th scope="col">Validation</th><th scope="col">Test</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p>When a fund’s range overlaps its peers, its rating score is zero. Target balance is the share with increases minus the share with cuts, in percentage points (pp). Only companies with stable analyst counts qualify.</p>
    <p>SPY and QQQ share a technology sample. IWM and DIA use separate groups from SEC filings. This private comparison leaves the analyst vote unchanged. It requires observations made after registration on ${date(r.registered)}.</p>
  </section>`;
}
