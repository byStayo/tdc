import type { Instrument } from "./types.ts";

type Fund = Exclude<Instrument,"MARKET">;
type Day = { fund: Fund; ex: string; pay: string; optional: boolean };

export const calendarExpiresAt = "2027-02-01T05:00:00.000Z";

// Calendar references were checked before the December 14 opening. They
// describe when to look for issuer evidence. They cannot supply cash amounts.
export const calendarReadAt = "2026-12-14T12:14:32.000Z";
export const issuerSchedules = {
  iShares: "https://www.ishares.com/us/literature/shareholder-letters/isharesandblackrocketfsdistributionschedule.pdf",
  "State Street": "https://www.ssga.com/library-content/products/fund-data/etfs/us/distribution/SPDR_Dividend_Distribution_Schedule.pdf",
  Invesco: "https://www.invesco.com/content/dam/invesco/us/en/documents/tax-documents/ETF-Dividend-Calendar-2026-05.xlsx",
} as const;

export function scheduleIssuer(fund:Fund) {
  if(fund==="TLT" || fund==="IWM") return "iShares" as const;
  if(fund==="DIA" || fund==="SPY") return "State Street" as const;
  if(fund==="QQQ") return "Invesco" as const;
  throw Error("No matched issuer calendar");
}

const day = (fund: Fund, ex: string, pay: string, optional = false): Day => ({ fund, ex, pay, optional });
export const quarter: readonly Day[] = [
  day("TLT", "2026-10-01", "2026-10-06"), day("DIA", "2026-10-16", "2026-11-16"),
  day("TLT", "2026-11-02", "2026-11-05"), day("DIA", "2026-11-20", "2026-12-14"),
  day("TLT", "2026-12-01", "2026-12-04"), day("IWM", "2026-12-15", "2026-12-18"),
  day("SPY", "2026-12-18", "2027-01-29"), day("DIA", "2026-12-18", "2027-01-11"),
  day("TLT", "2026-12-18", "2026-12-23"), day("QQQ", "2026-12-21", "2027-01-11"),
  day("IWM", "2026-12-30", "2027-01-05", true), day("TLT", "2026-12-30", "2027-01-05", true),
  day("SPY", "2026-12-31", "2027-01-29", true), day("DIA", "2026-12-31", "2027-01-11", true),
];
