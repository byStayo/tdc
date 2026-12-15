"use client";

import { Star } from "lucide-react";
import TradingViewWidget from "./TradingViewWidget";
import { PanelHeader } from "./ui";
import { INSTRUMENTS } from "@/lib/consensus/types";
import { CommunityLinks } from "./CommunityPanel";

export default function PublicMarket({
  symbol,
  theme,
  compact = false,
  storageReady,
  isWatched,
  onWatch,
}: {
  symbol: string;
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
