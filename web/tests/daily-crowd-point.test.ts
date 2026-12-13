import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { gzipSync } from "node:zlib";
import { collectMarketCalendars, type PublicDocument } from "../lib/consensus/calendars.ts";
import { retainCrowdCalendar, verifyCrowdDailyInput } from "../lib/consensus/daily-crowd-original.ts";
import { crowdDailyInput } from "../lib/consensus/daily-crowd-point.ts";
import { FED_ODDS, FOMC_URL, ODDS_CITATIONS } from "../lib/consensus/event-odds.ts";
import { ODDS_ENDPOINT, verifiedOdds } from "../lib/consensus/event-odds-source.ts";
import { collectNyFedStockOutlook, NYFED_SCE_INDEX } from "../lib/consensus/nyfed-stock-outlook.ts";
import { RETAIL_ROOT } from "../lib/consensus/prospective-retail.ts";
import { retailAuctionSignal } from "../lib/consensus/treasury-retail.ts";
import { INSTRUMENTS, type Signal, type Snapshot } from "../lib/consensus/types.ts";
import { durableJSON } from "../lib/publication-storage.ts";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const doc = (text: string, retrievedAt: string): PublicDocument => ({ text, retrievedAt, sha256: hash(text) });
const issue = (signals: Signal[], cutoff: string, catalysts: Snapshot["catalysts"] = []): Snapshot => ({
  schemaVersion: 1, id: cutoff.replace(/[:.]/g,"-"), engineVersion: "consensus-rules-2.0.0",
  issuedAt: cutoff, cutoff, origin: "prospective", signals, catalysts,
  sourcesAttempted: signals.length, collectionErrors: [],
});
async function sandbox(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "daily-crowd-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

const fedPrior = "2026-12-11", fedOpen = "2026-12-14T14:30:00.000Z";
const fedPoint = (s: Snapshot) => crowdDailyInput("events", s, "SPY", fedPrior, fedOpen);
async function fedEdition(cut = 0.18, hike = 0.05, missingSide = false, projections = false) {
  const receivedAt = "2026-12-12T19:00:00.000Z";
  const official = doc('2027 FOMC Meetings<div class="fomc-meeting__month">January</div>' +
    '<div class="fomc-meeting__date">26-27' + (projections ? "*" : "") + '</div>', "2026-12-12T18:00:00.000Z");
  const { signals, catalysts } = await collectMarketCalendars(async url => {
    if (url !== FOMC_URL) throw Error("Unrelated calendar");
    return official;
  });
  const series = ["2026-12-10", fedPrior].flatMap((day,i) => Object.entries({
    HOLD: i ? 0.65 : 0.73, "CUT-25": i ? cut : 0.13, "HIKE-25": i ? hike : 0.1,
  }).map(([outcome,probability]) => ({ venue: "kalshi", source: "live", day, outcome, probability })));
  if (missingSide) series.pop();
  const raw = JSON.stringify({
    source: "PredictionMarketsPicks.com — Free to use with attribution", toolUrl: ODDS_CITATIONS[FED_ODDS],
    attribution: "Link back to " + ODDS_CITATIONS[FED_ODDS], basis: "per_meeting", basisNote: "KXFEDDECISION",
    meeting: { date: "2027-01-27", decision: null }, venueLabels: { kalshi: "Kalshi" },
    coverage: { rows: series.length }, outcomes: ["HOLD","CUT-25","HIKE-25"], series,
  });
  const receipt = { url: ODDS_ENDPOINT[FED_ODDS], serverDate: new Date(receivedAt).toUTCString(),
    attribution: "PredictionMarketsPicks.com - " + ODDS_CITATIONS[FED_ODDS], receivedAt, raw, sha256: hash(raw) };
  const signal = verifiedOdds(FED_ODDS, receipt);
  const snapshot = issue([signal, signals.find(s => s.id === "fomc-calendar")!], receivedAt, catalysts);
  return { snapshot, signal, receipt, official };
}

test("the same next meeting and six live quotes yield a signed spread for the first open only", async () => {
  const { snapshot } = await fedEdition();
  for (const scope of INSTRUMENTS) {
    assert.deepEqual(crowdDailyInput("events", snapshot, scope, fedPrior, fedOpen), {
      sourceDate: fedPrior, observedThrough: snapshot.cutoff, anchor: FED_ODDS,
      inputs: [FED_ODDS, "fomc-calendar"], candidate: 1,
    });
  }
  assert.equal(fedPoint((await fedEdition(0.11,0.15)).snapshot)?.candidate, -1);
  assert.equal(fedPoint((await fedEdition(0.15,0.12)).snapshot)?.candidate, 0);
  const incomplete = await fedEdition(0.18,0.05,true);
  assert.equal(incomplete.signal.eventOdds?.method, "pmp-fed-decision-v1");
  assert.equal(fedPoint(incomplete.snapshot), null);
  assert.equal(crowdDailyInput("events", snapshot, "SPY", fedPrior, "2026-12-15T14:30:00.000Z"), null);
  assert.equal(fedPoint({ ...snapshot, issuedAt: fedOpen }), null);
  assert.equal(crowdDailyInput("events", snapshot, "MARKET", fedPrior, "2026-12-14T14:29:59.999Z"), null);
});

test("no ambiguous event, missing provenance, stale or altered side can become a direction", async () => {
  const { snapshot } = await fedEdition();
  for (const mutate of [
    (s: Snapshot) => { s.signals[0].source.sha256 = null; },
    (s: Snapshot) => { s.signals[0].source.usage = ""; },
    (s: Snapshot) => { s.signals[1].source.sha256 = null; },
    (s: Snapshot) => { s.signals[0].metrics[6].value = 0; },
    (s: Snapshot) => { s.signals[0].metrics[4].date = fedPrior; },
    (s: Snapshot) => { s.signals[0].scores.daily = 0; },
    (s: Snapshot) => { s.signals[0].instruments = ["TLT"]; },
    (s: Snapshot) => { s.signals[0].source.retrievedAt = "2026-12-11T22:00:00.000Z"; },
    (s: Snapshot) => { s.signals[0].source.retrievedAt = "2026-12-12T19:00:00.001Z"; },
    (s: Snapshot) => { s.signals[1].source.observedAt = s.signals[1].source.retrievedAt = "2026-12-10T21:00:00.000Z"; },
    (s: Snapshot) => { s.catalysts[0].at = "2026-12-14"; },
    (s: Snapshot) => { s.catalysts.push(s.catalysts[0]); },
    (s: Snapshot) => { s.signals.push(s.signals[1]); },
    (s: Snapshot) => { s.signals.push({ ...s.signals[0], id: "duplicate-fed" }); },
    (s: Snapshot) => { Object.assign(s.signals[0].eventOdds!, { priorHike: null }); },
    (s: Snapshot) => { Object.assign(s.signals[0].eventOdds!, { previousDay: "2026-12-09" }); },
  ]) {
    const copy = structuredClone(snapshot);
    mutate(copy);
    assert.equal(fedPoint(copy), null);
  }
});

test("event replay binds both the PMP receipt and the exact calendar acquisition without a refetch", async t => {
  const root = await sandbox(t);
  const { snapshot, signal, receipt, official } = await fedEdition();
  const verify = () => verifyCrowdDailyInput(root, "events", snapshot);
  await assert.rejects(verify, /private original/);
  const p = join(root, ".consensus/private-event-odds-v1", signal.source.sha256 + ".json");
  await durableJSON(p, receipt);
  await retainCrowdCalendar(root, FOMC_URL, { ...official, retrievedAt: "2026-12-12T17:59:59.999Z" });
  await assert.rejects(verify, /FOMC calendar original/);
  await assert.rejects(retainCrowdCalendar(root, FOMC_URL, { ...official, text: official.text + " " }), /acquisition/);
  await Promise.all([1,2].map(() => retainCrowdCalendar(root, FOMC_URL, official)));
  await verify();
  const dir = join(root, ".consensus/private-daily-crowd/fomc-v1");
  const files = await readdir(dir);
  assert.equal(files.length, 2);
  for (const file of files) assert.equal((await stat(join(dir, file))).mode & 0o077, 0);
  const wrong = doc(official.text.replace("26-27","27-28"), official.retrievedAt);
  await retainCrowdCalendar(root, FOMC_URL, wrong);
  snapshot.signals[1].source.sha256 = wrong.sha256;
  await assert.rejects(verify, /recorded official calendar/);
  snapshot.signals[1].source.sha256 = official.sha256;
  await durableJSON(p, { ...receipt, raw: receipt.raw + " " });
  await assert.rejects(verify, /original changed/);
});

test("the exact economic projections label also requires the calendar's original star", async t => {
  const root = await sandbox(t);
  const { snapshot, signal, receipt, official } = await fedEdition(0.18,0.05,false,true);
  assert.equal(snapshot.catalysts[0].title, "FOMC meeting concludes · economic projections");
  assert.equal(fedPoint(snapshot)?.candidate, 1);
  await durableJSON(join(root, ".consensus/private-event-odds-v1", signal.source.sha256 + ".json"), receipt);
  await retainCrowdCalendar(root, FOMC_URL, official);
  await verifyCrowdDailyInput(root, "events", snapshot, "TLT");
  snapshot.catalysts[0].title = "FOMC meeting concludes";
  await assert.rejects(verifyCrowdDailyInput(root, "events", snapshot), /recorded official calendar/);
  for (const title of ["FOMC meeting concludes · projections", "FOMC meeting concludes · economic projections ",
    "FOMC meeting concludes · economic projections revised", "FOMC meeting concludes *"]) {
    snapshot.catalysts[0].title = title;
    assert.equal(fedPoint(snapshot), null);
  }
});

const surveyDay = "2026-12-07", surveyOpen = "2026-12-08T14:30:00.000Z";
const surveyPoint = (s: Snapshot) => crowdDailyInput("retail", s, "MARKET", surveyDay, surveyOpen);
async function survey(current: boolean, { change = "rose by 1.3 percentage points", hour = "11:00",
  day = current ? surveyDay : "2026-11-09", value = 41.3 } = {}) {
  const month = current ? "December" : "November";
  const retrievedAt = day + "T17:00:00.000Z";
  const url = "https://www.newyorkfed.org/newsevents/news/research/2026/" + day.replaceAll("-", "");
  const calendarUrl = "https://www.newyorkfed.org/research/calendars/i-" + (current ? "dec" : "nov") + "26.html";
  const index = doc('<a href="' + url + '">Survey</a>', retrievedAt);
  const release = doc('<div class="ts-contact-info">' + month + " " + Number(day.slice(8)) + ", 2026</div>" +
    "Findings from the " + (current ? "November" : "October") + " 2026 survey" +
    "<li>The mean perceived probability that U.S. stock prices will be higher 12 months from now " +
    (current ? change + " to " + value : "rose by 0.4 percentage points to 40.0") + "%.</li>", retrievedAt);
  const calendar = doc('<td class="ts-data-table-head">' + month + " 2026</td><td>" + day.slice(8) +
    " Survey of Consumer Expectations (" + hour + ")</td>", retrievedAt);
  const signal = await collectNyFedStockOutlook(async address => address === NYFED_SCE_INDEX ? index : release, retrievedAt);
  const original = (url: string, { text, sha256, retrievedAt }: PublicDocument) =>
    ({ url, retrievedAt, sha256, gzip: gzipSync(text).toString("base64") });
  const receipt = { version: 1, index: original(NYFED_SCE_INDEX,index), release: original(url,release),
    calendar: original(calendarUrl,calendar), sealedAt: retrievedAt };
  const snapshot = issue([signal], "2026-12-08T13:00:00.000Z");
  const save = (root: string, name = "first") =>
    durableJSON(join(root, RETAIL_ROOT, "native", current ? "2026-11" : "2026-10", name + ".json"), receipt);
  return { snapshot, signal, save };
}

test("only a reported SCE shift on the first opening reaches the equity market and its four funds", async () => {
  const { snapshot, signal } = await survey(true);
  for (const scope of INSTRUMENTS.filter(s => s !== "TLT")) {
    assert.deepEqual(crowdDailyInput("retail", snapshot, scope, surveyDay, surveyOpen), {
      sourceDate: surveyDay, observedThrough: signal.source.retrievedAt,
      anchor: signal.id, inputs: [signal.id], candidate: 1,
    });
  }
  assert.equal(crowdDailyInput("retail", snapshot, "TLT", surveyDay, surveyOpen), null);
  assert.equal(surveyPoint((await survey(true, { change: "fell by 1.2 percentage points" })).snapshot)?.candidate, -1);
  assert.equal(surveyPoint((await survey(true, { change: "moved" })).snapshot), null);
  const next = issue([signal], "2026-12-09T13:00:00.000Z");
  assert.equal(crowdDailyInput("retail", next, "IWM", "2026-12-08", "2026-12-09T14:30:00.000Z"), null);
  signal.source.retrievedAt = "2026-12-07T14:30:00.000Z";
  assert.equal(surveyPoint(snapshot), null);
});

test("SCE replay needs consecutive first releases, independent clocks and the original stated change", async t => {
  const root = await sandbox(t);
  const current = await survey(true), prior = await survey(false);
  const verify = () => verifyCrowdDailyInput(root, "retail", current.snapshot);
  await current.save(root);
  await assert.rejects(verify, /both first SCE/);
  await prior.save(root);
  await verify();
  await assert.rejects(verifyCrowdDailyInput(root, "retail", current.snapshot, "TLT"), /No eligible/);
  const early = await survey(true, { hour: "09:30" });
  await early.save(root);
  await assert.rejects(verify, /both first SCE/);
  const tiny = await survey(true, { change: "rose by 0.00000000000001 percentage points", value: 40 });
  await tiny.save(root);
  await assert.rejects(verifyCrowdDailyInput(root, "retail", tiny.snapshot), /consecutive original levels/);
  const other = await survey(true, { change: "rose by 0.2 percentage points" });
  await other.save(root);
  await assert.rejects(verifyCrowdDailyInput(root, "retail", other.snapshot), /consecutive original levels/);
  await current.save(root, current.signal.source.sha256!);
  await assert.rejects(verify, /does not state/);
});

const bondPoint = (s: Snapshot) => crowdDailyInput("retail", s, "TLT", "2026-12-10", "2026-12-11T14:30:00.000Z");
function bond(latest: number) {
  const rows = (dates: string[], values: number[]) => dates.map((date,i) => ({ date: "2026-" + date, value: values[i] }));
  const cutoff = "2026-12-11T13:00:00.000Z";
  const signal = retailAuctionSignal({
    bonds: rows(["03-12","06-11","09-10","12-10"], [2.23,3.33,4.4,latest]),
    notes: rows(["03-11","06-10","09-09","12-09"], [1.41,1.51,1.63,1.71]),
    retrievedAt: "2026-12-10T19:30:00.000Z", sha256: hash("synthetic auction panel"),
  }, cutoff);
  return issue([signal], cutoff);
}

test("Treasury retail awards compare matched changes in hundredths of a basis point for TLT only", async t => {
  const root = await sandbox(t), snapshot = bond(3.54);
  const [s] = snapshot.signals;
  assert.deepEqual(bondPoint(snapshot), {
    sourceDate: "2026-12-10", observedThrough: s.source.retrievedAt,
    anchor: s.id, inputs: [s.id], candidate: 1,
  });
  assert.equal(bondPoint(bond(3.53))?.candidate, 0);
  assert.equal(bondPoint(bond(3.52))?.candidate, -1);
  await assert.rejects(verifyCrowdDailyInput(root, "retail", snapshot), /matching originals/);
  assert.equal(crowdDailyInput("retail", snapshot, "SPY", "2026-12-10", "2026-12-11T14:30:00.000Z"), null);
  assert.equal(crowdDailyInput("retail", issue([s], "2026-12-12T20:00:00.000Z"), "TLT", fedPrior, fedOpen), null);
  const early = bond(3.54);
  early.signals[0].source.retrievedAt = "2026-12-10T17:59:59.999Z";
  assert.equal(bondPoint(early), null);
  s.metrics[1].value = 99;
  assert.equal(bondPoint(snapshot), null);
  const wrongQuarter = bond(3.54);
  wrongQuarter.signals[0].metrics[4].date = "2026-04-08";
  assert.equal(bondPoint(wrongQuarter), null);
});

test("a same-day survey and bond auction keep independent scope and original checks", async t => {
  const root = await sandbox(t), snapshot = bond(3.52);
  const current = await survey(true, { day: "2026-12-10" });
  await (await survey(false)).save(root);
  await current.save(root);
  snapshot.signals.push(current.signal);
  assert.equal(bondPoint(snapshot)?.candidate, -1);
  assert.equal(crowdDailyInput("retail", snapshot, "SPY", "2026-12-10", "2026-12-11T14:30:00.000Z")?.candidate, 1);
  await verifyCrowdDailyInput(root, "retail", snapshot, "SPY");
  await assert.rejects(verifyCrowdDailyInput(root, "retail", snapshot, "TLT"), /matching originals/);
  await assert.rejects(verifyCrowdDailyInput(root, "retail", snapshot), /matching originals/);
});
