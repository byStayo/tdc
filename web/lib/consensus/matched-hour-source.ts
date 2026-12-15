import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { readVerifiedPrivateRegularDaily } from "./free-regular-daily.ts";
import { chartAnchor, validateMatchedHours, type HourView, type MatchedHour } from "./matched-hour.ts";
import { morningWindow } from "./morning-tape.ts";
import { closingChart, decodeFiveDay, replayMorningTape, type ChartDocument } from "./morning-tape-source.ts";
import { priorHourWindow } from "./prior-hours.ts";
import { RANGE_FUNDS, type RangeFund } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";

const minute = 60_000;
function rounded(n: bigint, d: bigint) {
  const value = Number(((n < 0n ? -n : n) * 2n + d) / (2n * d));
  if (!Number.isSafeInteger(value)) throw Error("Unusable ratio");
  return n < 0n && value ? -value : value;
}

// Calculate a return inside each hour. No price crosses a session or ex-date.
function movement(open: number, close: number) {
  const values = [String(open),String(close)];
  if (values.some(s => !/^\d{1,6}(\.\d{1,12})?$/.test(s))) throw Error("Unexpected chart precision");
  const [a,b] = values.map(s => {
    const [whole, fraction = ""] = s.split(".");
    return BigInt(whole+fraction.padEnd(12,"0"));
  });
  return rounded((b-a)*10_000n, a);
}

export function compareMorningHour(doc:ChartDocument, fund:RangeFund, cutoff:string, receipt:string): MatchedHour|null {
  const w = morningWindow(cutoff), prior = priorHourWindow(cutoff);
  if (!w || !prior || cutoff < w.earliest || doc.retrievedAt < w.earliest) return null;
  // Replay all clocks, adjustment labels, OHLC and full prior regular session.
  if (closingChart(doc,fund,cutoff).session !== prior.session) throw Error("Different prior day");
  const bars = decodeFiveDay(doc,fund,w.earliest,cutoff);
  function measurement(bell:string) {
    const start = Date.parse(bell)-210*minute;
    const hour = bars.filter(b => b.timestamp >= start && b.timestamp < start+60*minute);
    if (hour.length !== 4 || hour.some((b,i) => b.session !== "pre" || b.timestamp !== start+i*15*minute)) return null;
    return { bp:movement(hour[0].open,hour[3].close), volume:hour.reduce((n,b)=>n+BigInt(b.volume),0n) };
  }
  const current = measurement(w.opensAt);
  if (!current) return null;
  const before = measurement(prior.openAt);
  return {
    fund, session:w.session, previous:prior.session, moveBp:current.bp, previousMoveBp:before?.bp ?? null,
    volumeHundredths:before ? rounded(current.volume*100n,before.volume) : null,
    retrievedAt:doc.retrievedAt,sha256:receipt,
  };
}

/** No network calls. The original receipt readers enforce source identity and
 * file permissions. Never reach for the stand-alone chart on a pair failure. */
export async function readMatchedHours(root:string, view:HourView, report?:(f:RangeFund)=>void) {
  const rows:MatchedHour[]=[];
  const w=morningWindow(view.cutoff);
  if (!w || !priorHourWindow(view.cutoff) || view.cutoff<w.earliest || view.issuedAt>=w.opensAt) return rows;
  const folder=join(root,".consensus","private-sentisense");
  type Pair=Parameters<typeof replayMorningTape>[0];
  let references:ReturnType<typeof readVerifiedPrivateRegularDaily>|undefined;
  for (const fund of RANGE_FUNDS) {
    try {
      const anchor=chartAnchor(view,fund);
      if (!anchor || anchor.source.retrievedAt < w.earliest) continue;
      let doc:ChartDocument;
      if (anchor.pair) {
        const saved=await readResearchReceipt<Pair>(join(folder,"morning-tape-v1",w.session+"-"+fund+".json"));
        if (!saved) throw Error("Missing paired charts");
        references??=readVerifiedPrivateRegularDaily(root,view.cutoff);
        const row=replayMorningTape(saved,fund,await references,view.cutoff);
        if (row.source.sha256!==anchor.source.sha256 || row.source.retrievedAt!==anchor.source.retrievedAt)
          throw Error("Paired chart differs from the issue");
        doc=saved.packet.fifteen;
      } else {
        const saved=await readResearchReceipt<ChartDocument>(join(folder,"intraday-review",
          fund+"-5D-"+anchor.source.retrievedAt.slice(0,10)+".json"));
        if (!saved || saved.sha256!==anchor.source.sha256 || saved.retrievedAt!==anchor.source.retrievedAt)
          throw Error("Stand-alone chart differs from the issue");
        doc=saved;
      }
      const row=compareMorningHour(doc,fund,view.cutoff,anchor.source.sha256!);
      if (row) {
        validateMatchedHours({...view,matchedHours:[row]});
        rows.push(row);
      }
    } catch (error) {
      if (!report) throw error;
      report(fund);
    }
  }
  return rows;
}

export async function verifyMatchedHours(root:string, view:HourView) {
  validateMatchedHours(view);
  if (view.matchedHours && !isDeepStrictEqual(view.matchedHours,await readMatchedHours(root,view)))
    throw Error("Hour comparison differs from the original charts");
}
