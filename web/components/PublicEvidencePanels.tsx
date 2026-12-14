"use client";

import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ChevronRight, FileText, Search } from "lucide-react";
import type { Envelope, Filing, Positioning } from "@/lib/contracts";
import { INSTRUMENT_REPORTS } from "@/lib/instrument-reports";
import { contractsForSymbol, EDITORIAL_ISSUERS, hasRelatedContract } from "@/lib/public-normalization";
import newsletterReading from "@/lib/published-newsletter-reading.json";
import TradingViewWidget, { usesBroadMarketNews } from "./TradingViewWidget";
import {
  dateLabel,
  EmptyState,
  ExternalLink,
  Notice,
  number,
  PanelHeader,
  SourceNote,
  StatusBadge,
} from "./ui";

const issuerNames: Record<string, string> = { "320193": "Apple Inc.", "789019": "Microsoft Corp.", "2488": "Advanced Micro Devices, Inc.", "1045810": "NVIDIA Corp." };
const issuerName = (item: Filing) => issuerNames[String(Number(item.cik))] ?? item.company;
const issuerSymbol = (item: Filing) => EDITORIAL_ISSUERS.find(issuer => issuer.cik === item.cik)?.ticker;
function positioningCategories(item: Positioning) {
  return [
    { name: "Asset managers", long: item.assetManagerLong, short: item.assetManagerShort },
    { name: "Leveraged funds", long: item.leveragedLong, short: item.leveragedShort },
    { name: "Dealers / intermediaries", long: item.dealerLong, short: item.dealerShort },
  ].map(category => ({ ...category, net: category.long !== null && category.short !== null ? category.long - category.short : null }));
}

export function FilingsPanel({
  filings,
  loading,
  compact = false,
  onViewAll,
}: {
  filings?: Envelope<Filing[]>;
  loading: boolean;
  compact?: boolean;
  onViewAll?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [form, setForm] = useState("all");
  const needle = query.trim().replace(/^\$/, "").toLowerCase();
  const forms = [
    ...new Set(filings?.data.map((item) => item.form) ?? []),
  ].sort();
  const entries = useMemo(
    () =>
      (filings?.data ?? []).filter(
        (item) =>
          (form === "all" || item.form === form) &&
          [issuerName(item), issuerSymbol(item), item.company, item.form, item.description].join(" ")
            .toLowerCase()
            .includes(needle),
      ),
    [filings, needle, form],
  );
  const shown = compact ? entries.slice(0, 3) : entries;
  return (
    <section className="panel filings-panel">
      <PanelHeader eyebrow="PRIMARY SOURCES" title="From the official record">
        {compact && onViewAll ? (
          <button className="text-button" onClick={onViewAll}>
            All filings
            <ChevronRight size={14} />
          </button>
        ) : (
          <StatusBadge status={filings?.status} label={filings?.status==="ok" ? "Published" : undefined} />
        )}
      </PanelHeader>
      <p className="panel-intro">
        Company disclosures, directly from SEC EDGAR. Read the original document
        alongside the reporting period.
      </p>
      {!compact && (
        <div className="panel-toolbar">
          <label className="field-search">
            <Search size={15} />
            <span className="sr-only">Filter SEC filings</span>
            <input type="search" enterKeyHint="done" autoCorrect="off" autoComplete="off"
              onKeyDown={event=>{if(event.key==="Enter"&&!event.nativeEvent.isComposing) event.currentTarget.blur()}}
              placeholder="Company, ticker or filing"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <label className="select-field">
            <span className="sr-only">Filing form</span>
            <select
              value={form}
              onChange={(event) => setForm(event.target.value)}
            >
              <option value="all">All forms</option>
              {forms.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {!compact && (needle || form!=="all") && <div className="contract-matches" role="status">
        {shown.length} {shown.length===1 ? "filing" : "filings"}
        <button type="button" onClick={()=>{setQuery("");setForm("all")}}>Clear filters</button>
      </div>}
      {shown.length ? (
        <div className="filings-list">
          {shown.map((filing) => (
            <article className="filing-item" key={filing.id}>
              <span className="filing-form">
                <FileText size={15} />
                {filing.form}
              </span>
              <div className="filing-body">
                <h3>
                  <ExternalLink href={filing.url} title={filing.company}>
                    {issuerName(filing)}
                  </ExternalLink>
                </h3>
                <p>{filing.description || `${filing.form} filing`}</p>
                <div className="filing-dates">
                  <span>Filed {dateLabel(filing.filedAt)}</span>
                  {filing.reportDate && (
                    <span>Reporting period {dateLabel(filing.reportDate)}</span>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <EmptyState
          title={
            loading
              ? "Loading official filings"
              : query || form !== "all"
                ? "No matching filings"
                : "No filings available"
          }
          loading={loading}
        >
          {query || form !== "all"
            ? "Try another company, form or keyword."
            : (filings?.message ??
              "No verified filing documents have been returned for this view.")}
        </EmptyState>
      )}
      <SourceNote envelope={filings} />
      {!compact && (
        <Notice>
          Filing dates and reporting periods are different. Holdings disclosures
          describe reported historical positions; they do not reveal a manager’s
          current portfolio or trading intent.
        </Notice>
      )}
    </section>
  );
}

export function PositioningPanel({
  positioning,
  loading,
  initialFilter = "",
}: {
  positioning?: Envelope<Positioning[]>;
  loading: boolean;
  initialFilter?: string;
}) {
  const [query, setQuery] = useState(initialFilter);
  const needle = query.trim().replace(/^\$/, "").toLowerCase();
  const ticker = needle.toUpperCase();
  const rows = (positioning?.data ?? []).filter(item => {
    if (hasRelatedContract(ticker)) return contractsForSymbol(ticker).includes(item.contractCode);
    const fund = INSTRUMENT_REPORTS.find(report => report.contractCode === item.contractCode);
    return [item.market, item.contractCode, fund?.symbol, fund?.name].join(" ").toLowerCase().includes(needle);
  });
  return (
    <section className="panel positioning-panel">
      <PanelHeader
        eyebrow="CFTC · TRADERS IN FINANCIAL FUTURES"
        title="Positioning, in context"
      >
        <StatusBadge status={positioning?.status} label={positioning?.status==="ok" ? "Published" : undefined} />
      </PanelHeader>
      <p className="panel-intro">
        Compare reported futures positions by group. ETF searches show the related futures contract.
      </p>
      <div className="panel-toolbar">
        <label className="field-search">
          <Search size={15} />
          <span className="sr-only">Filter futures markets</span>
          <input
            type="search" placeholder="ETF, market or contract code"
            enterKeyHint="done" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off"
            onKeyDown={event=>{if(event.key==="Enter"&&!event.nativeEvent.isComposing) event.currentTarget.blur()}}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </div>
      {needle && <div className="contract-matches" role="status">
        {rows.length} {rows.length===1?"contract":"contracts"}
        <button type="button" onClick={()=>setQuery("")}>Show all</button>
      </div>}
      {rows.length ? (
        <div className="positioning-list">
          {rows.map((item) => (
            <article className="positioning-card" key={item.id}>
              <div className="positioning-heading">
                <div>
                  <h3>{item.market}</h3>
                  <p>
                    Report date · {dateLabel(item.reportDate)}
                    <span>Contract {item.contractCode}</span>
                  </p>
                </div>
                <div className="open-interest">
                  <span>Open interest</span>
                  <strong>{number(item.openInterest, 0)}</strong>
                  <small>contracts</small>
                </div>
              </div>
              <div
                className="table-scroll positioning-desktop"
                tabIndex={0}
                role="region"
                aria-label={`${item.market} positions by category`}
              >
                <table>
                  <caption className="sr-only">
                    Contract counts, reported {dateLabel(item.reportDate)}. Net
                    is long minus short.
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Reporting category</th>
                      <th scope="col" className="numeric">
                        Long
                      </th>
                      <th scope="col" className="numeric">
                        Short
                      </th>
                      <th scope="col" className="numeric">
                        Net
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {positioningCategories(item).map((category) => {
                      const net = category.net;
                      return (
                        <tr key={category.name}>
                          <th scope="row">{category.name}</th>
                          <td className="numeric">
                            {number(category.long, 0)}
                          </td>
                          <td className="numeric">
                            {number(category.short, 0)}
                          </td>
                          <td className="numeric">
                            {net !== null && net > 0 ? "+" : ""}
                            {number(net, 0)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="positioning-mobile">
                {positioningCategories(item).map(category => <div className="positioning-category" key={category.name}>
                  <h4>{category.name}</h4>
                  <dl>
                    <div><dt>Long</dt><dd>{number(category.long, 0)}</dd></div>
                    <div><dt>Short</dt><dd>{number(category.short, 0)}</dd></div>
                    <div><dt>Net</dt><dd>{category.net !== null && category.net > 0 ? "+" : ""}{number(category.net, 0)}</dd></div>
                  </dl>
                </div>)}
              </div>
              <p className="positioning-unit">
                Contract specification: {item.units}. Values are contract
                counts. Net = long − short. “—” means unavailable; a reported
                zero remains 0.
              </p>
            </article>
          ))}
        </div>
      ) : (
        <EmptyState
          title={
            loading
              ? "Loading CFTC positioning"
              : query
                ? "No matching futures markets"
                : "Positioning is unavailable"
          }
          loading={loading}
        >
          {query
            ? "Try an ETF like QQQ, a market name or a contract code."
            : (positioning?.message ??
              "No current CFTC records were returned. No positions are inferred.")}
        </EmptyState>
      )}
      <SourceNote envelope={positioning} />
      <Notice>
        These categories do not cover every participant or position type. A free
        public options-chain or dark-pool feed is not connected; CFTC futures
        reports are a separate source.
      </Notice>
    </section>
  );
}

export function PublicNews({
  symbol,
  theme,
  filings,
  loading,
}: {
  symbol: string;
  theme: "dark" | "light";
  filings?: Envelope<Filing[]>;
  loading: boolean;
}) {
  const broadNews = usesBroadMarketNews(symbol);
  const requested = useSearchParams().get("panel");
  const panels = [
    ...(newsletterReading.length ? [["reading","Reading"]] : []),
    ["filings","SEC filings"],
    ["headlines","Headlines"],
  ];
  const active = panels.find(([id])=>id===requested)?.[0] ?? (broadNews ? panels[0][0] : "headlines");
  function showPanel(id:string) {
    const url = new URL(window.location.href);
    url.searchParams.set("panel",id);
    window.history.replaceState(null,"",url);
  }
  return (
    <div className="view-stack">
      <div className="news-switch" role="group" aria-label="News and filings">
        {panels.map(([id,label])=><button key={id} type="button" aria-pressed={active===id}
          onClick={()=>showPanel(id)}>{label}</button>)}
      </div>
      {active==="reading" && (
        <section className="panel news-panel" aria-label="Newsletter reading">
          <PanelHeader eyebrow="BROAD MARKET" title="Newsletter reading" />
          <div className="news-list">
            {newsletterReading.map(item => (
              <article className="news-item" key={item.url}>
                <div className="news-item-body">
                  <div className="article-meta">
                    <span>{item.publisher}</span>
                    <time dateTime={item.publishedAt}>{dateLabel(item.publishedAt)}</time>
                    <span>{item.access}</span>
                  </div>
                  <h3><ExternalLink href={item.url}>{item.title}</ExternalLink></h3>
                  <p className="article-excerpt">{item.summary}</p>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
      {active==="filings" && <FilingsPanel filings={filings} loading={loading} />}
      {active==="headlines" && <section className="panel">
        <PanelHeader
          eyebrow="HOSTED BY TRADINGVIEW"
          title={
            broadNews
              ? "Broad-market headlines"
              : `${symbol} · Market headlines`
          }
        />
        <p className="panel-intro">
          {broadNews
            ? `For ${symbol}, TradingView shows headlines for the wider stock market.`
            : `Publisher headlines filtered for ${symbol} in a separate hosted view.`}{" "}
          These headlines do not enter the published outlook.
        </p>
        <TradingViewWidget
          kind="news"
          symbol={symbol}
          theme={theme}
          newsScope={broadNews ? "market" : "symbol"}
        />
      </section>}
    </div>
  );
}
