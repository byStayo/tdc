import { ChevronDown } from "lucide-react";
import type { DistributionReview } from "@/lib/consensus/pending-distributions";
import type { Instrument } from "@/lib/consensus/types";
import { dateLabel, timestampWithYear } from "@/lib/date-format";
import s from "./DividendChecks.module.css";

type Row = DistributionReview["rows"][number];

function Calendar({ rows, possible }: { rows: Row[]; possible: boolean }) {
  return <table className={s.calendar} aria-label={possible ? "Possible year-end distributions" : "Scheduled ETF distributions"}>
    <thead><tr>
      <th scope="col">Fund</th>
      <th scope="col">Ex-date</th>
      <th scope="col">Pay date</th>
      <th scope="col">Awaiting prices</th>
      <th scope="col">Awaiting close</th>
      <th scope="col">Start on ex-date</th>
    </tr></thead>
    <tbody>{rows.map(row => <tr key={row.fund + row.ex} data-fund={row.fund} data-ex={row.ex}>
      <th scope="row">{row.fund}</th>
      <td data-label="Ex-date"><time dateTime={row.ex}>{dateLabel(row.ex)}</time></td>
      <td data-label="Pay date"><time dateTime={row.pay}>{dateLabel(row.pay)}</time></td>
      <td data-label="Awaiting prices" data-due={row.overdue}>{row.overdue}</td>
      <td data-label="Awaiting close" data-open={row.open}>{row.open}</td>
      <td data-label="Start on ex-date" data-starts={row.starts}>{row.starts}</td>
    </tr>)}</tbody>
  </table>;
}

export default function DividendChecks({ review, instrument }: {
  review: DistributionReview | null;
  instrument: Instrument;
}) {
  if (!review) return null;
  const match = (row: {fund:string}) => instrument === "MARKET" || row.fund === instrument;
  const rows = review.rows.filter(match);
  if (!rows.length) return null;
  const scheduled = rows.filter(row => !row.optional);
  const possible = rows.filter(row => row.optional);
  const counts = review.funds.filter(match);
  const closed = counts.reduce((sum, row) => sum + row.overdue, 0);
  const open = counts.reduce((sum, row) => sum + row.open, 0);
  const total = closed + open;
  const issuers = [...new Set(rows.map(row => row.issuer))];
  return <section id="dividend-checks" className={s.block} aria-labelledby="dividend-title">
    <div className={s.heading}>
      <h3 id="dividend-title">Dividend checks{instrument === "MARKET" ? "" : " · " + instrument}</h3>
      <span>Evaluated {timestampWithYear(review.asOf)}</span>
    </div>
    <p><strong data-crossings={total}>{total}</strong> {total === 1 ? "pending forecast crosses" : "pending forecasts cross"} a scheduled ex-date in the fourth quarter of 2026.
      Each forecast counts once here, even if it spans two distributions.</p>
    {total > 0 && <>
      <div className={s.line} aria-hidden="true">
        <span style={{width: closed * 100 / total + "%"}}/>
      </div>
      <div className={s.measure}><span><b>{closed}</b> awaiting prices</span><span><b>{open}</b> awaiting the close</span></div>
    </>}
    <p>A return includes a verified dividend only if it starts before the ex-date and runs through it.
      A forecast starting on that date earns none of that payment.</p>
    {!!scheduled.length && <Calendar rows={scheduled} possible={false}/>}
    {!!possible.length && <details>
      <summary>Possible year-end distributions <ChevronDown size={16} aria-hidden /></summary>
      <p>Issuers may make extra payments for tax purposes. The total excludes these possible dates.</p>
      <Calendar rows={possible} possible />
    </details>}
    <p className={s.note}>Each row counts pending forecasts for one date. Schedules alone cannot confirm an amount.
      {" "}{issuers.map(issuer => <a key={issuer} href={review.sources[issuer]}>{issuer}{issuer === "Invesco" ? " (Excel)" : " (PDF)"}</a>)}</p>
  </section>;
}
