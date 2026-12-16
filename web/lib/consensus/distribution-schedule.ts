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

// The December 9 issuer PDF spans multiple years for these two funds.
// Only the opening cash check can use this partial calendar. It never
// expands the five-fund outcome review or supplies a distribution amount.
export const iSharesOpenings2027: readonly Day[] = [
  day("TLT", "2027-02-01", "2027-02-04"), day("TLT", "2027-03-01", "2027-03-04"),
  day("IWM", "2027-03-16", "2027-03-19"), day("TLT", "2027-04-01", "2027-04-06"),
  day("TLT", "2027-05-03", "2027-05-06"), day("TLT", "2027-06-01", "2027-06-04"),
  day("IWM", "2027-06-10", "2027-06-16"), day("TLT", "2027-07-01", "2027-07-07"),
  day("TLT", "2027-08-02", "2027-08-05"), day("TLT", "2027-09-01", "2027-09-07"),
  day("IWM", "2027-09-14", "2027-09-17"), day("TLT", "2027-10-01", "2027-10-06"),
  day("TLT", "2027-11-01", "2027-11-04"), day("TLT", "2027-12-01", "2027-12-06"),
  day("IWM", "2027-12-14", "2027-12-17"), day("TLT", "2027-12-17", "2027-12-22"),
  day("IWM", "2027-12-30", "2028-01-04", true), day("TLT", "2027-12-30", "2028-01-04", true),
];
