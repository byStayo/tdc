import { exchangeSession, hasReviewedCalendar } from "./consensus/exchange-calendar.ts";
import { newYorkDate } from "./consensus/time.ts";

// The automatic visit exists for a specific opening. A missing calendar
// is not proof of a closure. Do not suppress independent evidence jobs.
export function reviewedMarketClosure(at:string) {
  const day=newYorkDate(at);
  return hasReviewedCalendar(day) && exchangeSession(day)===null;
}

export function editorialPreparationMode(args: string[]) {
  if (args.length > 1 || (args.length === 1 && args[0] !== "--public-only" && args[0] !== "--weekday"))
    throw new Error("Usage: npm run editorial:prepare -- [--public-only | --weekday]");
  return {
    following: args.length === 0,
    weekday: args[0] === "--weekday",
    freePriceAccount: args[0] !== "--public-only",
  };
}

// These two readers share one configured free account. Start them at the
// beginning of preparation, in order, independently of ZIP and SEC work.
export async function prepareAnalystSources<I,F>(
  mode: ReturnType<typeof editorialPreparationMode>,
  issuer: () => Promise<I>,
  funds: () => Promise<F>,
  pause: (ms:number)=>Promise<void> = ms=>new Promise(resolve=>setTimeout(resolve,ms)),
  at=new Date().toISOString(),
) {
  const skipped={status:"skipped_public_only"};
  if (!mode.freePriceAccount) return {issuerAnalysts:skipped,fundComparisons:skipped};
  // Only same-day targets and ratings qualify. Dated articles remain
  // available through the ordinary five-session lookback at the next open.
  if (mode.weekday && reviewedMarketClosure(at)) {
    const closed={status:"skipped_market_closed"};
    return {issuerAnalysts:closed,fundComparisons:closed};
  }
  const issuerAnalysts=await issuer().catch(()=>({status:"issuer_analysts_unavailable"}));
  // A failed delivery may also have used the last request slot.
  await pause(2600);
  const fundComparisons=await funds().catch(()=>({status:"etf_evidence_unavailable"}));
  return {issuerAnalysts,fundComparisons};
}

export function fundEvidenceWarning(check:{status:string; analysts?:number; news?:number; invalid?:number;
  gaps?:{fund:string;stories:number;sites:number;dates:number;latest:boolean}[]}) {
  if (check.status==="skipped_public_only" || check.status==="skipped_market_closed" || (check.analysts===4 && check.news===5)) return null;
  if (check.status==="calendar") return "No reviewed five-session news window. Check the exchange calendar.";
  if (check.status==="sparse_news" && check.gaps?.length) {
    const entries=check.gaps.map(g=>g.fund+" ("+[g.stories+"/6 stories",g.sites+"/3 publishers",g.dates+"/3 days",
      ...(g.latest?[]:["missing latest day"])].join(", ")+")");
    return "Verified deliveries. Insufficient news for "+entries.join(" and ")+".";
  }
  const gap = [
    ...(check.analysts===4 ? [] : ["four-fund ratings"]),
    ...(check.news===5 ? [] : ["five-fund news"]),
  ].join(" and ");
  const reason = check.invalid || check.status==="source_review"
    ? "Retained evidence failed verification. Check the source, peer timing and issue dates."
    : check.status==="access"
    ? "Scheduled access is unavailable. Check whether the free SentiSense key has been kept."
    : check.status==="interrupted"
    ? "The request window closed or a delivery was interrupted. Preserve the attempt record."
    : "Review the daily directory and each dated delivery.";
  return "Missing "+gap+". "+reason;
}
