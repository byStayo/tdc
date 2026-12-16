/** Fixed before reading the provider's estimates. All four names remain in
 * this review, including missing, mistimed or thin estimates. No substitutes.
 * The Micron event is an earnings call. Use the earlier calendar day as a
 * boundary, never treat the call time as the first public results timestamp. */
export const revenueReleasePanel = [
  {ticker:"ABM",cik:771497,isin:"US0009571003",funds:["IWM"],period:"Q4 2026",event:"2026-12-16",
    kind:"before open",notice:"https://abm.gcs-web.com/news-releases/news-release-details/abm-announce-fourth-quarter-2026-financial-results"},
  {ticker:"MU",cik:723125,isin:"US5951121038",funds:["SPY","QQQ"],period:"Q1 2027",event:"2026-12-17",
    kind:"earnings call",notice:"https://investors.micron.com/events-and-presentations/event-details/2026/Microns-First-Quarter-2027-Financial-Call/default.aspx"},
  {ticker:"NKE",cik:320187,isin:"US6541061031",funds:["SPY","DIA"],period:"Q2 2027",event:"2026-12-17",
    kind:"after close",notice:"https://investors.nike.com/news-events/press-releases/detail/580/nike-inc-announces-second-quarter-fiscal-2027-earnings-and-conference-call"},
  {ticker:"DRI",cik:940944,isin:"US2371941053",funds:["SPY"],period:"Q2 2027",event:"2026-12-18",
    kind:"before open",notice:"https://investor.darden.com/news-releases/news-release-details/darden-restaurants-release-fiscal-2027-second-quarter-results"},
] as const;

export type ReleaseCompany=typeof revenueReleasePanel[number];
export const revenueReviewPolicy={
  method:"next-reported-revenue-december-2026-v1",
  cohort:revenueReleasePanel,denomination:"USD",minimumAnalysts:3,
  cutoffDay:"2026-12-16",collection:"First complete original response per company before the first event day",
  quarter:"CURRENT_QUARTER",reference:"revenueMean",statement:"Original consolidated GAAP revenue for the identical fiscal quarter",
  basis:"Quarter end, fiscal label and announced report day must agree. No estimates after results.",
  holdouts:"No training, approval, ETF label or forecast vote",
} as const;
