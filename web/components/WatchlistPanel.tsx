"use client";
import { useState, type FormEvent } from "react";
import ReaderInput from "./ReaderInput";
import MarketMark from "./MarketMark";
import Link from "./PublicationLink";
import { deskUrl } from "@/lib/desk";
import { ChevronRight, Plus, ShieldCheck, Trash2 } from "lucide-react";
import type { Quote } from "@/lib/contracts";
import { INSTRUMENT_REPORTS, instrumentReport } from "@/lib/instrument-reports";
import { EmptyState, Notice, number, PanelHeader, QuoteChange } from "./ui";

interface Props {
  publicMode?: boolean;
  storageReady: boolean;
  watchlist: string[];
  symbol: string;
  quotes: Quote[];
  watchlistInput: string;
  watchlistError: string;
  storageMessage: string;
  onInput: (value: string) => void;
  onAdd: (event: FormEvent<HTMLFormElement>) => void;
  onToggle: (symbol: string, at?:number) => void;
  onSelect: (symbol: string) => void;
}
export default function WatchlistPanel({
  publicMode = false,
  storageReady,
  watchlist,
  symbol,
  quotes,
  watchlistInput,
  watchlistError,
  storageMessage,
  onInput,
  onAdd,
  onToggle,
  onSelect,
}: Props) {
  const [removed, setRemoved] = useState<{ticker:string; at:number} | null>(null);
  const suggestions = INSTRUMENT_REPORTS.filter(item=>!watchlist.includes(item.symbol));
  const rows = [...watchlist];
  if (removed && !rows.includes(removed.ticker) && rows.length < 30) rows.splice(removed.at, 0, removed.ticker);
  return (
    <section className={publicMode ? "panel reader-watchlist" : "panel"}>
      {!publicMode && <PanelHeader eyebrow="YOUR RESEARCH UNIVERSE" title="My watchlist">
        <span className="count-badge">{watchlist.length} / 30</span>
      </PanelHeader>}
      <p className="panel-intro">
        {publicMode
          ? "Choose a fund or enter a ticker to keep its report or chart here. Saved in this browser."
          : "Choose a symbol to load its research workspace. Prices appear only when returned by the connected market source."}
      </p>
      <form className="watchlist-form" onSubmit={onAdd}>
        <label className="field-search">
          <Plus size={16} />
          <span className="sr-only">Symbol to add to watchlist</span>
          <ReaderInput
            value={watchlistInput}
            onValue={onInput}
            placeholder={publicMode ? "Name or ticker, e.g. QQQ" : "Symbol"}
            autoCapitalize="characters"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            maxLength={publicMode ? 48 : 16}
            aria-invalid={!!watchlistError}
            aria-describedby={watchlistError ? "watchlist-error" : undefined}
          />
        </label>
        <button className="button button-primary" type="submit" disabled={!storageReady} aria-label={publicMode ? "Add symbol" : undefined}>
          {publicMode ? "Add" : "Add symbol"}
        </button>
      </form>
      {watchlistError && (
        <p className="field-error" role="alert" id="watchlist-error">
          {watchlistError}
        </p>
      )}
      {storageMessage && <Notice>{storageMessage}</Notice>}
      {publicMode && watchlist.length > 0 && <p className="watchlist-count" role="status">{watchlist.length} of 30 tickers</p>}
      {rows.length ? (
        <div className="watchlist-table">
          {rows.map((item) => {
            if (!watchlist.includes(item) && removed) return <div key={item} className="watchlist-undo" role="status">
              {item} removed
              <button type="button" onClick={()=>{onToggle(item,removed.at);setRemoved(null)}}>Undo</button>
            </div>;
            const quote = quotes.find((row) => row.symbol === item);
            const fund = instrumentReport(item);
            return (
              <div
                className={`watchlist-table-row ${item === symbol ? "selected" : ""}`}
                key={item}
              >
                <button
                  className="watchlist-symbol-button"
                  onClick={() => {
                    onSelect(item);
                  }}
                >
                  {publicMode && fund ? <MarketMark symbol={fund.symbol}/> :
                    <span className="ticker-mark" aria-hidden="true">{item}</span>}
                  <span>
                    <strong>{item}</strong>
                    <small>{publicMode ? fund ? fund.name + " · ETF report" : "Check chart availability" : quote?.name ?? "Open market research"}</small>
                  </span>
                </button>
                {publicMode && fund && <Link prefetchOnIntent className="watchlist-chart" href={deskUrl("market",item)}
                  aria-label={"Open "+item+" chart"}>Chart <ChevronRight size={15} aria-hidden="true"/></Link>}
                {publicMode ? (
                  <ChevronRight size={16} className="muted" />
                ) : (
                  <div className="watchlist-price">
                    <strong>{quote ? `$${number(quote.close)}` : "—"}</strong>
                    {quote ? (
                      <QuoteChange quote={quote} />
                    ) : (
                      <span>Load to view</span>
                    )}
                  </div>
                )}
                <button
                  className="icon-button remove-watch"
                  aria-label={`Remove ${item} from watchlist`}
                  onClick={() => {
                    if (publicMode) setRemoved({ticker:item,at:watchlist.indexOf(item)});
                    onToggle(item);
                  }}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            );
          })}
        </div>
      ) : !publicMode && (
        <EmptyState title="Make space for what matters">
          Add your first ticker to start a personal research watchlist.
        </EmptyState>
      )}
      {publicMode && suggestions.length > 0 && watchlist.length < 30 &&
        <div className="watchlist-suggestions">
          <h2>ETFs with reports</h2>
          {suggestions.map(fund=><button key={fund.symbol} type="button" disabled={!storageReady}
            onClick={()=>{setRemoved(null);onInput("");onToggle(fund.symbol)}}>
            <MarketMark symbol={fund.symbol}/><span className="sr-only">Add </span>
            <strong>{fund.symbol}</strong>{" "}<span>{fund.name}</span>
            <span className="sr-only"> to watchlist</span><Plus size={18} aria-hidden="true"/>
          </button>)}
        </div>}
      {!publicMode && <p className="local-storage-note">
        <ShieldCheck size={13} />
        Saved in this browser. No account or trade execution is required.
      </p>}
    </section>
  );
}
