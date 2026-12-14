import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deskSelection, deskUrl, sections, treasuryContext } from "../lib/desk.ts";
import { closingMoves, moveCaption, signedReturn } from "../lib/market-moves.ts";
import { packEdition, unpackEdition } from "../lib/edition-display.ts";
import { INSTRUMENT_REPORTS } from "../lib/instrument-reports.ts";
import { getPublishedInstrumentBrief } from "../lib/published-instrument-reports.ts";
import type { Snapshot, Signal } from "../lib/consensus/types.ts";

test("every research section and fund opens the requested view on direct entry", () => {
  for (const view of sections) for (const fund of INSTRUMENT_REPORTS) {
    const url = new URL(deskUrl(view, fund.symbol), "https://thedailyconsensus.com");
    const route = deskSelection(Object.fromEntries(url.searchParams));
    assert.equal(route?.view, view);
    assert.equal(route.symbol, fund.symbol);
    if (view === "reports") {
      assert.deepEqual(route.fund, fund);
      const report = getPublishedInstrumentBrief(route.symbol);
      assert.equal(report.symbol, route.symbol);
      assert.ok(report.data?.headline);
    }
  }
  assert.equal(deskSelection({ report: "qqq" })?.fund?.symbol, "QQQ");
  assert.equal(deskSelection({ report: "ABC" })?.fund, undefined);
  assert.equal(deskSelection({ report: "SPY!!!" }), null);
  assert.equal(deskSelection({ report: ["QQQ","SPY"] }), null);
  assert.equal(deskSelection({ section: "unpublished" }), null);
});

test("display compression round trips the entire frozen edition without altering the input", () => {
  const bytes = readFileSync("lib/consensus/current.json","utf8");
  const source: Snapshot = JSON.parse(bytes);
  const encoded = JSON.stringify(packEdition(source));
  assert.deepEqual(unpackEdition(JSON.parse(encoded)), JSON.parse(bytes));
  assert.deepEqual(source, JSON.parse(bytes));
  assert.ok(encoded.length < JSON.stringify(source).length);
});

test("the yield chart only uses ordered, matched official percent observations", () => {
  const row = { id: "fred-DGS10", status: "available", unit: "%",
    source: { observedAt: "2026-12-11", url: "https://home.treasury.gov/example" },
    series: [{ date: "2026-12-10", value: 4.93 }, { date: "2026-12-11", value: 4.88 }] } as Signal;
  assert.deepEqual(treasuryContext([row])[0].points, row.series);
  assert.equal(treasuryContext([{...row, unit: "bp"}]).length, 0);
  assert.equal(treasuryContext([{...row, status: "unavailable"}]).length, 0);
  for (const series of [[], row.series.slice(0,1), row.series.slice().reverse(), [row.series[1],row.series[1]],
      [{date:"2026-02-30",value:1},row.series[1]], [{date:"2026-12-10",value:NaN},row.series[1]]]) {
    assert.equal(treasuryContext([{ ...row, series }]).length, 0);
  }
});

test("repeated WordPress entries keep every URL and share the earliest identical publication", async () => {
  const { archiveEditions } = await import("../lib/archive-title.ts");
  const all = JSON.parse(readFileSync("lib/archive-content.json", "utf8")) as import("../lib/archive.ts").ArchiveArticle[];
  const grouped = archiveEditions(all);
  assert.deepEqual(grouped.flat().map(a => a.id).sort(), all.map(a => a.id).sort());
  assert.deepEqual(grouped.filter(group => group.length > 1).map(group => group.map(a => a.id)),
    [["wordpress-470", "wordpress-471"], ["wordpress-451", "wordpress-455", "wordpress-459"]]);
  const article = all[0];
  assert.equal(archiveEditions([article, { ...article, author: "Other" }, { ...article, blocks: [] }]).length, 3);
});

test("social previews are tied to a publication and ignore custom text", async () => {
  const { shareKey, publicationCard } = await import("../lib/share.ts");
  assert.equal(shareKey("/"), "morning");
  assert.equal(shareKey("/research-desk?section=watchlist"), "research-desk");
  assert.equal(shareKey("/research/wordpress-483"), "wordpress-483");
  const reports = INSTRUMENT_REPORTS.map(({ symbol }) => {
    const key = shareKey(deskUrl("reports", symbol));
    assert.equal(key, symbol);
    return publicationCard(key)?.title;
  });
  assert.ok(reports.every(Boolean));
  assert.equal(new Set(reports).size, reports.length);
  assert.equal(shareKey("/research-desk?report=UNKNOWN"), "research-desk");
  assert.equal(publicationCard("custom"), null);
});


function comparisonEdition(): Snapshot {
  return JSON.parse(readFileSync("public/consensus/2026-12-14T13-27-52-107Z.json", "utf8"));
}

test("close comparisons use the published sessions and the matching 20-session return", () => {
  const edition = comparisonEdition();
  const rows = closingMoves(unpackEdition(packEdition(edition)));
  assert.equal(rows.length, 5);
  assert.deepEqual(rows.find(r => r.symbol === "SPY")?.values, [0.3, -3.1, -6.8]);
  assert.equal(moveCaption(rows, "MARKET", 0)?.title, "QQQ rose 1.3%");
  assert.equal(moveCaption(rows, "MARKET", 1)?.title, "TLT rose 1.6%");
  assert.equal(moveCaption(rows, "MARKET", 2)?.title, "TLT rose 3.0%");
  assert.equal(moveCaption(rows, "SPY", 2)?.title, "SPY fell 6.8%");
  assert.equal(signedReturn(-0.4), "−0.4%");
  assert.equal(signedReturn(0), "0.0%");
  const tied = rows.map(row => ({...row, values: [0, 0, 0] as const}));
  assert.equal(moveCaption(tied, "MARKET", 0)?.title, "Funds at the close");
});

test("partial, mismatched or stale comparisons never invent a return", () => {
  const edition = comparisonEdition();
  assert.deepEqual(closingMoves({...edition, regularComparisons: []}), []);
  const truncated = closingMoves({...edition, signals: edition.signals.filter(s => s.id !== "regular-chart-QQQ")});
  assert.equal(truncated.length, 4);
  assert.equal(moveCaption(truncated, "QQQ", 0), null);
  const chart = edition.signals.find(s => s.id === "regular-chart-QQQ")!;
  chart.metrics[2].date = "2026-12-10";
  assert.deepEqual(closingMoves(edition), truncated);
  edition.regularComparisons![0].session = "2026-12-04";
  assert.deepEqual(closingMoves(edition), []);
});
