import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { editorialDailyInput } from "../lib/consensus/daily-editorial-point.ts";
import { verifyEditorialDailyInput } from "../lib/consensus/daily-editorial-original.ts";
import {dailyRuleStatus} from "../lib/consensus/daily-rule-status.ts";
import { analystSignals, EQUITY_FUNDS, newsSignal, newsWindow } from "../lib/consensus/etf-evidence.ts";
import { analystPath, articlePath } from "../lib/consensus/etf-evidence-reader.ts";
import { loadEtfEvidence } from "../lib/consensus/etf-evidence-source.ts";
import type { Instrument, Signal, Snapshot } from "../lib/consensus/types.ts";

const at = "2026-12-14T13:25:00.000Z", prior = "2026-12-11", open = "2026-12-14T14:30:00.000Z";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const hash = { retrievedAt: at, sha256: sha("batch") };
const funds = [...EQUITY_FUNDS, "TLT"] as const;
const issue = (signals: Signal[], cutoff = at): Snapshot => ({
  id: cutoff.replace(/[:.]/g, "-"), schemaVersion: 1, origin: "prospective", engineVersion: "2.0",
  issuedAt: cutoff, cutoff, signals, sourcesAttempted: signals.length, catalysts: [], collectionErrors: [],
});

function news(tones = [-100, 0.1, 0.1, 0.1, -100]) {
  return funds.map((fund, i) => newsSignal(fund,
    { stories: 8, dates: 3, sites: 3, siteDays: 6, tone: tones[i] },
    { retrievedAt: `2026-12-14T13:0${i}:00.000Z`, sha256: sha(fund) }, at));
}
function ratings(intervals = [[10,15], [30,35], [50,55], [70,75]], cutoff = at) {
  return analystSignals(EQUITY_FUNDS.map((fund,i) => ({
    fund, composition: "2026-12-04", low: intervals[i][0], high: intervals[i][1], coveredTenth: 9,
  })), cutoff, { ...hash, retrievedAt: cutoff }, cutoff);
}
const point = (signals: Signal[], scope: Instrument = "SPY") =>
  editorialDailyInput("news", issue(signals), scope, prior, open);
const rating = (signals: Signal[], scope: Instrument = "QQQ") =>
  editorialDailyInput("analysts", issue(signals), scope, prior, open);

test("news uses each published fund sign once, requires four equities for MARKET and isolates TLT", () => {
  const signals = news();
  const before = structuredClone(signals);
  assert.deepEqual(funds.map(f => point(signals, f)?.candidate), [-1, 1, 1, 1, -1]);
  assert.deepEqual(point(signals.slice().reverse(), "MARKET"), {
    anchor: "daily-news-equity-breadth", sourceDate: prior,
    inputs: ["etf-news-tone-spy", "etf-news-tone-qqq", "etf-news-tone-iwm", "etf-news-tone-dia"],
    observedThrough: "2026-12-14T13:03:00.000Z", candidate: 1,
  });
  assert.deepEqual(point([signals[4]], "TLT"), {
    anchor: "etf-news-tone-tlt", sourceDate: prior, inputs: ["etf-news-tone-tlt"],
    observedThrough: "2026-12-14T13:04:00.000Z", candidate: -1,
  });
  assert.equal(point(signals.slice(0, 4), "MARKET")?.candidate, 1);
  assert.equal(point(signals.slice(1), "MARKET"), null);
  assert.equal(point(news([1, -99, 1, -99, 1]), "MARKET")?.candidate, 0);
  assert.equal(point(news([0, 1, 1, 1, 1]))?.candidate, 0);
  assert.deepEqual(signals, before);
});

test("news needs a complete dated fund sample and does not substitute broad, stale, duplicated or malformed data", () => {
  const [row] = news();
  assert.equal(point([]), null);
  assert.equal(point([row, row]), null);
  const edits: ((s: Signal) => void)[] = [
    s => { s.id = "gdelt-finance-news"; }, s => { s.family = "social"; },
    s => { s.instruments = ["QQQ"]; }, s => { s.instruments.push("MARKET"); },
    s => { s.source.name = "unrelated"; }, s => { s.source.url = "https://sentisense.ai/docs/api/etfs/"; },
    s => { s.source.sha256 = null; }, s => { s.source.sha256 = "abc"; },
    s => { s.source.observedAt = "2026-12-10"; }, s => { s.source.retrievedAt = "2026-12-13T23:50:00.000Z"; },
    s => { s.source.retrievedAt = "2026-12-14T13:25:00.001Z"; }, s => { s.source.releasedAt = at; },
    s => { s.collectionNote = "carried forward"; }, s => { s.status = "stale"; },
    s => { s.scores.daily = 0; }, s => { s.series = []; }, s => { s.series[0].value = NaN; },
    s => { s.series[0].value = 0.09; }, s => { s.series[0].value = 101; },
    s => { s.metrics[0].value = 5; }, s => { s.metrics[1].value = 2; }, s => { s.metrics[2].value = 2; },
    s => { s.metrics[3].value = 10; }, s => { s.metrics[0].date = "2026-12-10"; },
    s => { s.metrics[1].unit = "articles"; }, s => { s.metrics.pop(); },
  ];
  for (const edit of edits) {
    const changed = structuredClone(row);
    edit(changed);
    assert.equal(point([changed]), null, String(edit));
  }
});

test("the exchange window allows Friday news for Monday exactly once and bars stale or late issues", () => {
  const sunday = "2026-12-13T13:00:00.000Z";
  const weekend = issue([newsSignal("SPY", { stories: 8, dates: 4, sites: 3, siteDays: 6, tone: 1 },
    { ...hash, retrievedAt: sunday }, sunday)], sunday);
  assert.equal(editorialDailyInput("news", weekend, "SPY", prior, open)?.sourceDate, prior);
  assert.equal(editorialDailyInput("news", weekend, "SPY", "2026-12-14", "2026-12-15T14:30:00.000Z"), null);
  assert.equal(editorialDailyInput("news", weekend, "SPY", prior, "2026-12-15T14:30:00.000Z"), null);
  const current = issue(news());
  for (const target of ["2026-12-14T14:29:59.999Z", "2026-12-14T14:30:00.001Z", "unknown"])
    assert.equal(editorialDailyInput("news", current, "SPY", prior, target), null);
  for (const issuedAt of [open, "2026-12-14T13:24:59.999Z"])
    assert.equal(editorialDailyInput("news", { ...current, issuedAt }, "SPY", prior, open), null);
  assert.equal(editorialDailyInput("news", current, "SPY", "2026-12-10", open), null);
});

test("ratings use the target fund and its three simultaneous peers, never TLT or a constant MARKET ranking", () => {
  const rows = ratings();
  assert.deepEqual(EQUITY_FUNDS.map(f => rating(rows, f)?.candidate), [-1, -1, 1, 1]);
  assert.deepEqual(rating(rows.slice().reverse()), {
    sourceDate: "2026-12-14", observedThrough: at, anchor: "etf-analyst-range-qqq",
    inputs: ["etf-analyst-range-qqq", "etf-analyst-range-spy", "etf-analyst-range-iwm", "etf-analyst-range-dia"],
    candidate: -1,
  });
  // Even four disjoint relative bands give two signs of each kind. A constant tie is no market input.
  assert.equal(rating(rows, "MARKET"), null);
  assert.equal(rating(rows, "TLT"), null);
  for (const high of [50, 51]) {
    const partial = ratings([[10,15], [35,high], [50,55], [70,75]]);
    assert.equal(rating(partial, "QQQ"), null);
    assert.equal(rating(partial, "IWM"), null);
    assert.equal(rating(partial, "DIA")?.candidate, 1);
  }
});

test("the owner can distinguish a verified overlap from a wrong-day, missing or inconsistent peer",()=>{
  const inspect=(rows:Signal[])=>dailyRuleStatus({...issue(rows),engineVersion:"consensus-rules-2.0.0"})
    .find(row=>row.scope==="QQQ" && row.rule==="fund-ratings")!;
  for(const edge of [50,51]){
    const rows=ratings([[10,15], [35,edge], [50,55], [70,75]]);
    const overlap=inspect(rows);
    assert.equal(overlap.state,"review");
    assert.match(overlap.reason,/no direction/);
    assert.equal(inspect(rows.slice(0,3)).state,"missing");
    const bad=structuredClone(rows);
    bad[0].metrics[2].value++;
    assert.doesNotMatch(inspect(bad).reason,/no direction/);
    bad[0].collectionNote="retained";
    assert.match(inspect(bad).reason,/retained/);
    assert.equal(inspect(ratings(undefined,"2026-12-13T13:00:00.000Z")).state,"calendar");
  }
});

test("ratings reject a prior-day calculation, inconsistent batch or a changed peer, including rounded bounds", () => {
  const sunday = "2026-12-13T13:00:00.000Z";
  assert.equal(editorialDailyInput("analysts", issue(ratings(undefined, sunday), sunday), "SPY", prior, open), null);
  assert.equal(rating(ratings().slice(0,3)), null);
  const edits: ((s: Signal) => void)[] = [
    s => { s.source.sha256 = sha("other"); }, s => { s.source.retrievedAt = "2026-12-14T13:20:00.000Z"; },
    s => { s.source.observedAt = "2026-12-14T13:24:59.000Z"; }, s => { s.instruments = ["TLT"]; },
    s => { s.metrics[0].value = 15.5; }, s => { s.metrics[1].value = 9; }, s => { s.metrics[2].value++; },
    s => { s.metrics[3].value--; }, s => { s.metrics[4].value = 40; },
    s => { s.metrics[4].date = "2026-11-29"; }, s => { s.metrics[4].date = "2026-12-15"; },
    s => { s.series[0].value++; }, s => { s.metrics[1].label = "other"; },
  ];
  for (const edit of edits) {
    const rows = ratings();
    edit(rows[0]);
    assert.equal(rating(rows), null, String(edit));
  }
});

test("offline replay needs the selected family's immutable pages and never repairs missing deliveries", async () => {
  const root = await mkdtemp(join(tmpdir(), "daily-editorial-"));
  try {
    const folder = join(root, ".consensus/private-sentisense/etf-evidence-v1");
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const save = async (name: string, path: string, value: unknown) => {
      const text = JSON.stringify(value);
      await writeFile(join(folder, name + ".json"), JSON.stringify({ text, path, sha256: sha(text), retrievedAt: at }),
        { mode: 0o600, flag: "wx" });
    };
    await save("directory-2026-12-14", "etfs", [
      ["SPY", "3", "SPDR", "SPDR S&P 500 ETF Trust"], ["QQQ", "22", "Invesco", "Invesco QQQ Trust"],
      ["IWM", "17", "iShares", "iShares Russell 2000 ETF"], ["DIA", "4", "SPDR", "SPDR Dow Jones Industrial Average ETF Trust"],
      ["TLT", "21", "iShares", "iShares 20+ Year Treasury Bond ETF"],
    ].map(([ticker,id,issuer,name]) => ({ ticker, name, issuer, kbEntityId: "kb/etf/" + id, assetClass: ticker === "TLT" ? "Bond" : "Equity" })));
    for (const date of newsWindow(at)) {
      const documents = ["finance.yahoo.com", "nasdaq.com", "ft.com"].map((host,i) => ({
        url: "https://" + host + "/synthetic/" + date, source: "NEWS", id: sha(date + host), sourceName: host,
        averageSentiment: "NEUTRAL", reliability: 0, published: Date.parse(date + "T20:00Z") / 1000,
        sentiment: [{ ticker: "SPY", name: null, entityId: "kb/etf/3", entityType: "ETF", sentiment: i ? "POSITIVE" : "NEGATIVE" }],
      }));
      await save("news-" + date + "-SPY", articlePath("SPY", date),
        { searchTicker: "SPY", startDate: date, endDate: date, source: "NEWS", documents, totalCount: documents.length });
    }
    for (const [i,ticker] of EQUITY_FUNDS.entries()) {
      const buy = 0.95 - i * 0.1;
      await save("ratings-2026-12-14-" + ticker, analystPath(ticker), { isPreview: false, previewReason: null, data: {
        ticker, asOfDate: prior, computedAt: Date.parse(at) / 1000 - i * 60,
        coverage: { holdingsCount: 100, holdingsCovered: 99, weightCovered: 99, partial: false, totalKnownHoldings: 100 },
        topContributors: Array.from({ length: 10 }, (_,j) => ({
          ticker: "TEST" + j, consensusLabel: "BUY", weightPct: 1, upsidePercent: 8, contributionPp: 8 / 99,
        })),
        weightedConsensus: { consensusLabel: "BUY", totalAnalysts: 100, upsidePercent: 8, distribution: { BUY: buy, HOLD: 1 - buy } },
      }});
    }
    const rows = await loadEtfEvidence(root, at), snapshot = issue(rows);
    assert.equal(rows.length, 5);
    assert.equal(point(rows)?.candidate, 1);
    assert.equal(rating(rows)?.candidate, 1);
    await verifyEditorialDailyInput(root, "news", snapshot);
    await verifyEditorialDailyInput(root, "analysts", snapshot);
    await assert.rejects(verifyEditorialDailyInput(root, "news", issue([])));
    await assert.rejects(verifyEditorialDailyInput(root, "analysts", issue(rows.slice(1,4))));
    await assert.rejects(verifyEditorialDailyInput(root, "news", issue(news())));
    await unlink(join(folder, "news-" + prior + "-SPY.json"));
    await assert.rejects(verifyEditorialDailyInput(root, "news", snapshot));
    await verifyEditorialDailyInput(root, "analysts", snapshot);
    await unlink(join(folder, "ratings-2026-12-14-IWM.json"));
    await assert.rejects(verifyEditorialDailyInput(root, "analysts", snapshot));
    assert.equal((await readdir(folder)).length, 8);
  } finally { await rm(root, { recursive: true, force: true }); }
});
