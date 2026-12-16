import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { correctionListing } from "../lib/consensus/cta-correction-source.ts";
import { compareCtaUpdates, collectCtaReference, parseCtaReference, ctaPriorReportsForSession, parseCtaCorrectionReport } from "../lib/consensus/cta-reference.ts";
import { exchangeSession } from "../lib/consensus/exchange-calendar.ts";

const header = "Msg Cat/Type,TransTime,SeqNum,Symbol,instrumentType,partiId,prevClosePriceDate,lastClosePrice,highPrice,lowPrice,openPrice,totalVolume,shortSaleRestrictionInd,primaryListingMarketPartiId,financialStausInd,numberOfParticipants";
const symbols = ["IWM", "DIA", "SPY"];
const full = exchangeSession("2026-11-17")!;
const short = exchangeSession("2026-11-27")!;

function fixture(early = false): string {
  const description = early ? "Fri Nov 27 21:08:38 EDT 2026 prod" : "Tue Nov 17 22:03:29 EDT 2026 prod";
  const preliminary = early ? "13:15:00.92" : "16:15:00.99";
  const final = early ? "17:04:00.9" : "20:00:20.12";
  const consolidated = early ? "ConsolidatedEODSummary" : "FractionalConsolidatedEODSummary";
  const participant = early ? "ParticipantEODSummary" : "FractionalParticipantEODSummary";
  const rows = [description, header];
  for (const symbol of symbols) {
    rows.push(
      `${consolidated},_${preliminary},_21,${symbol},Equity,ARCA,_,105.01,110,90,,500000, ,ARCA,0,16,`,
      `${participant},_${preliminary},_22,${symbol},Equity,ARCA,_,105.01,110,90,99.95,240000,,,,,+`,
      `${consolidated},_${final},_23,${symbol},Equity,AMEX,_,103.07,110,90,,510000, ,ARCA,0,16,`,
      `${participant},_${final},_24,${symbol},Equity,ARCA,_,103.065000,110,90,99.99,244000,,,,,+`,
      `${participant},_${final},_25,${symbol},Equity,NASDAQ,_,102,110,90,102,244000,,,,,+`,
    );
  }
  return rows.join("\r\n") + "\r\n";
}

test("selects the final listing-participant open and last and preserves the source hash", () => {
  const bytes = Buffer.from(fixture());
  const result = parseCtaReference(bytes, full);
  assert.equal(result.sha256, createHash("sha256").update(bytes).digest("hex"));
  assert.equal(result.scope, "private-price-reconciliation");
  assert.equal(result.basis, "as-traded-primary-listing-participant-eod-summary");
  assert.equal(result.source, "https://ftp.nyse.com/cts_summary_files/CTA.Summary.EODSUM.20261117.csv");
  assert.deepEqual(result.rows.map(row => row.symbol), ["SPY", "IWM", "DIA"]);
  assert.deepEqual(result.rows[0], {
    ...full,
    symbol: "SPY",
    open: 99.99,
    close: 103.065,
    summaryAt: "2026-11-18T01:00:20.120Z",
  });
});

test("legacy CTS rows respect the independently scheduled early-close session", () => {
  const bytes = Buffer.from(fixture(true));
  const [row] = parseCtaReference(bytes, short).rows;
  assert.equal(row.openAt, "2026-11-27T14:30:00.000Z");
  assert.equal(row.closeAt, "2026-11-27T18:00:00.000Z");
  assert.equal(row.summaryAt, "2026-11-27T22:04:00.900Z");
  assert.throws(() => parseCtaReference(bytes, { ...short, closeAt: "2026-11-27T21:00:00.000Z" }), /reviewed exchange calendar/);
  assert.throws(() => parseCtaReference(bytes, full), /session date differs/);
});

test("fails closed on missing final rows, changed primary listings, and carried closes", () => {
  const source = fixture();
  const incomplete = source.split("\r\n").filter(line => !line.includes("_24,DIA,Equity,ARCA")).join("\r\n");
  assert.throws(() => parseCtaReference(Buffer.from(incomplete), full), /final ARCA summary for DIA/);
  assert.throws(() => parseCtaReference(Buffer.from(source.replace(",,510000, ,ARCA,", ",,510000, ,NASDAQ,")), full), /listing/);
  assert.throws(() => parseCtaReference(Buffer.from(source.replace("_24,IWM,Equity,ARCA,_", "_24,IWM,Equity,ARCA,20261116")), full), /current equity price/);
  const final = source.split("\r\n").find(line => line.includes("_24,IWM,Equity,ARCA"))!;
  assert.throws(() => parseCtaReference(Buffer.from(source + final.replace("103.065000", "103.07") + "\n"), full), /Conflicting/);
});

test("correction review can pin a missing listing summary without creating production evidence",async t=>{
  const root=await mkdtemp(join(tmpdir(),"cta-listing-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const day=full.session, bytes=Buffer.from(fixture());
  let calls=0;
  const request:typeof fetch=async url=>{
    assert.equal(url,"https://ftp.nyse.com/cts_summary_files/CTA.Summary.EODSUM.20261117.csv");
    calls++;
    return new Response(bytes,{headers:{"Content-Length":String(bytes.byteLength)}});
  };
  await assert.rejects(correctionListing(root,day,null),/Missing dated/);
  await assert.rejects(correctionListing(root,"../outside",null,request),/completed/);
  const first=await correctionListing(root,day,null,request);
  const receipt=Buffer.from(JSON.stringify({summary:{finalReview:{sha256:first.sha256,capturedAt:first.capturedAt}}}));
  const missing=Buffer.from(JSON.stringify({summary:{finalReview:{sha256:first.sha256,capturedAt:"other"}}}));
  assert.deepEqual(await correctionListing(root,day,receipt,request),first);
  await assert.rejects(correctionListing(root,day,missing,request),/Missing dated/);
  const other=join(root,".consensus/private-kibot/sources",day);
  await mkdir(other,{recursive:true,mode:0o700});
  await writeFile(join(other,"cta.json"),JSON.stringify({sha256:first.sha256,capturedAt:"later"}),{mode:0o600});
  assert.deepEqual(await correctionListing(root,day,receipt),first);
  const directory=join(root,".consensus/private-cta-corrections/listing",day);
  await rm(join(directory,"cta.json"));
  await assert.rejects(correctionListing(root,day,receipt,request),/Missing dated/);
  await rm(other,{force:true,recursive:true});
  await assert.rejects(correctionListing(root,day,null,request),/incomplete/);
  assert.equal(calls,1);
});

test("fetches one fixed archive or reads the previous verified bytes without networking", async () => {
  const bytes = Buffer.from(fixture());
  let calls = 0;
  const { reference, bytes: downloaded } = await collectCtaReference(full.session, {
    fetcher: async (url, init) => {
      calls += 1;
      assert.equal(url, "https://ftp.nyse.com/cts_summary_files/CTA.Summary.EODSUM.20261117.csv");
      assert.equal(init?.redirect, "error");
      return new Response(bytes, { headers: { "Content-Length": String(bytes.byteLength) } });
    },
  });
  const cached = await collectCtaReference(full.session, {
    cachedBytes: downloaded,
    fetcher: async () => { throw new Error("Unexpected network request"); },
  });
  assert.deepEqual(cached.reference, reference);
  assert.equal(calls, 1);
  await assert.rejects(collectCtaReference(full.session, {
    fetcher: async () => new Response(bytes, { headers: { "Content-Length": String(bytes.byteLength + 9) } }),
  }), /archive is incomplete/);
});

const priorHeader = "Msg Cat/Type,ParticipandID,TransTime,SeqNum,Symbol,instrumentType,saleCondition,tradePrice,tradeVolume,saleDays,stopStockInd,tradeThroughExemptInd,shortSaleRestrictionInd,priorDay/Time,trfId,origSaleCondition,origTradePrice,origTradeVolume,origSaleDays,origStopStockInd,origTradeThroughExemptInd,origShortSaleRestrictionInd,origPriorDay,cancelErrorAction";
const dated = exchangeSession("2026-12-11")!;
const late = "_12/11/2026 16:11:07";
const closeStamp = "_12/11/2026 16:00:00";
const earlier = "_12/10/2026 10:00:00";
function priorLine(message: string, at: string, action = "", original = "", seq = 1) {
  return [message, "ARCA", "_08:01:45.123", "_" + seq, "IWM", "Equity", "", "100", "2", "", "", "", "", at,
    "", "", "", "", "", "", "", "", original, action].join(",");
}
function priorReport(lines: string[], count = lines.length) {
  const data = ["Mon Dec 14 21:25:31 EDT 2026 prod", priorHeader, ...lines, "total " + count, ""].join("\r\n");
  return parseCtaCorrectionReport(Buffer.from(data), "2026-12-14", "PRIORDAY");
}

test("reads actual legacy and fractional prior-day cancel names without netting trades by participant", () => {
  const { rows } = priorReport([
    priorLine("PriorDayTrade", late),
    priorLine("FractionalPriorDayTradeCancel", late, "1", "", 2),
    priorLine("PriorDayTradeCancel", closeStamp, "2", "", 3),
    priorLine("FractionalPriorDayTrade", earlier, "", "", 4),
  ]);
  assert.deepEqual(rows.map(row => row.action), ["", "1", "2", ""]);
  assert.equal(rows[1].priorTradeAt, "2026-12-11T21:11:07.000Z");
  assert.deepEqual(ctaPriorReportsForSession(rows, dated).map(row => row.core), [false, false, true]);
});

test("counts either side of a prior-day time change once and applies the actual early close", () => {
  const { rows } = priorReport([
    priorLine("FractionalPriorDayTradeCorr", closeStamp, "", earlier),
    priorLine("PriorDayTradeCorr", late, "", closeStamp, 2),
    priorLine("PriorDayTradeCorr", closeStamp, "", closeStamp, 3),
    priorLine("PriorDayTradeCorr", "_11/27/2026 13:00:00.001", "", "_11/27/2026 13:01:00", 4),
    priorLine("PriorDayTradeCorr", "_11/27/2026 13:00:00", "", "_11/27/2026 13:01:00", 5),
  ]);
  assert.equal(rows[0].priorTradeAt, "2026-12-10T15:00:00.000Z");
  assert.equal(rows[0].correctedTradeAt, dated.closeAt);
  assert.deepEqual(ctaPriorReportsForSession(rows, dated).map(row => row.core), [true, true, true]);
  assert.deepEqual(ctaPriorReportsForSession(rows, short).map(row => row.core), [false, true]);
});

test("rejects incomplete files, unknown actions, same-date reports and missing or invalid trade clocks", () => {
  const entry = priorLine("PriorDayTrade", late);
  assert.throws(() => priorReport([entry], 2), /Incomplete/);
  assert.throws(() => priorReport([entry, entry]), /Duplicate/);
  for (const line of [
    entry.replace(",IWM,", ",IWM ,"), entry.replace(",IWM,", ",,"), entry.replace(",IWM,", ",IBM,").slice(0, -1),
    priorLine("PriorDayTradeCancel", late), priorLine("PriorDayTradeCancel", late, "9"),
    priorLine("PriorDayTrade", late, "1"), priorLine("PriorDayTradeCorr", closeStamp),
    priorLine("PriorDayTradeCorr", "", "", earlier), priorLine("PriorDayTrade", late, "", earlier),
    priorLine("PriorDayTradeCorr", "_12/14/2026 01:03:00", "", earlier),
    priorLine("PriorDayTradeCorr", closeStamp, "", "_12/15/2026 08:01:44"),
    priorLine("PriorDayTrade", "_11/31/2026 14:11:00"),
  ]) assert.throws(() => priorReport([line]), /CTA/);
});

const sameDayHeader = "Msg Cat/Type,ParticipandID,TransTime,SeqNum,Prn,Symbol,instrumentType,saleCondition,lastTradePrice,tradeVolume,saleDays,stopStockInd,trfInd,tradeThroughExemptInd,shortSaleRestrictionInd,origPrn,origSaleCondition,origTradePrice,origTradeVolume,origSaleDays,origStopStockInd,origTradeThroughExemptInd,origShortSaleRestrictionInd,ts2,cancelErrorAct,primaryListingMarketPartiId,financialStatusInd,cons prevClosePriceDate,cons lastPartiId,cons lastPrice,cons highPrice,cons lowPrice,cons totalVolume,cons tick,cons lastHighLowInd,parti prevClosePriceDate,parti lastPrice,parti highPrice,parti lowPrice,parti openPrice,parti totalVolume,parti tick,parti lastHighLowInd";
function sameDayLine(seq: number, time: string, lastVenue = "ARCA", price = "103.065") {
  const values: Record<string, string> = {
    "Msg Cat/Type": "FractionalTradeCancelError", TransTime: "_" + time, ParticipandID: "FINRA",
    SeqNum: "_" + seq, Symbol: "IWM", instrumentType: "Equity", primaryListingMarketPartiId: "ARCA",
    cancelErrorAct: "1", "cons lastPartiId": lastVenue, "cons lastPrice": price,
  };
  return sameDayHeader.split(",").slice(0, -1).map(key => values[key] ?? "").join(",");
}
function sameDayReport(...lines: string[]) {
  const file = ["Tue Nov 17 22:03:29 EDT 2026 prod", sameDayHeader, ...lines, "total " + lines.length];
  return parseCtaCorrectionReport(Buffer.from(file.join("\n")), full.session, "CXE");
}

test("retains intervening venues, ties and updates after the final summary", () => {
  const ref = { ...parseCtaReference(Buffer.from(fixture()), full), capturedAt: "2026-11-18T05:00:00.000Z" };
  const first = sameDayLine(1, "16:04:59", "NASDAQ", "103.02");
  const last = sameDayLine(2, "16:15:00");
  const compare = (...lines: string[]) => compareCtaUpdates(sameDayReport(...lines), ref, full, Date.parse(ref.capturedAt));
  const other = sameDayLine(3, "16:15:00", "ARCA", "103");
  assert.deepEqual(compare(last, first, sameDayLine(6, "16:00:00"))[1],
    { symbol: "IWM", updates: 2, matchingArca: 1, otherVenue: 1, afterSummary: 0, latestMatchesArca: true });
  assert.equal(compare(last)[0].latestMatchesArca, null);
  assert.equal(compare(last, other)[1].latestMatchesArca, false);
  assert.equal(compare(other, last)[1].latestMatchesArca, false);
  assert.equal(compare(last, sameDayLine(4, "20:00:20.121"))[1].afterSummary, 1);
  assert.throws(() => sameDayReport(first.slice(0, -1)), /field count/);
  assert.throws(() => sameDayReport(first.replace("CancelError", "Correction")), /Invalid/);
  assert.throws(() => compareCtaUpdates(sameDayReport(first), ref, short), /matching/);
  assert.throws(() => compareCtaUpdates(sameDayReport(first), ref, full, 0), /matching/);
  assert.throws(() => compareCtaUpdates(sameDayReport(first), { ...ref, capturedAt: full.closeAt }, full), /clock/);
});
