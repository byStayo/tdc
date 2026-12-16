import { isDeepStrictEqual } from "node:util";
import { rangeInstant } from "./regular-session-range.ts";
import type { Point, Signal } from "./types.ts";

export const DANISH_ID = "danish-household-us-equities";
export const DANISH_URL = "https://www.statbank.dk/DNPI";
export const DANISH_METADATA = "https://api.statbank.dk/v1/tableinfo/DNPI?lang=en&format=JSON";
const csv = "https://api.statbank.dk/v1/data/DNPI/CSV?lang=en&DATA=1,2&INSTRUMENT=300,310,310N,310U,320,330&INDSEK=1400&VALUTA=Z01&LAND=US&Tid=";
const unit = "DKK million";
const lifetime = 65;
export const danishExpired = (observedAt: string, cutoff: string) =>
  Date.parse(cutoff) - Date.parse(observedAt) > lifetime * 86_400_000;
const monthly = /^20\d\dM(?:0[1-9]|1[0-2])$/;
const key = (iso: string) => iso.slice(0,7).replace("-", "M");
const monthEnd = (date: string, back: number) =>
  new Date(Date.UTC(+date.slice(0,4), +date.slice(5,7) - back, 0)).toISOString().slice(0,10);

export function danishWindow(last: string) {
  if (!monthly.test(last) || last < "2015M03") throw Error("Invalid StatBank holdings period");
  return [2,1,0].map(i => monthEnd(last,i));
}

export const danishCSV = (last: string) => csv + danishWindow(last).map(key).join(",");

export function danishSourceURL(href: string): boolean {
  if (href === DANISH_METADATA) return true;
  if (!href.startsWith(csv)) return false;
  const last = href.slice(-7);
  return monthly.test(last) && last >= "2015M03" && href === danishCSV(last);
}

export interface DanishHouseholdReading {
  purchases: Point[];
  listed: number;
  previousListed: number;
  portfolio: number;
  portfolioPurchases: number;
  funds: number;
  bonds: number;
  retrievedAt: string;
  vintageAt: string;
  sha256: string;
}

export const danishAmount = (n: number) =>
  Number.isSafeInteger(n) && n !== 0 && Math.abs(n) <= Number.MAX_SAFE_INTEGER / 4;

// Treat an update as a table vintage. Neither the end of the reference month nor
// a scheduled release is the time at which this publisher obtained the data.
export function danishHouseholdSignal(reading: DanishHouseholdReading, cutoff: string): Signal {
  const { purchases, listed, previousListed, portfolio, portfolioPurchases, funds, bonds,
    retrievedAt, vintageAt, sha256 } = reading;
  if (purchases.length !== 3 || !rangeInstant(cutoff) || !rangeInstant(vintageAt) ||
      !rangeInstant(retrievedAt) || vintageAt > retrievedAt || retrievedAt > cutoff ||
      !/^[a-f0-9]{64}$/.test(sha256)) throw Error("Invalid Danish household provenance");
  const observedAt = purchases[2].date;
  const dates = danishWindow(key(observedAt));
  if (purchases.some((p,i) => p.date !== dates[i] || !danishAmount(p.value)) ||
      ![listed,previousListed,portfolio,funds,bonds].every(v => danishAmount(v) && v > 0) ||
      !danishAmount(portfolioPurchases) || listed + funds + bonds > portfolio + 2 ||
      vintageAt.slice(0,10) <= observedAt ||
      danishExpired(observedAt,cutoff))
    throw Error("Stale or inconsistent Danish household holdings");
  const flow = purchases[2].value;
  const format = (v: number) => Math.abs(v).toLocaleString("en-US");
  const label = new Date(observedAt).toLocaleDateString("en-US", { month:"long", year:"numeric", timeZone:"UTC" });
  const amount = (label: string, value: number, date = observedAt) => ({ label, value, unit, date });
  return {
    id:DANISH_ID, family:"retail", title:"Danish household holdings of US shares", shortLabel:"Danish households",
    instruments:["MARKET"], directionalInstruments:[], status:"available", staleAfterDays:lifetime, unit,
    summary:"In "+label+", the Danish household sector was a net "+(flow > 0 ? "buyer" : "seller")+
      " of DKK "+format(flow)+" million in listed US shares. It held DKK "+format(listed)+" million at month end.",
    series:purchases.map(({date,value}) => ({date,value})),
    metrics:[
      amount("Net purchases of listed US shares",flow),
      amount("Listed US shares held",listed),
      amount("Listed US shares held one month earlier",previousListed,dates[1]),
      amount("US investment fund shares held",funds),
      amount("US bonds held",bonds),
      amount("Total US securities held",portfolio),
      amount("Net purchases of US securities",portfolioPurchases),
    ],
    methodology:"Use the last three monthly net transactions in listed US shares for Denmark’s household sector across all currencies. Positive amounts indicate net buying. Compare holdings and transactions separately because prices and exchange rates also change the value held. Check the instrument totals for both measures in each month.",
    limitation:"The sector includes charities serving households. Coverage depends on Danish custodians. These data cover one country’s investors and do not identify individual ETFs. Transactions can include accrued interest. Earlier months may be revised.",
    source:{
      name:"Danmarks Nationalbank · StatBank DNPI", url:DANISH_URL, observedAt, releasedAt:null,
      vintageAt, retrievedAt, sha256, frequency:"monthly",
      attribution:"Danmarks Nationalbank via Statistics Denmark, StatBank table DNPI. Calculations by The Daily Consensus.",
      usage:"Statistics Denmark permits commercial reuse with attribution. https://www.dst.dk/en/presse/kildeangivelse",
    },
    scores:{daily:null,weekly:null,monthly:null},
  };
}

export function validateDanishHouseholds(signals: Signal[], cutoff: string) {
  const rows = signals.filter(s => s.id === DANISH_ID);
  if (!rows.length) return;
  const s = rows[0], m = s.metrics;
  const { sha256, vintageAt, retrievedAt } = s.source;
  if (rows.length !== 1 || !sha256 || !vintageAt || m.length !== 7)
    throw Error("Invalid Danish household record");
  const expected = danishHouseholdSignal({
    purchases:s.series, listed:m[1].value, previousListed:m[2].value, funds:m[3].value, bonds:m[4].value,
    portfolio:m[5].value, portfolioPurchases:m[6].value, retrievedAt, vintageAt, sha256,
  },cutoff);
  if (!isDeepStrictEqual(s,expected)) throw Error("Altered Danish household comparison");
}
