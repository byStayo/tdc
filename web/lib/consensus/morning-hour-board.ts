import { join } from "node:path";
import { reviewEarlyDelivery, type EarlyDeliveryReview } from "./early-delivery-review.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { hourWindow, morningHourPoints } from "./morning-hour-input.ts";
import { morningHourStudy } from "./morning-hour-study.ts";
import { MORNING_HOUR_POLICY as policy } from "./morning-hour-policy.ts";
import { morningWindow, TAPE_PREFIX } from "./morning-tape.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { readStudyArchive } from "./study-input-preview.ts";
import { newYorkDate } from "./time.ts";

const messages = {
  not_started: "Window starts at 6 a.m.",
  underway: "Measuring 6 to 7 a.m.",
  delay: "Charts due after 7:20 a.m.",
  publication: "Waiting for a morning issue",
  absent: "No verified tape",
  quiet: "One or more quarters missing",
  late: "Registered after the window began",
  verify: "Verify before the open",
  missed: "No qualifying entry before the open",
  witnessed: "Recorded before the bell",
  waiting: "Waiting for approved prices",
  admitted: "Accepted for study",
  settling: "Checking the settlement",
  closed: "No full session today",
  review: "Check original evidence"
} as const;
type State = keyof typeof messages;

export async function morningHourBoard(root: string, edition: string, asOf: string) {
  const result = await morningHourStudy.status(root);
  if (result.status === "not_registered") return null;
  if (!result.registeredAt || result.registeredAt > asOf || result.automaticPromotion !== false ||
    result.cohorts.length !== 5) throw Error("Unverified morning study");
  const registered = result.registeredAt;
  const snapshot = await readStudyArchive(root, edition, asOf);
  const window = morningWindow(asOf), session = newYorkDate(asOf), clock = exchangeSession(session);
  const present = snapshot.signals.filter(s => s.id.startsWith(TAPE_PREFIX));
  const sameDay = newYorkDate(snapshot.cutoff) === session;
  const base = (): State | null => {
    if (!window || !clock || Date.parse(clock.closeAt) - Date.parse(clock.openAt) !== 390 * 60000) return "closed";
    if (Date.parse(registered) >= window.end - 3600000) return "late";
    if (Date.parse(asOf) < window.end - 3600000) return "not_started";
    if (Date.parse(asOf) < window.end) return "underway";
    if (asOf < window.earliest) return "delay";
    if (!sameDay || snapshot.cutoff < window.earliest || snapshot.issuedAt >= clock.openAt)
      return asOf >= clock.openAt ? "missed" : "publication";
    return hourWindow(snapshot, session, registered) ? null : "review";
  };
  const common = base();
  const rows = await Promise.all(policy.instruments.map(async fund => {
    const c = result.cohorts.find(c => c.instrument === fund);
    async function check(): Promise<State> {
      if (!c || !("train" in c) ||
        c.unsealedPreopen || c.firstCoreSettlementNotCaptured) return "review";
      if (common) return common;
      if (!present.some(s => s.id === TAPE_PREFIX + fund)) return "absent";
      const unseen = clock && asOf >= clock.openAt ? "missed" : "verify";
      if (!await readResearchReceipt(join(root, ".consensus/private-preopen", session, edition + ".json"))) return unseen;
      const [point] = await morningHourPoints(root, session, edition, fund, registered);
      if (!point) return "quiet";
      if (point.recordedAt > asOf) throw Error("Future witness");
      const intake = await morningHourStudy.intakeFor(root, fund, session, edition, point.sourceSeal, asOf);
      if (intake === "not_enrolled") return unseen;
      if (intake === "not_registered") return "review";
      return intake === "witnessed" && clock && asOf >= clock.closeAt ? "waiting" : intake;
    }
    const state = await check().catch(() => "review" as const);
    const counts = c && "train" in c && state !== "review" ? {
      train: c.train, validation: c.validation, test: c.test, awaiting: c.awaitingFirstCoreSettlement
    } : null;
    return { fund, state, counts };
  }));
  const delivery = await reviewEarlyDelivery(root, asOf).catch(() => "review" as const);
  return {
    edition, asOf, session, registered, rows, delivery, review: rows.filter(r => r.state === "review").length,
    enrolled: rows.filter(r => ["witnessed", "waiting", "admitted", "settling"].includes(r.state)).length
  };
}

export type MorningReport = Awaited<ReturnType<typeof morningHourBoard>> | "review";

export function renderEarlyDelivery(r: EarlyDeliveryReview | "review") {
  if (r === "review") return '<p>Early trading · Check the previous session and delivery windows.</p>';
  const sparse = r.rows.filter(row => row.coverage && row.coverage.quarters < 8).map(row => row.fund);
  const last = r.rows.filter(row => row.coverage && row.coverage.lastHour < 4).map(row => row.fund);
  const label = ({ capture, later, coverage }: EarlyDeliveryReview["rows"][number]) => {
    if (capture === "review" || later === "review") return "Check source records";
    if (capture === "different") return "Morning charts differ";
    if (later === "different") return "Later chart differs";
    if (capture === "matched") return later === "matched" ? "Both checks match" : "Morning pair matches";
    if (later === "matched") return "Later chart only";
    return coverage ? "Awaiting charts" : "Awaiting minute map";
  };
  return `<details id="early-delivery"><summary>${r.session} · Early trading delivery check${r.review ? " · Review " + r.review : ""}</summary>
    <p>Market History minute map · ${r.verified} of 5 morning pairs verified · ${r.laterOnly} matched on the later chart alone.</p>
    <table class="hour-table early-delivery-table">
      <caption>Intervals with reported trades from 4 to 7 a.m. New York time</caption>
      <thead><tr><th scope="col">Fund</th><th scope="col">Chart check</th>
        <th scope="col">Minutes</th><th scope="col">Quarters</th><th scope="col">6–7 a.m.</th></tr></thead>
      <tbody>${r.rows.map(row => {
        const c = row.coverage;
        return `<tr><th scope="row">${row.fund}</th><td>${label(row)}</td>
          <td>${c ? c.activeMinutes + " / 180" : "—"}</td><td>${c ? c.quarters + " / 12" : "—"}</td>
          <td>${c ? c.lastHour + " / 4" : "—"}</td></tr>`;
      }).join("")}</tbody>
    </table>
    ${sparse.length ? `<p>Fewer than eight quarter-hours with a reported bar · <strong>${sparse.join(", ")}</strong></p>` : ""}
    ${last.length ? `<p>Fewer than four reported quarters in the final hour · <strong>${last.join(", ")}</strong></p>` : ""}
    <p>Each morning pair contains five-minute and fifteen-minute SentiSense charts. We check the exact intervals against the minute map.
    A later chart covers fifteen-minute intervals and cannot replace a morning reading.
    An empty interval means the feed showed no bar. Trades elsewhere may still have occurred.</p>
  </details>`;
}

export function renderMorningHour(r: MorningReport) {
  if (!r) return "";
  if (r === "review") return '<section id="morning-hour"><h2>Early trading</h2><p>Check the study registration and the original morning charts.</p></section>';
  const registration = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit", second: "2-digit"
  }).format(new Date(r.registered));
  const rows = r.rows.map(({ fund, state, counts }) => `<tr>
    <th scope="row">${fund}</th><td>${messages[state]}</td>
    <td>${counts ? counts.train + " / 300" : "—"}</td>
    <td>${counts ? counts.validation + " / 100" : "—"}</td>
    <td>${counts ? counts.test + " / 100" : "—"}</td>
  </tr>`).join("");
  const waiting = r.rows.reduce((n, f) => n + (f.counts?.awaiting ?? 0), 0);
  return `<section id="morning-hour" aria-labelledby="morning-hour-title">
    <h2 id="morning-hour-title">Does trading from 6 to 7 a.m. improve the forecast?</h2>
    <p><strong>${r.enrolled} of 5 funds recorded</strong> for ${r.session} in the displayed edition.
    Each fund needs trades in all four quarter-hours, matching charts and a public record before the bell.</p>
    <table class="hour-table"><caption>Today's check and cumulative qualifying sessions per fund</caption>
      <thead><tr><th scope="col">Fund</th><th scope="col">This edition</th>
      <th scope="col">Training</th><th scope="col">Validation</th><th scope="col">Test</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p>${r.review ? "Some source records need review. " : ""}Entries awaiting their first approved result · ${waiting}.
    The comparison starts with the gap from the previous close to the first early trade. It tests whether adding the move from 6 to 7 a.m. improves the prediction for the regular session.</p>
    <details><summary>What counts</summary><p>Registered ${registration} ET. All times are New York time.
    Yesterday’s premarket test runs separately. The training, validation and test groups stay in chronological order.
    Results remain private and add no vote. The study uses the same charts as the published reading.</p></details>
    ${renderEarlyDelivery(r.delivery)}
  </section>`;
}
