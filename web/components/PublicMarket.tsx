"use client";

import { Star } from "lucide-react";
import { type closingMoves, hundredDollars, periods, signedReturn } from "@/lib/market-moves";
import { dateLabel } from "@/lib/date-format";
import TradingViewWidget from "./TradingViewWidget";
import { PanelHeader } from "./ui";
import { INSTRUMENTS } from "@/lib/consensus/types";
import { CommunityLinks } from "./CommunityPanel";
import s from "./ReturnExample.module.css";

type Close = ReturnType<typeof closingMoves>[number];

// Use only the three reviewed returns for the selected fund. These are
// separate periods with the same end date, never a continuous price series.
function ReturnExample({ close }: { close: Close }) {
  const changes = close.values.map(value => Number(value.toFixed(1)));
  const scale = Math.max(0.1, ...changes.map(Math.abs));
  return (
    <figure className={s.example} aria-label={`${close.symbol} closing returns on a hypothetical $100`}>
      <figcaption>
        <h3>What happened to $100?</h3>
        <p>{close.symbol} · Each period ended <time dateTime={close.session}>{dateLabel(close.session)}</time></p>
      </figcaption>
      <div className={s.plot}>
        <span className={s.origin} aria-hidden="true">$100</span>
        <dl>
          {periods.map((days, index) => {
            const delta = changes[index];
            return <div key={days} data-move={Math.sign(delta)}>
              <dt>{days} {days === 1 ? "day" : "days"}</dt>
              <dd>
                <span aria-hidden="true" className={s.track}>
                  <i style={{width: Math.abs(delta) / scale * 50 + "%"}} />
                </span>
                <b>{hundredDollars(close.values[index])}</b>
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
        {close?.symbol === symbol && <section className="chart-returns" aria-label="Published closing returns">
          <div>
            <h3>{close.name}</h3>
            <a href={close.source}>Close · <time dateTime={close.session}>{dateLabel(close.session)}</time></a>
          </div>
          <dl>
            {periods.map((day,index) => <div key={day}>
              <dt>{day} {day === 1 ? "day" : "days"}</dt>
              <dd data-move={Math.sign(close.values[index])}>{signedReturn(close.values[index])}</dd>
            </div>)}
          </dl>
        </section>}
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
