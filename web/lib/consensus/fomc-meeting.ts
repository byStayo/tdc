/** Exact labels produced by the Fed parser for regular meetings and
 * scheduled meetings marked with a Summary of Economic Projections. */
export function isMeetingTitle(title:string):boolean {
  return title==="FOMC meeting concludes" || title==="FOMC meeting concludes · economic projections";
}
