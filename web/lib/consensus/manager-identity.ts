export const fundManagers = [
  { cik: "0001595888", name: "JANE STREET GROUP, LLC", label: "Jane Street" },
  { cik: "0001446194", name: "SUSQUEHANNA INTERNATIONAL GROUP, LLP", label: "Susquehanna" },
  { cik: "0001423053", name: "CITADEL ADVISORS LLC", label: "Citadel Advisors" },
] as const;
export const trackedFunds = ["SPY", "QQQ", "IWM", "DIA", "TLT"] as const;
export type TrackedFund = typeof trackedFunds[number];
export type FundFiling = { accession: string; filed: string; accepted: string; amendment: number };
export type FundQuarter = {
  period: string; filings: FundFiling[]; entries: number; omissionFlagAbsent: boolean;
  positions: Record<TrackedFund, { shares: number; calls: number; puts: number }>;
};
export type ManagerFunds = { cik: string; current: FundQuarter; previous: FundQuarter }[];
export const fundAccession = (cik: string, accession: string) =>
  "https://www.sec.gov/Archives/edgar/data/" + Number(cik) + "/" + accession.replaceAll("-", "") + "/";
export const fundCover = (cik: string, accession: string) => fundAccession(cik, accession) + "xslForm13F_X02/primary_doc.xml";
