"use client";

import { useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import ReaderInput, { ReaderSelect } from "./ReaderInput";
import { lookupTicker } from "@/lib/reader-search";
import ReaderChoice from "./ReaderChoice";
import MarketMark from "./MarketMark";
import { TraderGroups } from "./StoryGuide";
import { ChevronDown, ChevronRight, Search } from "lucide-react";
import type { Envelope, Filing, Positioning } from "@/lib/contracts";
import { INSTRUMENT_REPORTS } from "@/lib/instrument-reports";
import { contractsForSymbol, hasRelatedContract } from "@/lib/public-normalization";
import newsletterReading from "@/lib/published-newsletter-reading.json";
import { FilingsPanel, type FilingFilter } from "./FilingsPanel";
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

function positioningCategories(item: Positioning, firstColumn = "2") {
  const categories = [
    { name: "Asset managers", long: item.assetManagerLong, short: item.assetManagerShort },
    { name: "Leveraged funds", long: item.leveragedLong, short: item.leveragedShort },
    { name: "Dealers / intermediaries", long: item.dealerLong, short: item.dealerShort },
  ].map(category => ({ ...category, net: category.long !== null && category.short !== null ? category.long - category.short : null }));
  // On a phone, lead with the group that the reader was comparing.
  // Column 5 is open interest, already shown above the group breakdown.
  if (firstColumn === "3" || firstColumn === "4") {
    categories.unshift(...categories.splice(Number(firstColumn)-2,1));
  }
  return categories;
}

function relatedSymbol(code: string) {
  const fund = INSTRUMENT_REPORTS.find(report => report.contractCode === code);
  return fund?.symbol ?? (contractsForSymbol("IEF").includes(code) ? "IEF" : code);
}

function marketName(item: Positioning) {
  const report = INSTRUMENT_REPORTS.find(fund=>fund.contractCode===item.contractCode);
  if (report?.symbol==="TLT") return "Treasury bond";
  if (contractsForSymbol("IEF").includes(item.contractCode)) return "10-year Treasury note";
  return report?.name ?? item.market.split(" - ")[0];
}

// Keep unlike contracts on the same scale. A bar can extend from the
// midpoint to an edge only if the net equals the market's open interest.
function ContractBalance({ net, open }: {net:number|null; open:number|null}) {
  const share = net == null || !open || Math.abs(net) > open ? null : net / open;
  return <span className="contract-net" data-side={net ? net < 0 ? "sell" : "buy" : undefined}>
    {net!==null && net>0 ? "+" : ""}{number(net,0)}
    {share!==null && <i aria-hidden="true"><span style={{width:Math.abs(share)*50+"%"}}/></i>}
  </span>;
}

function ContractComparison({rows, onSelect, group, setGroup}: {
  rows: Positioning[]; onSelect: (symbol:string)=>void; group:string; setGroup:(value:string)=>void;
}) {
  const oneDate = rows.every(item=>item.reportDate===rows[0].reportDate);
  return <div className="contract-comparison" data-column={group}>
    <label className="contract-picker">Compare
      <ReaderSelect value={group} onValue={setGroup}>
        <option value="2">Asset managers</option>
        <option value="3">Leveraged funds</option>
        <option value="4">Dealers</option>
        <option value="5">Open interest</option>
      </ReaderSelect>
    </label>
    <table>
      <caption>
        <strong>Contracts{oneDate && " · "+dateLabel(rows[0].reportDate)}</strong>
        <span className="contract-sell">← Sell (short)</span>
        <span className="contract-buy">Buy (long) →</span>
        <span className="contract-hint">Select a market to see both counts.</span>
      </caption>
      <thead><tr>
        <th scope="col">Futures market</th>
        <th scope="col">Asset managers</th>
        <th scope="col">Leveraged funds</th>
        <th scope="col">Dealers</th>
        <th scope="col">Open interest</th>
      </tr></thead>
      <tbody>{rows.map(item=>{
        const ticker = relatedSymbol(item.contractCode);
        const fund = INSTRUMENT_REPORTS.find(report=>report.symbol===ticker);
        return <tr key={item.id}>
          <th scope="row"><ReaderChoice onClick={()=>onSelect(ticker)}>
            {fund ? <MarketMark symbol={fund.symbol}/> : ticker==="IEF" ? <MarketMark symbol="IEF"/> : null}
            <span>{marketName(item)}<small>
              {ticker === item.contractCode ? "Contract " + ticker : "Related ETF · " + ticker}
              {!oneDate && " · "+dateLabel(item.reportDate)}
            </small></span>
            <span className="sr-only">Show long and short positions</span>
            <ChevronRight size={15} aria-hidden="true"/>
          </ReaderChoice></th>
          {positioningCategories(item).map(({net,name})=><td key={name}><ContractBalance net={net} open={item.openInterest}/></td>)}
          <td>{number(item.openInterest,0)}</td>
        </tr>;
      })}</tbody>
    </table>
    <p>Each group’s net is its buy contracts minus its sell contracts. The bar shows that gap as a share of all open contracts in the market. Open interest is the total still open. Contract sizes vary. A dash means no data.</p>
    <details className="story-help"><summary>Who are these groups? <ChevronDown size={15} aria-hidden="true"/></summary><TraderGroups/></details>
  </div>;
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
  const specified = useSearchParams().has("symbol");
  const [query, setQuery] = useState(specified ? initialFilter : "");
  const [group,setGroup] = useState("2");
  const field = useRef<HTMLInputElement>(null);
  function selectMarket(ticker: string) {
    setQuery(ticker);
    if (window.matchMedia("(pointer:fine)").matches) field.current?.focus({preventScroll:true});
    else field.current?.blur();
    field.current?.scrollIntoView({block:"nearest"});
  }
  const needle = query.trim().replace(/^\$/, "").toLowerCase();
  const ticker = lookupTicker(query);
  const rows = (positioning?.data ?? []).filter(item => {
    if (hasRelatedContract(ticker)) return contractsForSymbol(ticker).includes(item.contractCode);
    const fund = INSTRUMENT_REPORTS.find(report => report.contractCode === item.contractCode);
    if (query.trim().startsWith("$") && needle) return false;
    return [marketName(item),item.market,item.contractCode,fund?.symbol,fund?.name].join(" ").toLowerCase().includes(needle);
  });
  return (
    <section className="panel positioning-panel">
      <PanelHeader
        eyebrow="CFTC · FINANCIAL FUTURES"
        title="Futures by market"
      >
        <StatusBadge status={positioning?.status} label={positioning?.status==="ok" ? "Published" : undefined} />
      </PanelHeader>
      <p className="panel-intro">
        Compare the buy side (long) and sell side (short) for each group. Search by fund to find its related futures market.
      </p>
      <div className="panel-toolbar">
        <label className="field-search">
          <Search size={15} />
          <span className="sr-only">Filter futures markets</span>
          <ReaderInput
            type="search" placeholder="Fund, market or code" inputRef={field}
            enterKeyHint="done" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off"
            onKeyDown={event=>{if(event.key==="Enter"&&!event.nativeEvent.isComposing) event.currentTarget.blur()}}
            value={query}
            onValue={setQuery}
          />
        </label>
      </div>
      {needle && <div className="contract-matches" role="status">
        {rows.length} {rows.length===1?"market":"markets"}
        <ReaderChoice onClick={()=>selectMarket("")}>Show all</ReaderChoice>
      </div>}
      {rows.length > 1 && <ContractComparison rows={rows} onSelect={selectMarket} group={group} setGroup={setGroup}/>}
      {rows.length ? (
        <div className="positioning-list">
          {rows.map((item) => (
            <article className="positioning-card" key={item.id}>
              <div className="positioning-heading">
                <div>
                  <h3>{marketName(item)}</h3>
                  <p className="exchange-name">{item.market}</p>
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
                {positioningCategories(item,group).map(category => <div className="positioning-category" key={category.name}>
                  <h4>{category.name}</h4>
                  <dl>
                    <div><dt>Buy (long)</dt><dd>{number(category.long, 0)}</dd></div>
                    <div><dt>Sell (short)</dt><dd>{number(category.short, 0)}</dd></div>
                    <div><dt>Net</dt><dd><ContractBalance net={category.net} open={item.openInterest}/></dd></div>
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
      <SourceNote envelope={positioning && { ...positioning, coverage: "Weekly financial futures report" }} />
      <Notice>
        These three groups cover part of the futures market. ETF labels help you
        find a related contract. The figures exclude ETF holdings, options and dark-pool trades.
      </Notice>
    </section>
  );
}

export function PublicNews({
  symbol,
  theme,
  filings,
  loading,
  tickerSearch,
}: {
  symbol: string;
  theme: "dark" | "light";
  filings?: Envelope<Filing[]>;
  loading: boolean;
  tickerSearch: ReactNode;
}) {
  const broadNews = usesBroadMarketNews(symbol);
  const [filter, setFilter] = useState<FilingFilter>({ query: broadNews ? "" : symbol, form: "all" });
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
        {panels.map(([id,label])=><ReaderChoice key={id} aria-pressed={active===id}
          onClick={()=>showPanel(id)}>{label}</ReaderChoice>)}
      </div>
      {active!=="filings" && tickerSearch}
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
      {active==="filings" && <FilingsPanel filings={filings} loading={loading} filter={filter} onFilter={setFilter} />}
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
