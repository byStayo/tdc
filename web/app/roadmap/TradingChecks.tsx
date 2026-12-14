import type { Roadmap } from "@/scripts/product-roadmap";
import s from "./TradingChecks.module.css";

const day = (date: string) => new Date(date).toLocaleDateString("en-US", {
  month: "short", day: "numeric", timeZone: "UTC",
});

function Mark({ value }: { value: boolean | null }) {
  return value === null ? <span aria-label="Outside the collection window">—</span> :
    <span className={value ? s.good : s.waiting}>{value ? "Yes" : "No"}</span>;
}

export default function TradingChecks({ data }: { data: Pick<Roadmap, "priceChecks" | "priceGaps"> }) {
  const { priceChecks: checks, priceGaps: gaps } = data;
  const { session, earlySession, funds } = checks;
  const matched = funds.filter(r => r.secondFeed).length;
  const early = funds.filter(r => r.early).length;
  return <section className={s.block} aria-label="ETF price checks" id="trading-checks">
    <h3>ETF price checks</h3>
    <p>Two feeds agreed on the regular-session move and opening range for <strong>{matched} of {funds.length}</strong> ETFs on {day(session)}.
      {earlySession && <> The {day(earlySession)} edition also had early trading for <strong>{early} of {funds.length}</strong>.</>}</p>
    <table aria-label="Technical inputs and outstanding price records by fund">
      <thead><tr>
        <th scope="col">ETF</th>
        <th scope="col">Adjusted <span>trend</span></th>
        <th scope="col">Two <span>feeds</span></th>
        <th scope="col">Early <span>trades</span></th>
        <th scope="col">Missing <span>dates</span></th>
      </tr></thead>
      <tbody>{funds.map(f => {
        const missing = gaps?.rows.find(r => r.instrument === f.fund)?.missing.length;
        return <tr key={f.fund}>
          <th scope="row">{f.fund}</th>
          <td><Mark value={f.adjusted} /></td><td><Mark value={f.secondFeed} /></td>
          <td><Mark value={f.early} /></td>
          <td>{missing ? <a href="#price-evidence" aria-label={f.fund + " missing price dates, " + missing}>{missing}</a>
            : missing === 0 ? "0" : "—"}</td>
        </tr>;
      })}</tbody>
    </table>
    <p>The trend uses 21 closes checked for splits and dividends. The second feed checks the last regular session.
      {earlySession ? " Early trades cover 4 to 7 a.m. ET on the issue date." :
        " Early trades show a dash outside the morning publication window."}
      {" "}Missing dates count historical price records still needed to evaluate forecasts. A chart comparison cannot settle those forecasts.</p>
  </section>;
}
