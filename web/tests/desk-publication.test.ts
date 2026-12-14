import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deskSelection, deskUrl, sections, treasuryContext } from "../lib/desk.ts";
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
