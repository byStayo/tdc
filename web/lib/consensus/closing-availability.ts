/**
 * Zero bar requests. These are scheduling hints only. The full private
 * evaluator still needs the published pre-open edition and original files.
 */
import { CTA_ARCHIVE_LIMIT, CTA_FINAL_DELAY, CTA_REFERENCE_SYMBOLS, ctaReferenceUrl } from "./cta-reference.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { isFullKibotSession } from "./kibot.ts";
import { needsPrivateHours } from "./kibot-session-witnesses.ts";
import { marketHistoryPreview } from "./market-history-preview.ts";
import { catalogueThrough } from "./market-history-ranges.ts";
import { newYorkDate } from "./time.ts";

const nasdaq = ["QQQ", "TLT"] as const;
type Fetcher = Parameters<typeof marketHistoryPreview>[1];

function httpDate(header: string | null) {
  if (!header) return NaN;
  const t = Date.parse(header);
  return Number.isFinite(t) && new Date(t).toUTCString() === header ? t : NaN;
}

async function listingSummary(day: string, earliest: number, at: number, request: Fetcher) {
  if (at < earliest) return { status: "before_final_window" };
  try {
    const res = await request(ctaReferenceUrl(day), {
      method: "HEAD", redirect: "error", credentials: "omit", cache: "no-store",
      headers: { Accept: "text/csv,application/octet-stream" },
      signal: AbortSignal.timeout(15_000),
    });
    await res.body?.cancel();
    if (res.status === 404) return { status: "not_posted" };
    const size = res.headers.get("content-length") ?? "";
    const type = res.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    const modified = httpDate(res.headers.get("last-modified"));
    const served = httpDate(res.headers.get("date"));
    if (res.status !== 200 || !["text/csv", "application/octet-stream"].includes(type ?? "") ||
        !/^[1-9][0-9]*$/.test(size) || Number(size) > CTA_ARCHIVE_LIMIT || res.headers.has("content-range") ||
        !Number.isFinite(modified) || !Number.isFinite(served) || modified > served || modified > at ||
        served > at + 30_000) return { status: "check_failed" };
    return { status: modified >= earliest ? "posted" : "earlier_file", modifiedAt: new Date(modified).toISOString() };
  } catch { return { status: "check_failed" }; }
}

/** Never treat a consolidated, main-feed or official clock as a new label. */
export async function closingAvailability(day: string, request: Fetcher = fetch, now = new Date().toISOString(),
  verified: readonly string[] = []) {
  const session = exchangeSession(day);
  if (!session || !isFullKibotSession(session.openAt, session.closeAt) ||
      !nasdaq.every(f => needsPrivateHours(f, day)) || new Date(now).toISOString() !== now ||
      day > newYorkDate(now)) throw Error("A current or completed full session using the two Nasdaq checks is required");
  const close = Date.parse(session.closeAt), at = Date.parse(now);
  const earliest = close + CTA_FINAL_DELAY;
  const [summary, ...funds] = await Promise.all([
    CTA_REFERENCE_SYMBOLS.every(f => verified.includes(f))
      ? { status: "already_verified" } : listingSummary(day, earliest, at, request),
    ...nasdaq.map(async fund => {
      if (verified.includes(fund)) return { fund, status: "already_verified" };
      if (at <= close) return { fund, status: "session_open" };
      try {
        const { text } = await marketHistoryPreview("stocks/us/" + fund, request);
        const last = catalogueThrough(text, fund, now);
        if (last % 60_000 !== 0) return { fund, status: "check_failed" };
        return { fund, status: last >= close ? "through_close" : "earlier_session", last: new Date(last).toISOString() };
      } catch { return { fund, status: "check_failed" }; }
    }),
  ] as const);
  return {
    purpose: "private_collection_readiness", day, checkedAt: now, closeAt: session.closeAt,
    cta: { funds: CTA_REFERENCE_SYMBOLS, earliestFinal: new Date(earliest).toISOString(), ...summary },
    nasdaq: funds, readyToCollect: summary.status === "posted" && funds.every(f => f.status === "through_close"),
  };
}

export type ClosingAvailability=Awaited<ReturnType<typeof closingAvailability>>;

/** Today's two sources arrive independently. A delayed ticker must never
 * authorize reading another price feed in its place. */
export function readyClosingFunds(status:ClosingAvailability){
  const funds=new Set<(typeof CTA_REFERENCE_SYMBOLS)[number]|(typeof nasdaq)[number]>();
  if(status.cta.status==="posted")for(const f of CTA_REFERENCE_SYMBOLS)funds.add(f);
  for(const f of nasdaq){
    const matches=status.nasdaq.filter(row=>row.fund===f);
    if(matches.length===1&&matches[0].status==="through_close"&&matches[0].last&&matches[0].last>=status.closeAt)
      funds.add(f);
  }
  return funds;
}

export async function closingDelay(status:ClosingAvailability,request:Fetcher=fetch){
  if(!status.nasdaq.some(f=>f.status==="earlier_session" || f.status==="check_failed"))return null;
  const {inspectMinuteDelivery}=await import("./market-history-health.ts");
  return inspectMinuteDelivery(request);
}
