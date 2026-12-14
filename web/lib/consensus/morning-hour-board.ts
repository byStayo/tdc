import { join } from "node:path";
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
  return {
    edition, asOf, session, registered, rows, review: rows.filter(r => r.state === "review").length,
    enrolled: rows.filter(r => ["witnessed", "waiting", "admitted", "settling"].includes(r.state)).length
  };
}

export type MorningReport = Awaited<ReturnType<typeof morningHourBoard>> | "review";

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
    Results remain private and add no vote. The study uses the same charts as the published reading.</p></details></section>`;
}
