"use client";

import { Star } from "lucide-react";
import { type ComparisonRow, earlyPeriods, hundredDollars, periods, signedReturn } from "@/lib/market-moves";
import { dateLabel } from "@/lib/date-format";
import TradingViewWidget from "./TradingViewWidget";
import { PanelHeader } from "./ui";
import { INSTRUMENTS } from "@/lib/consensus/types";
import { CommunityLinks } from "./CommunityPanel";
import { SentiSenseNotice } from "./SentiSenseNotice";
import s from "./ReturnExample.module.css";

type Close = ComparisonRow;
const interval = (close:Close, i:number) => close.hourly ? earlyPeriods[i]+" a.m." : periods[i]+(i===0?" day":" days");

// Use only the three reviewed returns for the selected fund. These are
// separate windows, never a continuous price series.
function ReturnExample({ close }: { close: Close }) {
  const changes = close.values.map(value => Number(value.toFixed(close.hourly ? 2 : 1)));
  const scale = Math.max(close.hourly ? .01 : .1, ...changes.map(Math.abs));
  return (
    <figure className={s.example} aria-label={`${close.symbol} ${close.hourly?"premarket":"closing"} returns on a hypothetical $100`}>
      <figcaption>
        <h3>What happened to $100?</h3>
        <p>{close.symbol} · {close.hourly ? "Premarket hours, ET" : "Each period ended"} <time dateTime={close.session}>{dateLabel(close.session)}</time></p>
      </figcaption>
      <div className={s.plot}>
        <span className={s.origin} aria-hidden="true">$100</span>
        <dl>
          {periods.map((days, index) => {
            const delta = changes[index];
            return <div key={days} data-move={Math.sign(delta)}>
              <dt>{interval(close,index)}</dt>
              <dd>
                <span aria-hidden="true" className={s.track}>
                  <i style={{width: Math.abs(delta) / scale * 50 + "%"}} />
                </span>
                <b>{hundredDollars(close.values[index],close.hourly)}</b>
              </dd>
            </div>;
          })}
        </dl>
      </div>
      <p>Each period starts at $100. Returns are rounded and exclude fees and taxes.</p>
    </figure>
  );
}

export default function PublicMarket({
  symbol,
  close,
  theme,
  compact = false,
  storageReady,
  isWatched,
  onWatch,
}: {
  symbol: string;
  close?: Close;
  theme: "dark" | "light";
  compact?: boolean;
  storageReady: boolean;
  isWatched: boolean;
  onWatch: () => void;
}) {
  const fund = INSTRUMENTS.find(id => id === symbol);
  return (
    <div className={`view-stack ${s.market}`}>
      <section className="panel public-market-panel">
        <PanelHeader
          eyebrow="EXPLORE THE MARKET"
          title={`${symbol} · Market view`}
        >
          <button
            className={`button button-secondary ${isWatched ? "is-saved" : ""}`}
            onClick={onWatch}
            disabled={!storageReady}
            aria-pressed={isWatched}
            aria-label={`${isWatched ? "Watching. Remove" : "Watch. Add"} ${symbol} ${isWatched ? "from" : "to"} watchlist`}
          >
            <Star size={14} fill={isWatched ? "currentColor" : "none"} />
            <span>{isWatched ? "Watching" : "Watch"}</span>
          </button>
        </PanelHeader>
        {close?.symbol === symbol && <section className="chart-returns" aria-label={close.hourly ? "Published premarket returns" : "Published closing returns"}>
          <div>
            <h3>{close.name}</h3>
            <a href={close.source}>{close.hourly ? "SentiSense · Premarket ET" : "Close"} · <time dateTime={close.session}>{dateLabel(close.session)}</time></a>
          </div>
          <dl>
            {periods.map((day,index) => <div key={day}>
              <dt>{interval(close,index)}</dt>
              <dd data-move={Math.sign(close.values[index])}>{signedReturn(close.values[index],close.hourly)}</dd>
            </div>)}
          </dl>
        </section>}
        {close?.symbol === symbol && close.hourly && <details className={s.source}>
          <summary>About these hours</summary>
          <p>Closing comparisons are pending. Each change covers four consecutive 15-minute intervals before the open. Overnight changes are excluded.</p>
          <SentiSenseNotice />
        </details>}
        <TradingViewWidget kind="chart" symbol={symbol} theme={theme} lazy={compact}
          preview={close?.symbol === symbol ? <ReturnExample close={close}/> : undefined} />
        {fund && <div className={s.community}><CommunityLinks instrument={fund} review={false} /></div>}
      </section>
      {!compact && (
        <>
          <section className="panel">
            <PanelHeader
              eyebrow="PROVIDER OBSERVATIONS"
              title="Technical analysis"
            />
            <p className="panel-intro">
              TradingView’s indicators and timeframes, shown in its hosted view.
              Ratings describe the provider’s methodology and are not a
              recommendation from The Daily Consensus.
            </p>
            <TradingViewWidget kind="technical" symbol={symbol} theme={theme} lazy />
          </section>
          <section className="panel">
            <PanelHeader
              eyebrow="INSTRUMENT CONTEXT"
              title={`${symbol} profile`}
            />
            <TradingViewWidget kind="profile" symbol={symbol} theme={theme} lazy />
          </section>
        </>
      )}
    </div>
  );
}
