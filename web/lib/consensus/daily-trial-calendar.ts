import { availableExchangeSessions, REVIEWED_EXCHANGE_THROUGH } from "./exchange-calendar.ts";
import { creationWindow, dailyRuleWindow, isWeeklyOpening } from "./daily-rule-window.ts";
import { savingsWindow } from "./treasury-savings-point.ts";
import { foreignDurationWindow } from "./foreign-duration-point.ts";
import type { DailyRule } from "./daily-rule-protocol.ts";
import { newYorkDate } from "./time.ts";

// Owner planning only. Never use hypothetical dates to create an entry,
// label, outcome or trial phase. Source availability can only reduce capacity.
type Window = {
  session: string;
  prior: string;
  openAt: string;
  creation: string | null;
  savings: string | null;
  duration: boolean;
};
export function trialCalendar(asOf: string): Window[] {
  if (!Number.isFinite(Date.parse(asOf)) || new Date(asOf).toISOString() !== asOf)
    throw Error("Invalid trial calendar cutoff");
  const from = newYorkDate(asOf);
  const windows: Window[] = [];
  if (from > REVIEWED_EXCHANGE_THROUGH) return windows;
  for (const session of availableExchangeSessions(from, REVIEWED_EXCHANGE_THROUGH)) {
    const window = dailyRuleWindow(session);
    if (!window || window.target.openAt <= asOf) continue;
    const prior = window.prior.session, openAt = window.target.openAt;
    const beforeOpen = new Date(Date.parse(openAt) - 1).toISOString();
    const savings = savingsWindow(beforeOpen);
    windows.push({
      session, prior, openAt,
      creation: creationWindow(prior)?.observation.session ?? null,
      savings: savings?.target.session === session ? savings.dates[5] : null,
      duration: foreignDurationWindow(beforeOpen)?.openAt === openAt,
    });
  }
  return windows;
}

// Mirror only the determinable date conditions in dailyReleaseAfter. In
// particular, allow a weekly CFTC release as late as the opening cutoff.
// An actual delivery, including its publication clock, is still required.
function dateLimit(rule: DailyRule, w: Window): string | null {
  const midnight = "T00:00:00.000Z";
  switch (rule) {
    case "fund-savings": case "market-savings": case "bond-savings":
      return w.savings && w.savings + midnight;
    case "fund-creation": case "market-creation":
      return w.creation && w.creation + midnight;
    case "bond-duration": return w.duration ? w.prior + midnight : null;
    case "fund-managers": case "market-managers": case "bond-managers":
      return isWeeklyOpening(w.prior, w.session) ? w.openAt : w.session + midnight;
    case "market-taiwan": case "fund-taiwan": return w.session + "T01:00:00.000Z";
    case "fund-ratings": return w.session + midnight;
    case "fund-session": case "market-session": case "fund-premarket": case "market-premarket":
    case "bond-growth-revisions": case "bond-repo-use": case "bond-currency":
    case "fund-turnover": case "market-turnover": case "fund-tone": case "market-tone":
    case "market-targets": case "fund-fed": case "market-fed": case "iwm-statements":
    case "fund-statements": case "market-statements": case "bond-statements":
      return w.prior + midnight;
  }
}

export function possibleDates(windows: Window[], rule: DailyRule, registeredAt: string) {
  if (!Number.isFinite(Date.parse(registeredAt)) || new Date(registeredAt).toISOString() !== registeredAt)
    throw Error("Invalid trial registration date");
  return windows.flatMap(w => {
    const limit = dateLimit(rule, w);
    return limit && limit > registeredAt ? [w.session] : [];
  });
}
