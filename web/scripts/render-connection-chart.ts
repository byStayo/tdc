import { RANGE_POLICY, sessionRangeSource } from "../lib/consensus/regular-session-range.ts";
import type { Consensus, FamilyReading, HistoryEntry, Signal, SignalStatus, Snapshot } from "../lib/consensus/types.ts";
import type { connectionProductStatus } from "./connection-product-status.ts";
import { connectionStyles } from "./connection-report-style.ts";

type Product = Awaited<ReturnType<typeof connectionProductStatus>>;

type View = Omit<Consensus, "families"> & {
  families: (FamilyReading & { contributors: { signal: string; score: number }[] })[];
};
type Reading = Pick<Signal, "id" | "status"> & { providerLabel: string | null };
type Provider = { label: string; signals: string[] };
const statusLabel: Record<SignalStatus, string> = {
  available: "Current", stale: "Stale", unavailable: "Unavailable", not_formed: "Awaiting confirmation",
};
const escape = (value: string | number) => String(value).replace(/[&<>"']/g,
  char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const percent = (fraction: number) => (fraction * 100).toFixed(1).replace(/\.0$/, "") + "%";
const score = (value: number) => Number(value.toFixed(6)).toString();
const dateFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", dateStyle: "medium", timeStyle: "long",
});
const stamp = (iso: string) => '<time datetime="' + escape(iso) + '">' + escape(dateFormat.format(Date.parse(iso))) + '</time>';
const label = (name: string) => name === "MARKET" ? "Market" : name;
const voteCount = (view: View) => view.families.filter(family => family.score !== null).length;
const voteOrder = (family: FamilyReading) => family.score !== null ? 0 : family.available ? 1 : 2;
const votersFirst = (a: FamilyReading, b: FamilyReading) => voteOrder(a) - voteOrder(b);
const fragment = (id: string) => "signal-" + encodeURIComponent(id);
function sourceLink(raw: string, title: string) {
  try {
    const url = new URL(raw);
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password)
      return '<a href="' + escape(url.href) + '" rel="noreferrer">' + escape(title) + '</a>';
  } catch { /* Some historical sources have no URL. */ }
  return escape(title);
}

function viewChart(view: View, byId: Map<string, Signal>, first: boolean) {
  const completeness = view.directionalCoverage === undefined ? "" : " · " + percent(view.directionalCoverage) + " directional coverage";
  const families = [...view.families].sort(votersFirst).map(family => {
    const count = family.available + "/" + family.expected;
    const contributors = family.contributors.map(c =>
      '<a href="#' + fragment(c.signal) + '">' + escape(byId.get(c.signal)!.title) + '</a> (' + score(c.score) + ')').join(" · ");
    return '<tr><th scope="row">' + escape(family.label) + '</th><td data-label="Observations"><meter min="0" max="' +
      family.expected + '" value="' + family.available + '" aria-label="' + escape(family.label + " current observations") + '"></meter> ' +
      count + '</td><td data-label="Family score">' + (family.score === null ? "No vote" : score(family.score)) +
      '</td><td data-label="Voting inputs">' + (contributors || "—") + '</td></tr>';
  }).join("");
  const reasons = view.reasons.map(reason => '<li>' + escape(reason) + '</li>').join("");
  return '<details class="view" id="' + view.instrument + '-' + view.horizon + '"' + (first ? ' open' : '') +
    '><summary><strong>' + label(view.instrument) + ' · ' + view.horizon + '</strong><span>' + voteCount(view) +
    '/' + view.families.length + ' voting families</span></summary><div class="body"><p><strong>' + escape(view.label) +
    '</strong> · ' + percent(view.coverage) + ' observation coverage' + completeness + '</p><p>Combined score ' +
    (view.score === null ? "unavailable" : score(view.score)) + ' · ' + view.bullish + ' bullish · ' + view.bearish +
    ' bearish · ' + view.neutral + ' neutral.</p>' +
    (reasons ? '<ul>' + reasons + '</ul>' : '') + '<table><thead><tr><th scope="col">Family</th><th scope="col">Current inputs</th>' +
    '<th scope="col">Score</th><th scope="col">Voting inputs</th></tr></thead><tbody>' + families + '</tbody></table></div></details>';
}

function signalCard(s: Signal, reading: Reading) {
  const fields = s.metrics.map(metric => '<tr><th scope="row">' + escape(metric.label) + '</th><td data-label="Value">' +
    escape(metric.value) + ' ' + escape(metric.unit) + '</td><td data-label="Observation">' + escape(metric.date) + '</td></tr>').join("");
  const series = s.series.map(p => escape(p.date) + '   ' + escape(p.value)).join("\n");
  const observed = s.source.observedAt ? escape(s.source.observedAt) : "Unavailable";
  const release = s.source.releasedAt ? ' · Released ' + escape(s.source.releasedAt) : "";
  const source = reading.providerLabel ? sourceLink(s.source.url, reading.providerLabel) : "No connected source";
  const peers = s.etfFlowPeers;
  const peerReading = peers ? '<p>Other ' + (peers.category === "Stocks" ? "stock" : "bond") + ' ETFs · ' +
    peers.creations + ' with inflows, ' + peers.redemptions + ' with outflows, ' + peers.flat + ' flat. ' +
    sourceLink(peers.url, "ETFIQ fund history") + '</p>' : '';
  // Fragment navigation to a descendant opens its native disclosure without a script.
  return '<details><summary><strong>' + escape(s.title) + '</strong><span class="' + escape(reading.status) + '">' +
    statusLabel[reading.status] + '</span></summary><div class="body" id="' + fragment(s.id) + '"><p>' + source + ' · ' + s.instruments.map(label).join(", ") +
    '</p><p>' + escape(s.summary) + '</p><p class="muted">Observed ' + observed + release + '</p>' +
    (s.source.attribution ? '<p>' + escape(s.source.attribution) + '</p>' : '') +
    peerReading + (s.limitation ? '<p>' + escape(s.limitation) + '</p>' : '') +
    (fields ? '<table><thead><tr><th scope="col">Measurement</th><th scope="col">Value</th><th scope="col">Observation</th></tr></thead><tbody>' +
      fields + '</tbody></table>' : '') +
    (series ? '<details class="history"><summary>' + s.series.length + ' dated values · ' + escape(s.unit) + '</summary><pre>' +
      series + '</pre></details>' : '') + '</div></details>';
}

function editionContext(snapshot: Snapshot) {
  const blocks: string[] = [];
  const ranges = snapshot.regularSessionRanges;
  if (ranges) {
    const bands = ["Lowest fifth", "Second fifth", "Middle fifth", "Fourth fifth", "Highest fifth"];
    const items = ranges.rows.map(row => {
      const source = sessionRangeSource(row);
      return '<li><strong>' + escape(row.fund) + '</strong> · ' + bands[row.closeFifth - 1] +
        ' on ' + escape(row.session) + ' · verified ' + stamp(row.verifiedAt) +
        (row.source ? ' · ' + sourceLink(source.url, source.name) : '') + '</li>';
    }).join("");
    const credit = ranges.method === RANGE_POLICY ? sourceLink(ranges.url, ranges.attribution) :
      "Regular-session calculations by The Daily Consensus.";
    blocks.push('<details open><summary><strong>Where each fund closed within its regular-session range</strong></summary>' +
      '<div class="body"><p>Each fifth spans 20% of the distance from the day’s low to its high. These positions supply daily price context.</p>' +
      '<ul>' + items + '</ul><p>' + credit + '</p></div></details>');
  }
  const options = snapshot.optionActivity;
  if (options) {
    const items = options.rows.map(row => '<li><strong>' + escape(row.symbol) + '</strong> · ' + (row.status === "observed"
      ? row.putPercent + '% puts by traded contract volume' : row.status === "unlisted" ? "No matching listed pair" : "Unavailable") + '</li>').join("");
    blocks.push('<details><summary><strong>Options volume by fund</strong></summary><div class="body"><p>One matched put and call at the same strike per fund. Session ' +
      escape(options.session) + ' · Expiry ' + escape(options.expiry) + '.</p><ul>' + items + '</ul><p>' +
      sourceLink(options.source, "Market History · OPRA volume") + '</p></div></details>');
  }
  if (snapshot.holdings?.length) {
    const items = snapshot.holdings.flatMap(filer => [filer.current, filer.previous].map(filing =>
      '<li>' + sourceLink(filing.url, filer.name + " · " + filing.period) + ' · ' + escape(filing.rowCount) + ' filing rows · filed ' +
      escape(filing.filedAt) + '</li>')).join("");
    blocks.push('<details><summary><strong>Institutional holdings</strong></summary><div class="body"><ul>' + items + '</ul></div></details>');
  }
  if (snapshot.catalysts?.length) {
    const items = snapshot.catalysts.map(event => '<li>' + escape(event.at) + ' · ' + sourceLink(event.url, event.title) +
      ' · ' + escape(event.source) + '</li>').join("");
    blocks.push('<details><summary><strong>Release and event calendar</strong><span>' + snapshot.catalysts.length +
      ' entries</span></summary><div class="body"><ul>' + items + '</ul></div></details>');
  }
  const news = snapshot.news;
  if (news) {
    const items = news.stories.map(story => '<li>' + sourceLink(story.url, story.title) + ' · ' + escape(story.domain) + '</li>').join("");
    blocks.push('<details><summary><strong>News coverage</strong><span>' + news.storyCount + ' stories across ' + news.publishers +
      ' publishers</span></summary><div class="body"><p>Source batch ' + stamp(news.batchAt) + ' · ' + news.rowsScanned +
      ' records scanned.</p><ul>' + items + '</ul><p>' + sourceLink(news.sourceUrl, "GDELT source batch") + '</p></div></details>');
  }
  return blocks.length ? '<section id="context"><h2>Other evidence in this edition</h2>' + blocks.join("") + '</section>' : "";
}

function currentProduct(product: Product, snapshot: Snapshot, readings: Reading[], views: View[], sources: Provider[]) {
  const market = views.find(v => v.instrument === "MARKET" && v.horizon === "daily")!;
  const active = readings.filter(r => r.status === "available");
  const social = active.filter(r => r.id === "social-x" || r.id === "social-instagram").length;
  const news = snapshot.news;
  const options = snapshot.optionActivity?.rows ?? [];
  const features = [
    ["Weekday publication", "Latest archived issue " + snapshot.issuedAt + ". The public health endpoint reports delivery."],
    ["Market and ETF reports", product.editorial.current + " of " + product.editorial.checked + " published briefs were current at evaluation."],
    ["Consensus", views.length + " fund and horizon combinations. " + voteCount(market) + " families voted on the market daily view."],
    ["Evidence panels", sources.length + " named source labels, " + readings.length + " signal records and " + product.measurements + " measurements."],
    ["News and catalysts", (news ? news.storyCount + " stories from " + news.publishers + " publishers" : "No news batch") + " and " + snapshot.catalysts.length + " calendar entries."],
    ["Holdings, orders and flows", (snapshot.holdings?.length ?? 0) + " holdings disclosures and " + active.filter(r => r.id.startsWith("etfiq-")).length + " current ETFIQ readings."],
    ["Historical model research", product.historicalStudies + " published historical comparisons with their held-out results."],
    ["Edition history", product.editions + " archived forecasts remain available as issued."],
    ["Settlement and replay", product.settledRecords + " settled archive records. Selecting the last forecast before entry gives " + product.selected + " outcomes for the current engine."],
    ["Social and newsletters", social + " of the two X and Instagram signal feeds supplied a current observation. Private reading lists and expired social samples supply no public vote."],
    ["ETF price and dividend checks", "Two historical price series and issuer distributions checked for all five funds. The table below shows the separate prospective gaps."],
    ["Prospective model validation", product.activeModels + " active models across " + product.candidates + " candidates. " + product.calls + " calls and " + product.abstentions + " abstentions in the selected outcomes."],
    ["Issuer releases", active.filter(r => r.id.startsWith("sec-issuer-guidance-")).length + " current SEC issuer guidance readings."],
    ["Editorial collection", product.editorial.citedSources + " distinct source URLs cited across the published market and fund briefs."],
    ["Listed options volume", options.filter(r => r.status === "observed").length + " of " + options.length + " tracked options rows supplied observed contract volume."],
  ];
  const grid = features.map(([name, result]) => '<tr><th scope="row">' + escape(name) + '</th><td data-label="Status">' +
    escape(result) + '</td></tr>').join("");
  const prices = product.price.funds.map(row => {
    const due = product.priceDueByInstrument[row.symbol];
    const values: [string, string | number][] = [["Daily", row.daily.passed + "/" + row.daily.checked],
      ["5-session", row.weekly.passed + "/" + row.weekly.checked], ["21-session", row.monthly.passed + "/" + row.monthly.checked],
      ["Dividends", row.dividends.passed + "/" + row.dividends.checked], ["Elapsed forecasts awaiting prices", due.daily + due.weekly + due.monthly]];
    return '<tr><th scope="row">' + row.symbol + '</th>' + values.map(([key, value]) =>
      '<td data-label="' + key + '">' + escape(value) + '</td>').join("") + '</tr>';
  }).join("");
  const outcomeRows = product.dailySessions.map(({ session, edition, funds }) => {
    const cells = funds.map(({ symbol, settled, call, eligibleInputs }) => {
      const status = settled ? 'Settled' : 'Price pending';
      const decision = call === 'withheld' ? 'Call withheld' : call === 'up' ? 'Called up' : 'Called down';
      return '<td data-label="' + symbol + '">' + status + ' · ' + decision +
        (eligibleInputs ? '' : ' · Inputs ineligible') + '</td>';
    }).join("");
    return '<tr><th scope="row">' + sourceLink('https://thedailyconsensus.com/consensus/' + encodeURIComponent(edition) + '.json', session) + '</th>' + cells + '</tr>';
  }).join("");
  const outcomeTable = outcomeRows ? '<h3 id="daily-outcomes">Recent daily outcomes</h3><p>Each date links to the last edition issued before the opening bell. A settled fund has a verified regular-session outcome. The call shown was recorded before trading began.</p>' +
    '<table><thead><tr><th scope="col">New York session</th>' + product.price.funds.map(fund =>
      '<th scope="col">' + fund.symbol + '</th>').join('') + '</tr></thead><tbody>' + outcomeRows + '</tbody></table>' : '';
  const horizons = views.filter(v => v.instrument === "MARKET");
  const familyRows = [...market.families].sort(votersFirst).map(family => {
    const cells = horizons.map(v => {
      const input = v.families.find(f => f.id === family.id)!;
      const status = input.score !== null ? '<span class="voting">Voted</span>' :
        input.available ? '<span class="context">Context only</span>' : '<span class="empty">No current data</span>';
      return '<td data-label="' + v.horizon + '">' + status + '</td>';
    }).join("");
    const studied = product.studyScope.filter(r => r.family === family.id).map(r=>r.instrument);
    return '<tr><th scope="row">' + escape(family.label) + '</th><td data-label="Current inputs">' + family.available + '/' +
      family.expected + '</td>' + cells + '<td data-label="ETFs in daily tests">' + (studied.length ? escape(studied.join(", ")) : '—') + '</td></tr>';
  }).join("");
  const checks = '<section id="product"><h2>Publication checks</h2><p>Issue inputs are dated at the cutoff. The model and settlement report was evaluated ' +
    stamp(product.asOf) + '.</p><table><thead><tr><th scope="col">Feature</th><th scope="col">Verified in the release</th></tr></thead><tbody>' + grid +
    '</tbody></table><h3>ETF price checks and outstanding outcomes</h3><p>The first four columns count passed checks across August 31 to October 1, 2026, before launch. The last column counts outstanding prices for real, elapsed forecasts.</p>' +
    '<table><thead><tr><th scope="col">ETF</th><th scope="col">Daily</th><th scope="col">5-session</th><th scope="col">21-session</th><th scope="col">Dividends</th><th scope="col">Elapsed forecasts awaiting prices</th></tr></thead><tbody>' +
    prices + '</tbody></table><p>' + product.completeDailyCohorts + ' input-eligible daily sessions have settled for all five ETFs. Across the archive, ' +
    product.due + ' elapsed targets await prices and ' + product.future + ' have future exits. ' + product.calendarMissing + ' await calendar coverage and ' +
    product.unaccounted + ' are unaccounted for.</p>' + outcomeTable + '</section>';
  const votes = '<section id="family-status"><h2>Which groups voted?</h2>' +
    '<p>Groups that cast a daily vote appear first. The others provide context or lack current data.</p>' +
    '<a class="scores" href="#MARKET-daily">See the daily scores <span aria-hidden="true">↓</span></a>' +
    '<table><thead><tr><th scope="col">Signal group</th><th scope="col">Current inputs</th>' +
    horizons.map(v => '<th scope="col">' + escape(v.horizon) + '</th>').join("") +
    '<th scope="col">ETFs in daily tests</th></tr></thead><tbody>' + familyRows + '</tbody></table>' +
    '<p class="muted">Each ETF test compares a recorded signal with the fund’s later return.</p></section>';
  return { votes, checks };
}

function voteSummary(view: View, hasVoteTable: boolean) {
  const votes = voteCount(view);
  const total = view.families.length;
  const context = view.families.filter(f => f.score === null && f.available > 0).length;
  const groups = [
    [votes, "voting", "voted"],
    [context, "context", "context only"],
    [total - context - votes, "empty", "no current data"],
  ] as const;
  const segments = groups.map(([count, kind]) => ('<i class="' + kind + '"></i>').repeat(count)).join("");
  const legend = groups.map(([count, kind, label]) =>
    '<li class="' + kind + '"><b>' + count + '</b> ' + label + '</li>').join("");
  // Only explain a threshold the published edition actually applied.
  const minimum = view.abstain && view.reasons.includes("Fewer than five independent families provide directional readings.")
    ? " A forecast needs at least 5 groups to vote." : "";
  const tally = votes === 0 ? "No group cast a vote." :
    votes === view.neutral ? (votes === 1 ? "The vote was neutral." : "All " + votes + " votes were neutral.") :
    view.bullish + " bullish, " + view.bearish + " bearish and " + view.neutral + " neutral.";
  return '<div class="outlook"><p class="eyebrow">Connection report · Daily market</p>' +
    '<h1><span>' + votes + '</span> of ' + total + ' ' + (total === 1 ? 'group' : 'groups') + ' voted</h1>' +
    '<p class="verdict"><strong>' + (view.abstain ? "No daily forecast" : escape(view.label)) + '.</strong> ' + tally + minimum + '</p>' +
    '<div class="segments" role="img" aria-label="' + votes + ' of ' + total + ' families vote on the daily market outlook">' +
    segments + '</div><ul class="key">' + legend + '</ul>' +
    (hasVoteTable && votes ? '<a class="action" href="#family-status">See who voted' :
      '<a class="action" href="#MARKET-daily">How the vote worked') + ' <span aria-hidden="true">↓</span></a></div>';
}

/** Archive views use only their original evidence. The optional current product inventory has a separate evaluation clock. */
export function renderConnectionChart(edition: HistoryEntry, snapshot: Snapshot, readings: Reading[], sources: Provider[], views: View[], product?: Product) {
  const byId = new Map(snapshot.signals.map(s => [s.id, s]));
  const current = readings.filter(s => s.status === "available").length;
  const market = views.find(v => v.instrument === "MARKET" && v.horizon === "daily")!;
  const archive = "https://thedailyconsensus.com/consensus/" + encodeURIComponent(edition.id) + ".json";
  const cards = readings.map(r => signalCard(byId.get(r.id)!, r)).join("");
  const context = editionContext(snapshot);
  const inventory = product && currentProduct(product, snapshot, readings, views, sources);
  const state = new Map(readings.map(r => [r.id, r.status]));
  const delivering = sources.filter(p => p.signals.some(id => state.get(id) === "available")).length;
  const countStatus = (status: SignalStatus) => readings.filter(r => r.status === status).length;
  const remainder = (["stale", "unavailable", "not_formed"] as const)
    .map(status => ({ count: countStatus(status), name: statusLabel[status].toLowerCase() }))
    .filter(item => item.count).map(item => item.count + " " + item.name).join(" · ");
  const share = readings.length ? Math.round(100 * current / readings.length) : 0;
  const sourceSummary =
    '<section class="coverage" aria-label="Source coverage"><h2>Source coverage</h2>' +
    '<div class="coverage-total"><span class="ring" aria-hidden="true" style="--share:' + share + '%"><b>' + share + '%</b></span>' +
    '<div><strong>' + current + ' of ' + readings.length + '</strong><span>' + (readings.length === 1 ? 'reading was' : 'readings were') + ' current</span>' +
    (remainder ? '<small>' + remainder + '</small>' : '') + '</div></div>' +
    '<p>' + delivering + ' of ' + sources.length + ' named sources had at least one current reading.</p>' +
    '<a href="#providers">Explore sources <span aria-hidden="true">→</span></a></section>';
  const providers = sources.map(p => {
    const active = p.signals.filter(id => state.get(id) === "available").length;
    const links = p.signals.map(id => '<li><a href="#' + fragment(id) + '">' + escape(byId.get(id)!.title) +
      '</a> · ' + statusLabel[state.get(id)!] + '</li>').join("");
    return '<li><details><summary><strong>' + escape(p.label) + '</strong><span>' + active + '/' + p.signals.length +
      ' current</span></summary><ul>' + links + '</ul></details></li>';
  }).join("");
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="description" content="Trace the published market outlook to each source, measurement and family vote, with dates and data availability.">' +
    (product ? '<link rel="canonical" href="https://thedailyconsensus.com/research/connections.html">' : '<meta name="robots" content="noindex">') +
    (product ? '<meta property="og:title" content="Connection report · The Daily Consensus"><meta property="og:url" content="https://thedailyconsensus.com/research/connections.html"><meta property="og:image" content="https://thedailyconsensus.com/share/connections"><meta property="og:type" content="website"><meta property="og:description" content="Follow the source, date and family vote for each published signal.">' +
      '<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="Connection report · The Daily Consensus"><meta name="twitter:image" content="https://thedailyconsensus.com/share/connections">' : '') +
    '<title>Connection report · The Daily Consensus</title><style>' + connectionStyles + '</style></head><body><header>' +
    '<div class="mast"><a class="brand" href="/" aria-label="The Daily Consensus, Today"><svg width="32" height="36" viewBox="0 0 32 36" aria-hidden="true"><path stroke="currentColor" stroke-width="3" d="M3 13v14M11 7v24M19 3v30M27 10v18"/></svg>' +
    '<span class="wordmark"><small>The Daily </small><strong>consensus<span>.</span></strong></span></a>' +
    '<nav class="jump" aria-label="Return from report"><a href="#sections"><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3h9M5 8h9M5 13h9M1 3h.5M1 8h.5M1 13h.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>Sections</a>' +
    '<a href="/">Today</a><a href="/research-desk">Research Desk</a><a href="/roadmap">Roadmap</a></nav></div></header><main>' +
    '<div class="lead">' + voteSummary(market, !!inventory) + sourceSummary + '</div>' +
    '<div class="dates"><span>Published ' + stamp(edition.issuedAt) + '</span><span>Data through ' + stamp(snapshot.cutoff) + '</span></div>' +
    '<nav id="sections" aria-label="Report sections">' + (product ? '<a href="#family-status">Group votes</a>' : '') +
    '<a href="#views">By market</a>' + (context ? '<a href="#context">Other evidence</a>' : '') +
    '<a href="#providers">Sources</a><a href="#signals">Measurements</a>' +
    (product ? (product.dailySessions.length ? '<a href="#daily-outcomes">Daily outcomes</a>' : '') + '<a href="#product">Checks</a>' : '') +
    '<a href="' + archive + '">Original data <span aria-hidden="true">↗</span></a></nav>' +
    (inventory?.votes ?? '') +
    '<section id="views"><h2>Votes by market</h2><p>Open a market and a time period to see the votes. Each group of signals is called a family. A score of zero is a neutral vote.</p>' +
    (market.directionalCoverage === undefined ? '' : '<p>For each instrument and horizon the rules average the eligible input scores within each family, then average the voting families using their weights. Observation coverage averages the share of current inputs in each family. The reasons below explain any withheld call.</p>') +
    views.map(view => viewChart(view, byId, view === market)).join("") + '</section>' + context + '<section id="providers"><h2>Sources</h2>' +
    '<p>Open a source to see what it reported. Select a reading to see its measurements and history.</p><ul class="providers">' + providers +
    '</ul></section><section id="signals"><h2>Measurements and source history</h2>' + cards + '</section>' +
    (inventory?.checks ?? '') + '</main><footer>' +
    sourceLink(archive, edition.id) + ' · ' + escape(edition.engineVersion) + ' · ' +
    sourceLink("https://thedailyconsensus.com/consensus/ATTRIBUTION.txt", "Source credits and licences") + '</footer></body></html>';
}
