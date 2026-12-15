import { test } from "node:test";
import assert from "node:assert/strict";
import { readerIndex, searchReader, lookupTicker, positioningUrl } from "../lib/reader-search.ts";
import { INSTRUMENT_REPORTS } from "../lib/instrument-reports.ts";
import { EDITORIAL_ISSUERS } from "../lib/public-normalization.ts";
import { deskSelection } from "../lib/desk.ts";

const all = readerIndex([["/research/example", "Inside the semiconductor industry","Archive · Mar 2, 2024"]]);
const first = (query:string) => searchReader(query,all)[0]?.href;

test("recognizable fund names work on the desk, in search and on the watchlist", () => {
  for (const [name,symbol] of [["S&P 500","SPY"],["SP500","SPY"],["Nasdaq 100","QQQ"],["Nasdaq-100","QQQ"],
    ["Russell 2000","IWM"],["Dow Jones","DIA"],["Long Treasuries","TLT"],["Long-term Treasury fund","TLT"],
    ["S&P 500 fund","SPY"],["Nasdaq-100 ETF","QQQ"],["Dow Jones fund","DIA"],["Russell 2000 fund","IWM"]]) {
    assert.equal(lookupTicker(name),symbol);
    assert.equal(first(name),first(symbol));
    assert.equal(first(name+" chart"),first(symbol+" chart"));
  }
  assert.equal(lookupTicker("$DOW"),"DOW");
  assert.equal(first("$DOW"),"/research-desk?section=market&symbol=DOW");
  assert.equal(first("chart $Dow"),first("$DOW"));
  assert.equal(first("$DOW chart"),first("$DOW"));
  assert.equal(first("$DOW filings"),undefined);
  assert.equal(first("$APPLE"),"/research-desk?section=market&symbol=APPLE");
  assert.equal(lookupTicker("DOW"),"DOW");
  assert.equal(lookupTicker("100"),"100");
  assert.equal(lookupTicker("SP500000"),"SP500000");
});

test("report, chart, positioning and signals keep the requested fund", () => {
  assert.equal(searchReader("",all).length,1+INSTRUMENT_REPORTS.length);
  for (const {symbol} of INSTRUMENT_REPORTS) {
    assert.equal(first("$"+symbol),"/research-desk?report="+symbol);
    assert.equal(first(symbol+" signals"),"/?view=signals&scope="+symbol);
    for (const [query,view] of [["chart","market"],["positioning","positioning"]]) {
      const url = new URL(first(symbol.toLowerCase()+" "+query),"https://thedailyconsensus.com");
      const route = deskSelection(Object.fromEntries(url.searchParams));
      assert.equal(route?.symbol,symbol);
      assert.equal(route?.view,view);
    }
    const results=searchReader(symbol,all);
    assert.equal(results.length,new Set(results.map(x=>x.href)).size);
  }
  assert.equal(first("positioning"),"/research-desk?section=positioning");
  assert.equal(first("SPY positioning"),positioningUrl("SPY"));
  assert.match(positioningUrl("SPY"),/&symbol=SPY$/);
});

test("covered companies offer their own chart, filings and news", () => {
  const names: Record<string,string>={AAPL:"Apple",MSFT:"Microsoft",NVDA:"NVIDIA",WMT:"Walmart"};
  for (const {ticker} of EDITORIAL_ISSUERS) {
    const name=names[ticker]??ticker;
    assert.equal(first(name+" SEC filings"),"/research-desk?section=news&symbol="+ticker+"&panel=filings");
    assert.equal(first("$"+ticker+" filings"),first(name+" filings"));
    assert.equal(first(ticker+" news"),"/research-desk?section=news&symbol="+ticker+"&panel=headlines");
    assert.equal(first(ticker),"/research-desk?section=market&symbol="+ticker);
    assert.equal(lookupTicker(" "+name.toLowerCase()+" "),ticker);
  }
  assert.equal(first("AAPL positioning"),undefined);
  assert.equal(first("QQQ filings"),undefined);
  assert.equal(lookupTicker("$APPLE"),"APPLE");
  assert.equal(lookupTicker("$brk.b"),"BRK.B");
});

test("topics find the right pages and invalid searches never manufacture links", () => {
  assert.equal(first("yield curve"),"/research-desk");
  assert.equal(first("Treasury yields"),"/research-desk");
  assert.equal(first("chart"),"/research-desk?section=market");
  assert.equal(first("SEC filings"),"/research-desk?section=news&panel=filings");
  assert.equal(first("semiconductor 2024"),"/research/example");
  assert.equal(first("$BRK.B"),"/research-desk?section=market&symbol=BRK.B");
  assert.equal(first("BRK.B chart"),first("$BRK.B"));
  assert.equal(first("chart $TSLA"),first("$TSLA"));
  assert.equal(first("Nasdaq 100 chart"),first("QQQ chart"));
  assert.equal(first("chart $QQQ"),first("QQQ chart"));
  assert.equal(first("SEC filings $MSFT"),first("Microsoft filings"));
  assert.equal(first("chart %00"),undefined);
  assert.equal(first("ordinary phrase chart"),undefined);
  assert.equal(first("  $AAA+++  "),undefined);
  assert.equal(first("nonexistent phrase"),undefined);
  assert.equal(first("MSFT&panel=reading"),undefined);
});
