import { publicDate } from "../public-normalization.ts";
import { adjacent } from "./daily-rule-window.ts";
import { exchangeSession, hasReviewedCalendar } from "./exchange-calendar.ts";
import { newYorkDate, newYorkTimestamp } from "./time.ts";

/**
 * The study ledger is indexed by the issue's target opening. A valid receipt
 * for that opening cannot answer whether today's edition exists. Report a
 * separate publication gap without moving the study or creating a receipt.
 */
export function openingGap(issueTarget: string | null, checkedAt: string) {
  if (new Date(checkedAt).toISOString() !== checkedAt) throw Error("Invalid morning check time");
  const session = newYorkDate(checkedAt);
  const dueAt = newYorkTimestamp(session.replaceAll("-", "") + "T080000");
  if (!dueAt || !hasReviewedCalendar(session) || !issueTarget ||
      publicDate(issueTarget) !== issueTarget || !hasReviewedCalendar(issueTarget) || !exchangeSession(issueTarget)) {
    return { session, status: "calendar_review", action: "Check the exchange calendar before relying on the opening record." } as const;
  }
  const clock = exchangeSession(session);
  if (!clock || issueTarget >= session) return null;
  const at = { session, issueTarget, dueAt, openAt: clock.openAt };
  if (checkedAt >= clock.openAt) return {
    ...at, status: "missed",
    action: "The opening passed without a matching issue. Inspect the archived editions. Never backdate a receipt.",
  } as const;
  if (adjacent(session, -1)?.session !== issueTarget) return {
    ...at, status: "older_issue",
    action: "The latest issue predates the previous session. Check the publisher and recent openings before reviewing a new draft.",
  } as const;
  if (checkedAt < dueAt) return {
    ...at, status: "before_issue",
    action: "The 8 a.m. issue is pending. Review the morning draft and verify the published edition before the bell.",
  } as const;
  return {
    ...at, status: "issue_due",
    action: "The 8 a.m. issue is due. Check the reviewed release and verify the published edition before the bell.",
  } as const;
}
