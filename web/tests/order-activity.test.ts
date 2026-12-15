import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { collectEtfiqRetailOrders } from "../lib/consensus/order-activity.ts";
import test from "node:test";
import { collectSnapshot } from "../lib/consensus/collector.ts";
import { freezeConsensus } from "../lib/consensus/as-issued.ts";
import { observationDigest, validateSnapshot } from "../lib/consensus/history.ts";

const tickers = ["SPY", "QQQ", "IWM", "DIA", "TLT"];
const secPage = "https://www.sec.gov/data-research/sec-markets-data/marketstructuredata-security";
const secFile = "/files/opa/data/market-structure/metrics-individual-security/individual_security_2026_q2.zip";
const retail = (ticker: string, vintage: string, wrongTicker = false) => JSON.stringify({
  url: `https://etfiq.com/funds/${ticker.toLowerCase()}/trading/`,
  section: "funds",
  as_of: vintage === "2026-11-16" ? "Nov 16, 2026" : "Nov 17, 2026",
  publisher: { name: "ETFIQ", url: "https://etfiq.com" },
  license: "https://etfiq.com/license/",
  truncated: false,
  structured_data: [{ "@type": "Dataset", name: `${ticker} trading costs and liquidity`,
    url: `https://etfiq.com/funds/${ticker.toLowerCase()}/trading/`, dateModified: vintage }],
  content: `Issuer close $777.33.\n ${wrongTicker ? "OTHER" : ticker} ranked 2nd of 4,083 ETFs by retail order activity in Sep 2026, an ETFIQ estimate. It drew 4.21% of the market-order dollars in 4 retail brokers’ reports. Retail activity ranking \n`,
});

function archive(duplicate = false) {
  const header = "Date,Security,Ticker,LitVol('000),OrderVol('000),Cancels,LitTrades,HiddenVol('000),TradeVolForHidden('000),OddLotVol('000),TradeVolForOddLots('000)";
  const rows = tickers.flatMap(symbol => [
    `20260629,ETF,${symbol},15,1000,360,12,18,600,30,750`,
    `20260630,ETF,${symbol},20,1000,480,12,30,600,60,750`,
  ]);
  if (duplicate) rows.push(rows[0]);
  return execFileSync("python3", ["-c", `
from zipfile import ZipFile
from io import BytesIO
import sys
buffer = BytesIO()
with ZipFile(buffer, 'w') as archive:
    archive.writestr('q2_2026_all.csv', sys.stdin.read())
    archive.writestr('README.txt', 'Synthetic fixture using the SEC MIDAS quarterly column names.')
sys.stdout.buffer.write(buffer.getvalue())
`], { input: [header, ...rows].join("\n") });
}

function sources({ vintage = "2026-11-16", etfiqUnavailable = false, badArchive = false, reuse = false } = {}) {
  return async (url: string, init?: RequestInit) => {
    if (url === secPage) return new Response(`<a href="${secFile}" download>2026 Q2</a>`);
    if (url === `https://www.sec.gov${secFile}`) {
      if (reuse) {
        assert.ok(new Headers(init?.headers).get("If-Modified-Since"));
        return new Response(null, { status: 304 });
      }
      return new Response(new Uint8Array(archive(badArchive)), { headers: { "Last-Modified": "Thu, 06 Aug 2026 18:10:19 GMT" } });
    }
    const ticker = /^https:\/\/etfiq\.com\/funds\/([a-z]+)\/trading\/index\.json$/.exec(url)?.[1]?.toUpperCase();
    if (ticker) return new Response(retail(ticker, vintage, etfiqUnavailable && ticker === "QQQ"));
    return new Response(null, { status: 503 });
  };
}

test("the daily collector saves five dated SEC and ETFIQ observations without giving either a vote", async () => {
  const snapshot = freezeConsensus(await collectSnapshot(sources()));
  const midas = snapshot.signals.filter(s => s.id.startsWith("sec-midas-"));
  const broker = snapshot.signals.filter(s => s.id.startsWith("etfiq-retail-"));
  assert.equal(midas.length, 5);
  assert.equal(broker.length, 5);
  assert.deepEqual(midas[0].series, [{ date: "2026-06-29", value: 1.5 }, { date: "2026-06-30", value: 2 }]);
  assert.deepEqual(midas[0].metrics.map(metric => metric.value), [2, 40, 5, 8]);
  assert.equal(midas[0].source.vintageAt, "2026-08-06T18:10:19.000Z");
  assert.deepEqual(broker[0].series, [{ date: "2026-09-30", value: 4.21 }]);
  assert.equal(broker[0].source.vintageAt, "2026-11-16");
  assert.equal(broker[0].source.releasedAt, null);
  assert.ok(!JSON.stringify(broker).includes("777.33"));
  assert.ok([...midas, ...broker].every(signal => signal.instruments.length === 1 &&
    signal.directionalInstruments?.length === 0 && Object.values(signal.scores).every(score => score === null)));
  validateSnapshot(snapshot);
  broker[0].scores.daily = 0.5;
  assert.throws(() => validateSnapshot(snapshot), /order activity/i);
});

test("a nightly page rebuild and a conditional MIDAS check keep the observation digest stable", async () => {
  const first = await collectSnapshot(sources());
  const second = await collectSnapshot(sources({ vintage: "2026-11-17", reuse: true }), first);
  const sec = (snapshot: typeof first) => snapshot.signals.find(s => s.id === "sec-midas-SPY");
  assert.ok(sec(first));
  assert.deepEqual(sec(second), sec(first));
  assert.equal(observationDigest(second), observationDigest(first));
});

test("a duplicate SEC row and a mismatched ETFIQ symbol fail closed independently", async () => {
  const snapshot = await collectSnapshot(sources({ etfiqUnavailable: true, badArchive: true }));
  const find = (id: string) => snapshot.signals.find(signal => signal.id === id);
  assert.equal(find("sec-midas-SPY")?.status, "unavailable");
  assert.equal(find("sec-midas-SPY")?.series.length, 0);
  assert.equal(find("etfiq-retail-QQQ")?.status, "unavailable");
  assert.equal(find("etfiq-retail-SPY")?.series[0].value, 4.21);
});

test("a Monday ETFIQ rebuild can confirm Friday's explicitly dated data without refreshing the vintage", async () => {
  const sample = async (asOf: string, modified: string, line: string) =>
    collectEtfiqRetailOrders(async url => {
      const p = JSON.parse(retail(url.split("/")[4].toUpperCase(), modified));
      p.as_of = asOf;
      p.content = line + "\n" + p.content;
      const text = JSON.stringify(p);
      return { text, sha256:createHash("sha256").update(text).digest("hex"), retrievedAt:"2026-12-14T12:40:00.000Z" };
    });
  const friday = "Dec 11, 2026", monday = "2026-12-14";
  const banner = (d:string) => " As of " + d + ". Rebuilt every trading night.";
  const fresh = await sample(friday, monday, banner(friday));
  assert.equal(fresh.length,5);
  assert(fresh.every(s => s.status === "available" && s.source.vintageAt === "2026-12-11" &&
    s.source.observedAt === "2026-09-30" && s.scores.daily === null));
  for (const [d,m,h] of [[friday,monday,""],[friday,monday,banner("Dec 10, 2026")],
    ["Dec 10, 2026",monday,banner("Dec 10, 2026")], [friday,"2026-12-15",banner(friday)],
    [friday,monday,banner(friday)+"\n"+banner(friday)],["Dec 12, 2026",monday,banner("Dec 12, 2026")]]) {
    assert((await sample(d,m,h)).every(s=>s.status==="unavailable"));
  }
});

test("a second session of lag requires a matching, licensed fund citation in both representations",async () => {
  const sha=(text:string)=>createHash("sha256").update(text).digest("hex");
  const now="2026-12-15T13:21:00.000Z", later="2026-12-15T13:21:01.000Z";
  const page=JSON.parse(retail("TLT","2026-12-15"));
  const asOf="Dec 11, 2026";
  const date="As of "+asOf+". Rebuilt every trading night.";
  page.as_of=asOf;
  page.content=date+"\n"+page.content;
  page.license_text="Data ETFIQ computes is free to use with attribution: ETFIQ (etfiq.com).";
  page.citation="ETFIQ, TLT trading: costs, data as of "+asOf+". "+page.url;
  const line=page.content.split("\n").find((s:string)=>s.includes("TLT ranked")).trim();
  const text=JSON.stringify(page);
  const twin=["Data as of "+asOf+". Rebuilt every trading night.",date,
    "As of "+asOf+", spread information.",line,"Cite: "+page.citation,
    "Licence: "+page.license+" "+page.license_text,"HTML: "+page.url].join("\n");
  async function check(md=twin,at=later,hash=sha(md)){
    let requests=0;
    const rows=await collectEtfiqRetailOrders(async url=>{
      if (url===page.url+"index.json")return {text,retrievedAt:now,sha256:sha(text)};
      if (url!==page.url+"index.md") throw Error("another ETF not in fixture");
      requests++;
      return {text:md,retrievedAt:at,sha256:hash};
    });
    assert.equal(requests,1);
    return rows.find(s=>s.instruments[0]==="TLT")!;
  }
  const row=await check();
  assert.equal(row.status,"available");
  assert.equal(row.source.observedAt,"2026-09-30");
  assert.equal(row.source.vintageAt,"2026-12-11");
  assert.equal(row.source.retrievedAt,later);
  assert.equal(row.source.sha256,sha(JSON.stringify([sha(text),sha(twin)])));
  assert.equal(row.scores.daily,null);
  assert(!JSON.stringify(row).includes("777.33"));
  for(const bad of [twin.replace("4.21%","4.22%"),twin.replace("4,083","4,084"),
    twin.replace("Sep 2026","Oct 2026"),twin.replace("TLT ranked","DIA ranked"),
    twin.replace(asOf,"Dec 14, 2026"),twin.replace("Cite: ETFIQ","Cite: Other"),twin.replace("Licence:",""),
    twin.replace("HTML: "+page.url,"HTML: https://etfiq.com/"),twin+"\n"+line,twin+"\n"+date])
    assert.equal((await check(bad)).status,"unavailable");
  assert.equal((await check(twin,"2026-12-15T12:59:00.000Z")).status,"unavailable");
  assert.equal((await check(twin,later,sha("other"))).status,"unavailable");
});
