import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { Consensus, FamilyReading, HistoryEntry, Snapshot } from "../lib/consensus/types.ts";
import { RANGE_ATTRIBUTION, RANGE_POLICY, RANGE_POLICY_V2, RANGE_SOURCE } from "../lib/consensus/regular-session-range.ts";
import { renderConnectionChart } from "../scripts/render-connection-chart.ts";
import type { connectionProductStatus } from "../scripts/connection-product-status.ts";

type ConnectionView = Omit<Consensus, "families"> & {
  families: (FamilyReading & { contributors: { signal: string; score: number }[] })[];
};
function report(edition?: string): {
  views: ConnectionView[];
  signals: { id: string; providerLabel: string | null; status: string }[];
  byStatus: Record<string, number>;
  product?: Awaited<ReturnType<typeof connectionProductStatus>>;
} {
  const script = fileURLToPath(new URL("../scripts/report-connections.ts", import.meta.url));
  return JSON.parse(execFileSync(process.execPath, ["--experimental-strip-types", script, ...(edition ? [edition] : []), "--json"],
    { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 }));
}

test("traces neutral and scope-limited votes to the saved sources", () => {
  const result = report("2026-11-24T03-23-41-372Z");
  assert.equal(result.product, undefined);
  assert.equal(result.views.length, 18);
  assert.deepEqual(result.byStatus, { available: 104, stale: 12, unavailable: 16, not_formed: 0 });
  const tlt = result.views.find(view => view.instrument === "TLT" && view.horizon === "daily")!;
  assert.deepEqual(tlt.families.filter(family => family.score !== null).map(family => family.id), ["rates"]);
  const options = tlt.families.find(family => family.id === "options")!;
  assert.ok(options.available > 0);
  assert.deepEqual(options.contributors, []);
  const rates = tlt.families.find(family => family.id === "rates")!.contributors;
  assert.ok(rates.some(source => source.signal === "fred-DGS10" && source.score === 0));
  assert.ok(!rates.some(source => source.signal === "fred-DGS2"));
  assert.equal(result.signals.find(signal => signal.id === "off-exchange")!.providerLabel, null);
});

test("the current inventory accounts for elapsed and future outcomes and includes the independent five-fund price comparison", () => {
  const result = report();
  const product = result.product!;
  assert.equal(product.targets, product.settledRecords + product.due + product.future + product.calendarMissing + product.unaccounted);
  assert.equal(product.selected, product.calls + product.abstentions);
  assert.equal(product.price.funds.length, 5);
  assert.ok(product.dailySessions.length > 0 && product.dailySessions.length <= 3);
  for (const session of product.dailySessions) {
    assert.deepEqual(session.funds.map(f => f.symbol), ["SPY", "QQQ", "IWM", "DIA", "TLT"]);
    for (const fund of session.funds) {
      assert.deepEqual(Object.keys(fund).sort(), ["call", "eligibleInputs", "settled", "symbol"]);
      assert.ok(["up", "down", "withheld"].includes(fund.call));
    }
  }
  assert.ok(product.forwardFamilies.includes("institutions"));
  assert.equal(product.editorial.checked, 6);
  assert.ok(product.editorial.citedSources > 0);
  assert.ok(product.measurements > result.signals.length);
});

test("uses the archived engine on an issue that predates frozen forecast views", () => {
  const result = report("2026-11-03T06-28-30-460Z");
  assert.equal(result.signals.length, 52);
  const market = result.views.find(view => view.instrument === "MARKET" && view.horizon === "daily")!;
  assert.equal(market.directionalCoverage, undefined);
  const input = market.families.find(family => family.id === "rates")!.contributors.find(source => source.signal === "fred-DGS2");
  assert.ok(input && Math.abs(input.score - 0.25) < 1e-12);
});

test("the offline chart keeps original values, source clocks and the archived horizon scope", () => {
  const edition = { id: "2026-11-24T05-42-23-689Z", issuedAt: "2026-11-24T05:42:23.689Z",
    engineVersion: "fixture", sha256: "a".repeat(64) } satisfies HistoryEntry;
  const signal = { id: "one", title: "Supply <checked>", summary: "Bonds & funds", instruments: ["MARKET"], unit: "%",
    source: { url: "https://example.org/series", observedAt: "2026-11-20", releasedAt: "2026-11-23", attribution: "Original <credited> source" },
    limitation: "", metrics: [{ label: "Rate", value: 4.25, unit: "%", date: "2026-11-20" }],
    series: [{ date: "2026-11-19", value: 4.1 }] };
  const snapshot = { cutoff: edition.issuedAt, signals: [signal] } as Snapshot;
  const view = { instrument: "MARKET", horizon: "daily", label: "Monitoring", coverage: 1, reasons: [],
    neutral: 1, score: 0, bearish: 0, bullish: 0, agreement: null, abstain: true,
    families: [{ id: "rates", label: "Rates", expected: 1, available: 1, score: 0, weight: 1, status: "available",
      contributors: [{ signal: "one", score: 0 }] }] } satisfies ConnectionView;
  const html = renderConnectionChart(edition, snapshot, [{ id: "one", status: "available", providerLabel: "Example" }],
    [{ label: "Example", signals: ["one"] }], [view]);
  assert.match(html, /1 of 1 families vote/);
  assert.match(html, /<h1><span>1<\/span> of 1 group voted<\/h1>/);
  assert.match(html, /No daily forecast\.\s*<\/strong> The vote was neutral\./);
  assert.match(html, /1 of 1<\/strong><span>reading was current/);
  assert.doesNotMatch(html, /at least 5 groups/);
  assert.match(html, /<div class="body" id="signal-one">/);
  assert.doesNotMatch(html, /0 unavailable|id="family-status"|id="product"|href="#context"/);
  const incomplete = { ...view, reasons: ["Fewer than five independent families provide directional readings."], families: [
    ...view.families,
    { ...view.families[0], label: "Observed", score: null, contributors: [] },
    { ...view.families[0], label: "Missing", available: 0, score: null, contributors: [] },
  ] };
  const sampled = renderConnectionChart(edition, snapshot, [{ id:"one", status:"unavailable", providerLabel:null }], [], [incomplete]);
  assert.match(sampled, /<i class="voting"><\/i><i class="context"><\/i><i class="empty"><\/i>/);
  assert.match(sampled, /<b>1<\/b> context only/);
  assert.match(sampled, /<b>1<\/b> no current data/);
  assert.match(sampled, /A forecast needs at least 5 groups to vote\./);
  assert.match(sampled, /<b>0%<\/b>/);
  assert.match(sampled, /<small>1 unavailable<\/small>/);
  assert.doesNotMatch(sampled, /NaN|Infinity/);
  assert.match(html, /Supply &lt;checked&gt;/);
  assert.match(html, /Original &lt;credited&gt; source/);
  assert.match(html, /Bonds &amp; funds/);
  assert.match(html, /href="#signal-one"/);
  assert.match(html, /Observed 2026-11-20 · Released 2026-11-23/);
  assert.match(html, /2026-11-19   4.1/);
  assert.match(html, /4.25 %/);
  assert.doesNotMatch(html, /directional coverage|<script\b|<checked>/i);
  assert.match(html, /id="sections" aria-label="Report sections"/);
  assert.match(html, /class="jump"[^>]*><a href="#sections"><svg[^>]*aria-hidden="true".*?<\/svg>Sections<\/a>/);
  assert.match(html, /class="action" href="#MARKET-daily"/);
  const original = [...incomplete.families].reverse();
  const sorted = renderConnectionChart(edition, snapshot, [{ id:"one", status:"available", providerLabel:"Example" }],
    [{ label: "Example", signals:["one"] }], [{ ...incomplete, families: original }]);
  assert.ok(sorted.indexOf('scope="row">Rates<') < sorted.indexOf('scope="row">Observed<'));
  assert.ok(sorted.indexOf('scope="row">Observed<') < sorted.indexOf('scope="row">Missing<'));
  assert.deepEqual(original.map(f => f.label), ["Missing", "Observed", "Rates"]);
  snapshot.regularSessionRanges = { method: RANGE_POLICY, url: RANGE_SOURCE,
    attribution: RANGE_ATTRIBUTION, rows: [{ fund: "TLT", session: "2026-11-20", closeFifth: 4,
      observedAt: "2026-11-20T21:00:00.000Z", verifiedAt: edition.issuedAt, receiptSha256: "b".repeat(64) }] };
  const withRange = renderConnectionChart(edition, snapshot, [{ id: "one", status: "available", providerLabel: "Example" }], [], [view]);
  assert.match(withRange, /TLT<\/strong> · Fourth fifth on 2026-11-20/);
  assert.match(withRange, /1 of 1 families vote/);
  assert.doesNotMatch(html, /Where each fund closed/);
  const tlt = snapshot.regularSessionRanges.rows[0];
  snapshot.regularSessionRanges = { method: RANGE_POLICY_V2, rows: [
    { ...tlt, fund: "SPY", source: "firstrate", session: "2026-11-23", observedAt: "2026-11-23T21:00:00.000Z" },
    { ...tlt, source: "market-history" },
  ] };
  const mixed = renderConnectionChart(edition, snapshot, [{ id: "one", status: "available", providerLabel: "Example" }], [], [view]);
  assert.match(mixed, /SPY<\/strong> · Fourth fifth on 2026-11-23[^<]*(?:<time[^>]*>[^<]*<\/time>) · <a href="https:\/\/firstratedata.com\/i\/etf\/SPY"[^>]*>FirstRate Data/);
  assert.match(mixed, /TLT<\/strong> · Fourth fifth on 2026-11-20[^<]*(?:<time[^>]*>[^<]*<\/time>) · <a href="https:\/\/getmarkethistory.com[^"]+"[^>]*>Market History/);
  assert.match(mixed, /1 of 1 families vote/);
});
