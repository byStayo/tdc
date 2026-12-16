import type { PriceWindowReview } from "./private-price-windows.ts";

export const pricePlanStyles = `
  #price-plan{font-variant-numeric:tabular-nums}
  #price-plan .checks>section{padding:16px clamp(12px,1.8vw,22px)}
  #price-plan h3{font-size:17px;margin:0 0 10px}
  #price-plan details{margin:0;border-top:1px solid #324147}
  #price-plan summary{font-size:15px;line-height:1.4;letter-spacing:0;padding:12px 0}
  #price-plan summary b{float:right;color:#eff5f0}
  #price-plan .progress-line{display:block;clear:both;height:4px;border-radius:4px;margin-top:9px;background:#354349}
  #price-plan .progress-line i{display:block;background:#9bdbbc;border-radius:inherit;height:100%}
  #price-plan p{margin-top:8px}
  #price-plan .dates{list-style:none;margin:0;padding:0;font-size:14px}
  #price-plan .dates li{display:grid;grid-template-columns:minmax(114px,1fr) minmax(0,3fr);gap:12px;padding:12px 0;margin:0;border-top:1px solid #2b3a3f}
  #price-plan .dates span{display:block;color:#becac9}
  #price-plan .dates strong{color:#edf4ee}
  @media(max-width:520px){#price-plan .dates li{grid-template-columns:1fr;gap:3px}
    #price-plan .dates span{display:inline;margin-inline-start:6px}}
`;

export function renderPricePlan(plan: PriceWindowReview, text: (value: unknown) => string) {
  if (!plan?.windows.length) return "";
  const { windows, records, dependent, since, reviewed, best, regular } = plan;
  const plural = (n: number, label: string) => n + " " + label + (n === 1 ? "" : "s");
  const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const show = (day: string) => text(date.format(new Date(day)));
  const column = (heading: string, choices: typeof best) => `<section><h3>${heading}</h3>
    ${choices.map(({ limit, forecasts, keys, horizons }) => `<details class="price-batch">
      <summary><b>${plural(forecasts, "forecast")}</b>Up to ${plural(limit, "record")}
        <span class="progress-line" aria-hidden="true"><i style="width:${100 * forecasts / dependent}%"></i></span></summary>
      <small>${horizons.daily} daily · ${horizons.weekly} weekly · ${horizons.monthly} monthly</small>
      ${keys.length ? `<ul>${keys.map(key => {
        const [fund, day] = key.split("/");
        return `<li><strong>${text(fund)}</strong> · ${show(day)}</li>`;
      }).join("")}</ul>` : "<p>No complete window within this limit.</p>"}
    </details>`).join("")}</section>`;
  return `<section id="price-plan" aria-labelledby="price-plan-heading">
    <h3 id="price-plan-heading">Which dates cover the most forecasts?</h3>
    ${dependent ? `<p>${plural(records, "missing fund date")} affect${records === 1 ? "s" : ""} ${plural(dependent, "forecast")}.
      Each record covers one ETF on one date. Expand a row for a set that would fill every gap for the largest number of forecasts.
      Each forecast counts once. The price and distribution checks still apply.</p>
      <div class="checks">${column("All trading days", best)}${regular ? column("Exclude early closes", regular) : ""}</div>` : ""}
    ${since ? `<p><strong>${plural(since, "forecast")}</strong> closed since evaluation and await${since === 1 ? "s" : ""} a price check.</p>` : ""}
    ${reviewed ? `<p>Full holding-period check due for ${plural(reviewed, "forecast")}.</p>` : ""}
    <details id="price-periods"><summary>Check all ${plural(windows.length, "distinct fund window")}</summary>
      <ul class="dates">${windows.map(w => `<li>
        <div><strong>${text(w.symbol)} · ${text(w.horizon)}</strong><span>${plural(w.editions, "edition")}</span></div>
        <div>${show(w.from)}${w.from === w.through ? "" : " – " + show(w.through)}
          <span>${w.missing === null ? "Closed since evaluation" : w.missing.length
            ? "Needed · " + w.missing.map(show).join(" · ") : "Check the complete window"}</span></div>
      </li>`).join("")}</ul>
    </details></section>`;
}
