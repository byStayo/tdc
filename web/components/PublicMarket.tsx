"use client";

import { Star } from "lucide-react";
import { type closingMoves, periods, signedReturn } from "@/lib/market-moves";
import { dateLabel } from "@/lib/date-format";
import TradingViewWidget from "./TradingViewWidget";
import { PanelHeader } from "./ui";
import { INSTRUMENTS } from "@/lib/consensus/types";
import { CommunityLinks } from "./CommunityPanel";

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
  close?: ReturnType<typeof closingMoves>[number];
  theme: "dark" | "light";
  compact?: boolean;
  storageReady: boolean;
  isWatched: boolean;
  onWatch: () => void;
}) {
  const fund = INSTRUMENTS.find(id => id === symbol);
  return (
    <div className="view-stack">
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
        <TradingViewWidget kind="chart" symbol={symbol} theme={theme} lazy={compact} />
        {fund && <CommunityLinks instrument={fund} review={false} />}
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
