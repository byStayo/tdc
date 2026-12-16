import { join } from "node:path";
import { readResearchReceipt } from "./research-price-capture.ts";
import { readSentiSenseUsage } from "./sentisense-usage.ts";
import { sentisenseCredential } from "./sentisense.ts";

const area = [["options", "Option histories"], ["issuer", "Analyst targets and estimates"], ["ratings", "ETF ratings"],
["news", "ETF news"], ["morning", "Intraday charts"], ["social", "Social source coverage"],
["continuity", "Repeat coverage"], ["x", "X assessments"], ["discovery", "Discovery"], ["other", "Other"]] as const;

async function accessStatus(root: string, at: string) {
  const directory = join(root, ".consensus", "private-sentisense");
  const { access } = await sentisenseCredential(directory);
  if (access === "configured") return { label: "Configured", expiry: null };
  if (access === "temporary") {
    const current = await readResearchReceipt<{ expiresAt: number }>(join(directory, "temporary-access.json"));
    if (!current || !Number.isSafeInteger(current.expiresAt) || current.expiresAt * 1000 <= Date.parse(at))
      throw Error("Invalid provider expiry");
    return { label: "Temporary access", expiry: new Date(current.expiresAt * 1000).toISOString() };
  }
  return { label: access === "temporary-credential-expired" ? "Preview expired" : "Access unavailable", expiry: null };
}

export async function privateProviderUsage(root: string, at: string) {
  const [usage, access] = await Promise.all([
    readSentiSenseUsage(root, at).catch(() => null),
    accessStatus(root, at).catch(() => ({ label: "Access needs review", expiry: null })),
  ]);
  return { usage, access };
}
export type ProviderUsage = Awaited<ReturnType<typeof privateProviderUsage>>;

const num = (n: number) => n.toLocaleString("en-US");
const eastern = (s: string) => new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
}).format(new Date(s)) + " ET";
const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function chart(report: NonNullable<ProviderUsage["usage"]>) {
  const r = report.scenario;
  if (!r) return "<p>Check the trading calendar before estimating calls.</p>";
  const ceiling = Math.max(r.fullWithTwentyX, r.freeLimit);
  const bar = (label: string, n: number, high = n) =>
    `<div class="request-row"><span>${label}</span>
      <b>${num(n)}${high > n ? "–" + num(high) : ""}</b>
      <div class="request-scale" aria-hidden="true">
        <i style="width:${high / ceiling * 100}%"></i><i style="width:${n / ceiling * 100}%"></i>
        <em style="left:${r.freeLimit / ceiling * 100}%"></em>
      </div></div>`;
  return `<figure aria-label="Monthly request scenarios">
    <figcaption><b>${r.sessions} trading mornings</b><span>Free limit · ${num(r.freeLimit)} per month</span></figcaption>
    ${bar("Core feeds", r.coreRequests)}${bar("Including social checks", r.fullWithFiveX, r.fullWithTwentyX)}
    </figure><p>Projection for one run per trading day with a warm cache. Each morning uses ${r.corePerDay} core calls. The range includes two social coverage windows and five to twenty X requests.</p>`;
}

export function renderProviderUsage({ usage, access }: ProviderUsage) {
  const u = usage;
  const note = access.expiry ? "Keep the free key before " + eastern(access.expiry) + " to avoid an interruption." :
    access.label === "Configured" ? "The data provider checks access on each request." : "Check the publisher’s local access.";
  const reserve = u?.reserve;
  return `<section id="provider-usage" aria-labelledby="usage-title">
    <h2 id="usage-title">SentiSense usage</h2>
    <p class="request-access"><strong>${escape(access.label)}</strong> · ${note}</p>
    ${u ? `<div class="request-totals">
      <div>Today<b>${num(u.todayCalls)}</b></div><div>Month to date<b>${num(u.attempts)}</b></div>
      <div>Failed calls<b>${num(u.errors)}</b></div><div>Rate or quota limits<b>${num(u.limits)}</b></div>
    </div><p>${u.since ? "Local records since " + eastern(u.since) + ". " : "No local calls recorded yet. "}
      Other clients can use the same allowance. The provider does not report a monthly balance.</p>
    ${chart(u)}
    ${reserve ? `<p>Planned for upcoming market openings · ${num(reserve.coreReserve)} calls.
      ${reserve.coreShortfall ? `<strong>Projected shortfall of ${num(reserve.coreShortfall)} calls.</strong>` :
          `Up to ${num(Math.min(60, reserve.optionalToday))} calls available for the next social check today under this estimate.`}</p>` : ""}
    <details><summary>Requests by feed</summary><dl>${area.map(([id, name]) =>
            `<div><dt>${name}</dt><dd>${num(u.byGroup[id])}</dd></div>`).join("")}</dl>
      <p>Discovery uses the minute allowance. The monthly counter excludes it. Failed calls include provider limits.</p>
    </details>` : "<p>Check the private request log. Usage totals are unavailable.</p>"}
    </section>`;
}

export const providerStyles = `
  #provider-usage{border-top:1px solid #2b3a3f;margin-top:32px;max-width:780px;scroll-margin-top:24px}
  #provider-usage h2{margin-top:22px}
  #provider-usage p{font-size:14px}
  .request-totals{display:grid;grid-template-columns:repeat(4,1fr);gap:1px;background:#2b3a3f;margin-top:20px}
  .request-totals div{background:#141d20;padding:12px 14px;color:#becac9;font-size:13px}
  .request-totals b{display:block;font-size:24px;font-weight:580;line-height:1.4}
  #provider-usage figure{margin:24px 0}
  #provider-usage figcaption,.request-row,#provider-usage dl div{display:flex;flex-wrap:wrap;gap:4px 12px;justify-content:space-between;align-items:baseline}
  #provider-usage figcaption{padding-bottom:8px;font-size:14px}
  #provider-usage figcaption span{color:#f3bd85}
  .request-row{padding-top:10px;font-size:14px}
  .request-scale{flex-basis:100%;height:9px;position:relative;margin:4px 1px;background:#253237}
  .request-scale i,.request-scale em{position:absolute;height:100%;top:0;left:0;background:#4c8075}
  .request-scale i+i{background:#a2d5bb}.request-scale em{width:2px;top:-4px;height:17px;background:#ffbd78}
  #provider-usage dl div{border-top:1px solid #2b3a3f;padding:7px 0}
  #provider-usage dd{font-weight:600;margin:0}
  @media(max-width:610px){.request-totals{grid-template-columns:1fr 1fr}}
`;
