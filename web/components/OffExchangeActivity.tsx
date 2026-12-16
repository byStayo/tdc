import { ArrowUpRight } from "lucide-react";
import type { ReviewPacket, ReviewedSource } from "@/lib/consensus/reviewed";
import type { Instrument, Signal } from "@/lib/consensus/types";
import type { VenueComparison } from "@/lib/consensus/venue-activity";
import styles from "./MorningBoard.module.css";
import FinraWeeklyView from "./FinraWeeklyView";

const ETFS = ["SPY", "QQQ", "IWM", "DIA", "TLT"] as const;
const FINRA_READER = "https://otctransparency.finra.org/otctransparency/Agreement";

function quarter(date: string) {
  return `Q${Math.ceil(Number(date.slice(5, 7)) / 3)} ${date.slice(0, 4)}`;
}

function VenueTile({ title, description, comparison, unit, priorQuarter, filing }: {
  title: string;
  description: string;
  comparison: VenueComparison;
  unit: "%" | "M";
  priorQuarter: string;
  filing: ReviewedSource;
}) {
  const figure = (value: number) => `${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}${unit}`;
  const filed = new Date(filing.publishedAt).toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York",
  });
  return (
    <article className={styles.venueTile}>
      <h4>{title}</h4>
      <strong>{figure(comparison.current)}{unit === "M" && <small> shares/day</small>}</strong>
      <p>{priorQuarter} · {figure(comparison.previous)}{unit === "M" && " shares/day"}</p>
      <p>{description}</p>
      <a href={filing.url} target="_blank" rel="noopener noreferrer">{filing.name} · filed {filed} <ArrowUpRight size={14} aria-hidden="true" /></a>
    </article>
  );
}

function WholesaleOrders({ sample, instrument, stale }: { sample:Signal; instrument:Instrument; stale:boolean }) {
  const figures=sample.metrics.slice(0,5);
  const rows=figures.filter(r=>instrument==="MARKET" || r.label===instrument);
  const max=Math.max(1,...figures.map(row=>Math.abs(row.value)));
  const month=(iso:string)=>new Date(iso).toLocaleDateString("en-US",{month:"short",year:"numeric",timeZone:"UTC"});
  if (!rows.length || !sample.source.observedAt || !sample.metrics[6]) return null;
  const period=month(sample.metrics[6].date)+" to "+month(sample.source.observedAt);
  return <div className={styles.venueMarket} aria-label="HRTF monthly market orders">
    <h3>Orders handled in-house · {period}{stale ? " · Stale" : ""}</h3>
    <p className={styles.finePrint}>Change in the share of market-order volume HRT Financial executed itself, in percentage points.</p>
    <dl className={styles.executionPlot}>
      {rows.map(({label,value})=><div key={label}>
        <dt>{label}</dt>
        <dd>
          <span aria-hidden="true"><i style={{width:(50*Math.abs(value)/max)+"%",[value<0?"right":"left"]:"50%"}}/></span>
          <strong>{value>0?"+":value<0?"−":""}{Math.abs(value).toFixed(2)} pp</strong>
        </dd>
      </div>)}
    </dl>
    <p className={styles.finePrint}>This covers one wholesaler. The figures show where orders were filled. They give no indication of buying or selling pressure.</p>
    <a className={styles.venueOfficial} href={sample.source.url} target="_blank" rel="noopener noreferrer">
      HRTF monthly Rule 605 disclosures <ArrowUpRight size={14} aria-hidden="true" />
    </a>
  </div>;
}

function CoveredOrderSizes({ primary, mix, instrument, stale }: {
  primary: Signal; mix: Signal; instrument: Instrument; stale: boolean;
}) {
  if (mix.id !== "sec-market-order-size" || mix.status !== "available" ||
      !mix.instruments.includes(instrument) || mix.source.observedAt !== primary.source.observedAt ||
      !primary.metrics[6] || !mix.source.observedAt || mix.metrics.length !== 11) return null;
  const month = (iso: string) => new Date(iso).toLocaleDateString("en-US", {
    month: "short", year: "numeric", timeZone: "UTC"
  });
  const period = month(primary.metrics[6].date) + " to " + month(mix.source.observedAt);
  const rows = ETFS.filter(f => instrument === "MARKET" || instrument === f);
  const values = new Map(mix.metrics.map(m => [m.label, m.value]));
  const points = (value: number) => (value > 0 ? "+" : value < 0 ? "−" : "") + Math.abs(value).toFixed(2);
  if (!rows.length || !rows.every(f => ["HRTF", "JNST"].every(c => Number.isFinite(values.get(c + " " + f))))) return null;
  return <details className={styles.orderSizes}>
    <summary>Smaller orders at two firms{stale ? " · Stale" : ""}</summary>
    <p className={styles.finePrint}>Of market orders worth at least $250, what share were under $1,000?
      Each column shows the monthly change in percentage points.</p>
    <table aria-label="Change in smaller orders by firm">
      <caption>{period}</caption>
      <thead><tr><th scope="col">ETF</th><th scope="col">HRT Financial</th><th scope="col">Jane Street</th></tr></thead>
      <tbody>{rows.map(f => <tr key={f}><th scope="row">{f}</th>
        <td>{points(values.get("HRTF " + f)!)}</td><td>{points(values.get("JNST " + f)!)}</td>
      </tr>)}</tbody>
    </table>
    <p className={styles.finePrint}>Only matching odd and round lots count. An order can reach both firms.
      Size alone tells us neither who placed the order nor whether they bought or sold.</p>
    <a className={styles.venueOfficial} href={mix.source.url} target="_blank" rel="noopener noreferrer">
      Jane Street Rule 605 reports <ArrowUpRight size={14} aria-hidden="true" />
    </a>
  </details>;
}

export default function OffExchangeActivity({ review, instrument, historical, sample, mix, stale=false }: {
  mix?: Signal;
  sample?: Signal;
  stale?: boolean;
  review?: ReviewPacket;
  instrument: Instrument;
  historical: boolean;
}) {
  const activity = review?.venueActivity;
  const disclosed = sample?.id==="hrtf-market-orders" && sample.status==="available" && sample.instruments.includes(instrument);
  if (historical && !disclosed && (!activity || instrument !== "MARKET")) return null;
  const nasdaq = activity && review?.sources.find(source => source.id === activity.nasdaqTrfShare.sourceId);
  const cboe = activity && review?.sources.find(source => source.id === activity.bidsTouchedMillions.sourceId);
  const market = instrument === "MARKET";
  const tickers = instrument === "MARKET" ? ETFS : [instrument];
  return (
    <section id="off-exchange" className={`${styles.panel} ${styles.venuePanel}`} aria-labelledby="venue-heading">
      <h2 id="venue-heading">{market ? "Off-exchange trading" : `${instrument} off-exchange trading`}</h2>
      {disclosed && <WholesaleOrders sample={sample} instrument={instrument} stale={stale}/>}
      {disclosed && mix && <CoveredOrderSizes primary={sample} mix={mix} instrument={instrument} stale={stale} />}
      {!historical && <FinraWeeklyView key={instrument} instrument={instrument} />}
      {!historical && (
        <div className={styles.venueReaders}>
          <p>Open a weekly ETF report on Tapeboard to compare shares traded on alternative trading systems (ATS) with other off-exchange volume. FINRA publishes the totals with a delay.</p>
          <nav aria-label="Weekly ETF volume reports" className={styles.venueLinks}>
            {tickers.map(symbol => (
              <a key={symbol} href={`https://tapeboard.com/dark-pool/${symbol}`} target="_blank" rel="noopener noreferrer" aria-label={`Open ${symbol} weekly volume on Tapeboard`}>
                {market ? symbol : `Open ${symbol} weekly volume`} <ArrowUpRight size={15} aria-hidden="true" />
              </a>
            ))}
          </nav>
          <a className={styles.venueOfficial} href={FINRA_READER} target="_blank" rel="noopener noreferrer">FINRA’s official tables and reader agreement <ArrowUpRight size={14} aria-hidden="true" /></a>
        </div>
      )}
      {market && activity && nasdaq && cboe && (
        <div className={styles.venueMarket}>
          <h3>U.S. trading venues · {quarter(activity.periodEnd)}</h3>
          <div className={styles.venueTiles}>
            <VenueTile title="Nasdaq trade reporting share" description="Share of U.S.-listed share volume reported through the FINRA/Nasdaq Trade Reporting Facility."
              comparison={activity.nasdaqTrfShare} unit="%" priorQuarter={quarter(activity.priorPeriodEnd)} filing={nasdaq} />
            <VenueTile title="BIDS Trading average daily volume" description="Cboe’s touched volume includes internally matched shares and shares routed to another market center for execution."
              comparison={activity.bidsTouchedMillions} unit="M" priorQuarter={quarter(activity.priorPeriodEnd)} filing={cboe} />
          </div>
          <p className={styles.finePrint}>These quarterly figures describe different parts of the U.S. market. They carry no directional weight.</p>
        </div>
      )}
    </section>
  );
}
