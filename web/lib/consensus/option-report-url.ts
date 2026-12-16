/** The weekly publication is keyed by the position date. */
export function combinedReportUrl(day:string) {
  const year=day.slice(0,4),stamp=day.slice(5,7)+day.slice(8,10)+year.slice(2);
  return `https://www.cftc.gov/sites/default/files/files/dea/cotarchives/${year}/options/financial_lof${stamp}.htm`;
}
