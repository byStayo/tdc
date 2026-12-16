import type { currentDigest } from "./current-digest.ts";
import { INSTRUMENTS } from "./types.ts";
import { MINIMUM_PARTICIPANTS as minimum } from "./bluesky.ts";

type Digest = Awaited<ReturnType<typeof currentDigest>>;
const separator = "  ";
const when = (iso: string) => new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
}).format(new Date(iso)) + " ET";

function table(headers: string[], rows: string[][]) {
  const widths = headers.map((column, i) => Math.max(column.length, ...rows.map(r => r[i].length)));
  const line = (row: string[]) => row.map((col,i) => i ? col.padStart(widths[i]) : col.padEnd(widths[i])).join(separator);
  return [line(headers), widths.map(w => "─".repeat(w)).join(separator), ...rows.map(line)].join("\n");
}

const split = (c?: { upward: number; downward: number } | null) =>
  c && c.upward + c.downward >= minimum ? c.upward + "/" + c.downward : "—";
const tone = (c?: { positive: number; negative: number; neutral: number } | null) =>
  c ? [c.positive, c.negative, c.neutral].join("/") : "—";

/** Current, local readout only. Use validated aggregate fields and fixed strings. */
export function currentDigestTable(d: Digest, now: string) {
  if (!d.privateOnly || d.voting || !d.firstExpiry || !(d.asOf <= now && now < d.firstExpiry))
    throw Error("A fresh private digest is required");
  const fixed = d.recentSample;
  const result = [
    "PRIVATE   ·   " + when(d.asOf) + "   ·   First expiry " + when(d.firstExpiry),
    "Interpretation checks only. No consensus votes.",
  ];
  if (fixed) {
    result.push("", "Stocktwits   ·   " + when(fixed.cutoff) + "   ·   Up to 480 posts or seven days",
      table(["Fund","Authors","Tags","Views","Language","Matches","Majority"],fixed.rows.map((row,i) => {
        const byFund = fixed.byFund?.[i];
        const pair = byFund?.financial?.comparison;
        return [row.fund, String(row.summary?.people ?? "—"), split(row.summary?.tags),
          byFund ? split(byFund.views) : "n/a", byFund ? split(byFund.financial) : "n/a",
          pair ? pair.agree + "/" + pair.paired : "—", pair ? pair.majority + "/" + pair.paired : "—"];
      })),
      "Tags and views show bullish/bearish. Views include stated positions.",
      "Language shows positive/negative wording. Matches use the same tagged authors",
      "as the majority baseline. Each group needs ten contributors.");
    if (fixed.taggedFunds) {
      result.push("", "Stocktwits   ·   Latest tagged original per author in each fund",
        table(["Fund","Tagged","Scored","Matches","Majority","Bullish","Bearish"],
          fixed.taggedFunds.map(({fund,result}) => {
            const score = result?.agreement;
            const pair = (p?: {matched:number; paired:number}) => p ? p.matched+"/"+p.paired : "—";
            return [fund,String(result?.selected ?? "—"),String(score?.paired ?? "—"),
              pair(score ?? undefined),score ? score.majority+"/"+score.paired : "—",
              pair(score?.groups?.upward),pair(score?.groups?.downward)];
          })),
        "Bullish and bearish show agreement with self-tags when both sides have",
        "ten scored authors. A dash means insufficient data. No price outcomes.");
    }
    if(fixed.contextFunds&&fixed.taggedFunds){
      const old=fixed.taggedFunds;
      result.push("", "Stocktwits   ·   Does identifying the subject help?",
        table(["Fund","Original","Context","Same people","Original hits","Context hits","Majority"],
          fixed.contextFunds.map(({fund,result},i)=>{
            const both=result?.common;
            return [fund,String(old[i].result?.agreement?.paired??"—"),String(result?.context.paired??"—"),
              String(both?.paired??"—"),String(both?.original??"—"),String(both?.matched??"—"),String(both?.majority??"—")];
          })),
        "The first two counts show how many authors each method scored.",
        "Hits and majority compare self-tags on the shared authors only.");
    }
  }
  const x = d.sentisenseX;
  const accounts = d.accounts;
  const native = (r?: { counts: { upward: number; downward: number } | null; capped: boolean }) =>
    r ? split(r.counts) + (r.capped ? "*" : "") : "n/a";
  result.push("", "Account access and provider coverage",
    "X   " + (accounts.access?.label ?? accounts.x) + "   ·   Instagram   " + accounts.instagram);
  if (d.nativeInstagram?.managed) result.push("Instagram   ·   Business Discovery via Zernio   ·   private sample");
  if (x) result.push(x.completedDaysOnly
    ? "SentiSense   ·   Completed day " + x.day + "   ·   14 days skipped to preserve free requests"
    : "SentiSense   ·   Completed day and 14 days through " + x.day);
  result.push(table(["Fund","X direct","Instagram","X day","X 14 days","ST hour","ST day"],INSTRUMENTS.slice(1).map(fund => {
    const assessed = x?.rows.find(r => r.fund === fund);
    const stream = d.stocktwits?.rows.find(r => r.fund === fund);
    const people = (window: {summary: { people: number } | null} | null | undefined) =>
      !window ? "n/a" : String(window.summary?.people ?? "—");
    return [fund, native(d.nativeX?.rows.find(r => r.fund === fund)),
      native(d.nativeInstagram?.rows.find(r => r.fund === fund)),
      assessed?.state === "checked" ? tone(assessed.daily) : "n/a",
      assessed?.state === "checked" && !x?.completedDaysOnly ? tone(assessed.fortnight) : "n/a",
      people(stream?.hour), people(stream?.day)];
  })), "Direct samples show explicit bullish/bearish views. * indicates a capped feed.",
    x?.completedDaysOnly ? "X day shows provider positive/negative/neutral counts." :
      "X day and 14 days show provider positive/negative/neutral counts.",
    "ST shows distinct authors in a complete Stocktwits window.",
    "— below threshold or no clear reading   ·   n/a unavailable or incomplete");
  if (d.bluesky) {
    result.push("", "Bluesky   ·   First page per ETF   ·   Day ending " + when(d.bluesky.endedAt),
      table(["Fund", "Page", "10 authors", "10 clear views"], d.bluesky.rows.map(r =>
        [r.fund, r.delivered ? "Received" : "Empty", !r.delivered ? "n/a" : r.authors ? "Yes" : "—",
          !r.delivered ? "n/a" : r.clear ? "Yes" : "—"])));
  }
  if (d.newsletters) {
    const counts = d.newsletters.rows.flatMap(r => r.articles === null ? [] : [r.articles]);
    result.push("", "Newsletters   ·   " + counts.length + "/" + d.newsletters.rows.length + " feeds   ·   " +
      counts.reduce((a,b) => a+b,0) + " articles sampled in four days");
  }
  return result.join("\n");
}
