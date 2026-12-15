import { createHash } from "node:crypto";
import type { SessionPrice } from "./evaluation.ts";
import { exchangeSession, hasReviewedCalendar } from "./exchange-calendar.ts";
import { sourceChunk, SourceMissingError, sourceResponse } from "./source-failure.ts";
import { newYorkDate, newYorkTimestamp } from "./time.ts";

export const CTA_REFERENCE_SYMBOLS = ["SPY", "IWM", "DIA"] as const;
type ReferenceSymbol = (typeof CTA_REFERENCE_SYMBOLS)[number];
type Session = Pick<SessionPrice, "session" | "openAt" | "closeAt">;
type Fetcher = Parameters<typeof sourceResponse>[0];

const ARCHIVE = "https://ftp.nyse.com/cts_summary_files/";
export const CTA_ARCHIVE_LIMIT = 80_000_000;
const MAX_CORRECTION_BYTES = 5_000_000;
const MINUTE = 60_000;
export const CTA_FINAL_DELAY = 240 * MINUTE;
const HEADER = "Msg Cat/Type,TransTime,SeqNum,Symbol,instrumentType,partiId,prevClosePriceDate,lastClosePrice,highPrice,lowPrice,openPrice,totalVolume,shortSaleRestrictionInd,primaryListingMarketPartiId,financialStausInd,numberOfParticipants";
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const CONSOLIDATED = new Set(["ConsolidatedEODSummary", "FractionalConsolidatedEODSummary"]);
const PARTICIPANT = new Set(["ParticipantEODSummary", "FractionalParticipantEODSummary"]);

export interface CtaReference {
  scope: "private-price-reconciliation";
  basis: "as-traded-primary-listing-participant-eod-summary";
  source: string;
  sha256: string;
  rows: (SessionPrice & { symbol: ReferenceSymbol; summaryAt: string })[];
}

export function ctaReferenceUrl(session: string): string {
  return ARCHIVE + "CTA.Summary.EODSUM." + session.replaceAll("-", "") + ".csv";
}

function checkSession(bounds: Session) {
  const reviewed = hasReviewedCalendar(bounds.session);
  const day = bounds.session.replaceAll("-", "");
  const givenClose = bounds.closeAt;
  if (
    bounds.openAt !== newYorkTimestamp(day + "T093000") ||
    (givenClose !== newYorkTimestamp(day + "T160000") &&
      givenClose !== newYorkTimestamp(day + "T130000"))
  ) throw new Error("CTA reference requires exact New York core session bounds");
  if (reviewed) {
    const expected = exchangeSession(bounds.session);
    if (!expected || givenClose !== expected.closeAt)
      throw new Error("CTA session differs from the reviewed exchange calendar");
  }
}

function archiveDay(line: string): string | null {
  const match = /^[A-Za-z]{3} ([A-Za-z]{3}) +(\d{1,2}) \d{2}:\d{2}:\d{2} (?:ET|EST|EDT) (\d{4}) prod$/.exec(line);
  if (!match) return null;
  const month = MONTHS.indexOf(match[1]) + 1;
  if (!month) return null;
  return [match[3], String(month).padStart(2, "0"), match[2].padStart(2, "0")].join("-");
}

function summaryTime(day: string, value: string): string {
  const match = /^_(\d{2}):(\d{2}):(\d{2})(?:\.(\d{0,3}))?$/.exec(value);
  if (!match) throw new Error("Invalid CTA summary timestamp");
  const seconds = newYorkTimestamp(day.replaceAll("-", "") + "T" + match.slice(1, 4).join(""));
  if (!seconds) throw new Error("Invalid CTA summary clock time");
  return seconds.replace(".000Z", "." + (match[4] ?? "").padEnd(3, "0") + "Z");
}

function positivePrice(value: string): number {
  const price = Number(value);
  if (!/^\d+(?:\.\d{1,6})?$/.test(value) || !Number.isFinite(price) || price <= 0)
    throw new Error("Invalid CTA summary price");
  return price;
}

const correctionHeaders = {
  CXE: "Msg Cat/Type,ParticipandID,TransTime,SeqNum,Prn,Symbol,instrumentType,saleCondition,lastTradePrice,tradeVolume,saleDays,stopStockInd,trfInd,tradeThroughExemptInd,shortSaleRestrictionInd,origPrn,origSaleCondition,origTradePrice,origTradeVolume,origSaleDays,origStopStockInd,origTradeThroughExemptInd,origShortSaleRestrictionInd,ts2,cancelErrorAct,primaryListingMarketPartiId,financialStatusInd,cons prevClosePriceDate,cons lastPartiId,cons lastPrice,cons highPrice,cons lowPrice,cons totalVolume,cons tick,cons lastHighLowInd,parti prevClosePriceDate,parti lastPrice,parti highPrice,parti lowPrice,parti openPrice,parti totalVolume,parti tick,parti lastHighLowInd",
  PRIORDAY: "Msg Cat/Type,ParticipandID,TransTime,SeqNum,Symbol,instrumentType,saleCondition,tradePrice,tradeVolume,saleDays,stopStockInd,tradeThroughExemptInd,shortSaleRestrictionInd,priorDay/Time,trfId,origSaleCondition,origTradePrice,origTradeVolume,origSaleDays,origStopStockInd,origTradeThroughExemptInd,origShortSaleRestrictionInd,origPriorDay,cancelErrorAction",
};
export type CtaCorrectionKind = keyof typeof correctionHeaders;
type CtaCorrectionEvent = {
  symbol: ReferenceSymbol; message: string; sequence: string; eventAt: string; participant: string;
  condition: string; originalCondition: string; action: string;
  listing: string | null; lastVenue: string | null; consolidatedLast: number | null; priorTradeAt: string | null;
  correctedTradeAt?: string;
};

export function correctionUrl(date: string, kind: CtaCorrectionKind) {
  return `${ARCHIVE}CTA.Summary.${kind}.${date.replaceAll("-", "")}.csv`;
}

/**
 * Inspect the post-close path against the final listing-participant mark.
 * These are two views of one tape, never a second independent price source.
 */
export function compareCtaUpdates(
  current: ReturnType<typeof parseCtaCorrectionReport>,
  reference: CtaReference & { capturedAt: string }, bounds: Session, now = Date.now(),
) {
  checkSession(bounds);
  const captured = Date.parse(reference.capturedAt);
  if (current.kind !== "CXE" || current.reportDate !== bounds.session ||
      current.source !== correctionUrl(bounds.session, "CXE") ||
      reference.source !== ctaReferenceUrl(bounds.session) || !Number.isFinite(captured) || captured > now ||
      reference.rows.length !== CTA_REFERENCE_SYMBOLS.length)
    throw new Error("CTA review needs matching dated correction and summary files");
  return CTA_REFERENCE_SYMBOLS.map(symbol => {
    const mark = reference.rows.find(row => row.symbol === symbol);
    if (!mark || mark.session !== bounds.session || mark.openAt !== bounds.openAt || mark.closeAt !== bounds.closeAt ||
        !Number.isFinite(Date.parse(mark.summaryAt)) || Date.parse(mark.summaryAt) > captured ||
        Date.parse(mark.summaryAt) < Date.parse(mark.closeAt) + CTA_FINAL_DELAY)
      throw new Error("Invalid final CTA comparison clock or symbol");
    const updates = current.rows.filter(row => row.symbol === symbol && row.eventAt > mark.closeAt)
      .sort((a, b) => a.eventAt.localeCompare(b.eventAt));
    const matches = (row: CtaCorrectionEvent) => row.lastVenue === "ARCA" && row.consolidatedLast === mark.close;
    // Tied clocks can occur across venues. Do not rely on CSV order to break the tie.
    const latestAt = updates.at(-1)?.eventAt;
    const latest = updates.filter(row => row.eventAt === latestAt);
    return { symbol, updates: updates.length, matchingArca: updates.filter(matches).length,
      otherVenue: updates.filter(row => row.lastVenue !== "ARCA").length,
      afterSummary: updates.filter(row => row.eventAt > mark.summaryAt).length,
      latestMatchesArca: latest.length ? latest.every(matches) : null };
  });
}

function priorTradeTime(raw: string) {
  const match = /^_(\d{2})\/(\d{2})\/(\d{4}) (\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?)$/.exec(raw);
  if (!match) throw new Error("Unrecognized timestamp in prior-day CTA row");
  const [, month, day, year, time] = match;
  return summaryTime(`${year}-${month}-${day}`, `_${time}`);
}

export const ctaAuctionFlag = (row: CtaCorrectionEvent) => /[MOQ69]/.test(row.condition + row.originalCondition);

/** A report can affect either trade clock. Count it at most once per reviewed session. */
export function ctaPriorReportsForSession(rows: readonly CtaCorrectionEvent[], bounds: Session) {
  return rows.flatMap(row => {
    const stamps = [row.priorTradeAt, row.correctedTradeAt]
      .filter((at): at is string => typeof at === "string" && newYorkDate(at) === bounds.session);
    return stamps.length ? [{ symbol: row.symbol, auction: ctaAuctionFlag(row), core: stamps.some(at => at >= bounds.openAt && at <= bounds.closeAt) }] : [];
  });
}

/** Correction messages provide reported conditions and revised statistics, not execution timestamps for official marks. */
export function parseCtaCorrectionReport(bytes: Uint8Array, reportDate: string, kind: CtaCorrectionKind) {
  if (!bytes.byteLength || bytes.byteLength > MAX_CORRECTION_BYTES) throw new Error("Invalid CTA correction file size");
  const [preamble, header, ...lines] = new TextDecoder("utf-8", { fatal: true }).decode(bytes).split(/\r?\n/);
  if (header !== correctionHeaders[kind] || archiveDay(preamble) !== reportDate) throw new Error("CTA correction schema or date differs");
  if (lines.at(-1) === "") lines.pop();
  const trailer = lines.pop();
  if (trailer !== `total ${lines.length}`) throw new Error("Incomplete CTA correction file");
  const parser = correctionParser(reportDate,kind);
  for (const line of lines) parser.add(line);
  return parser.finish(createHash("sha256").update(bytes).digest("hex"));
}

/** Same row and identity checks for the small reader and streaming archive. */
function correctionParser(reportDate:string, kind:CtaCorrectionKind) {
  const columns = correctionHeaders[kind].split(",");
  const type = kind === "CXE"
    ? /^(?:Fractional)?Trade(?:CancelError|Correction)$/
    : /^(?:Fractional)?PriorDayTrade(?:Cancel(?:Error)?|Corr(?:ection)?)?$/;
  const rows:CtaCorrectionEvent[]=[];
  function add(line:string) {
    const fields = line.split(",");
    // The same-day CSV omits the last optional participant indicator.
    if (fields.length !== columns.length && !(kind === "CXE" && fields.length === columns.length - 1))
      throw new Error("Invalid CTA correction field count");
    const value = (name: string) => fields[columns.indexOf(name)] ?? "";
    const ticker = value("Symbol");
    if (!ticker || ticker !== ticker.trim()) throw new Error("Invalid CTA correction symbol");
    const symbol = CTA_REFERENCE_SYMBOLS.find(name => name === ticker);
    if (!symbol) return;
    const message = value("Msg Cat/Type");
    const action = value(kind === "CXE" ? "cancelErrorAct" : "cancelErrorAction");
    if (!type.test(message) || (message.includes("Cancel") ? !/^[12]$/.test(action) : action !== "") ||
        value("instrumentType") !== "Equity" || !/^_\d+$/.test(value("SeqNum")) || !value("ParticipandID"))
      throw new Error(`Invalid CTA correction row for ${symbol}`);
    const eventAt = summaryTime(reportDate, value("TransTime"));
    const condition = value("saleCondition").trim();
    const originalCondition = value("origSaleCondition").trim();
    const event = { symbol, message, sequence: value("SeqNum"), eventAt, participant: value("ParticipandID"), condition, originalCondition };
    if (kind === "CXE") {
      const listing = value("primaryListingMarketPartiId");
      // The reference ETFs all list on Arca. A FINRA correction carries FINRA's
      // participant open. It cannot answer what the primary listing opened at.
      if (listing !== "ARCA" || !value("cons lastPartiId")) throw new Error("Missing CTA listing or consolidated trade venue");
      rows.push({ ...event, action, listing, lastVenue: value("cons lastPartiId"),
        consolidatedLast: positivePrice(value("cons lastPrice")), priorTradeAt: null });
      return;
    }
    // A cancel carries the affected time in priorDay/Time. A correction
    // can move the trade to a different day or across the core boundary.
    const correction = message.includes("Corr");
    if (correction !== Boolean(value("origPriorDay"))) throw new Error("Invalid CTA original trade time");
    const stamp = priorTradeTime(value("priorDay/Time"));
    const priorTradeAt = correction ? priorTradeTime(value("origPriorDay")) : stamp;
    if ([stamp, priorTradeAt].some(at => newYorkDate(at) >= reportDate))
      throw new Error("Prior-day CTA trade must precede its report date");
    rows.push({ ...event, action, listing: null, lastVenue: null, consolidatedLast: null, priorTradeAt,
      ...(correction ? { correctedTradeAt: stamp } : {}) });
  }
  function finish(sha256:string) {
    const duplicateKey = (event: typeof rows[number]) => `${event.symbol}/${event.participant}/${event.sequence}/${event.eventAt}`;
    if (new Set(rows.map(duplicateKey)).size !== rows.length) throw new Error("Duplicate target CTA correction record");
    return { reportDate, kind, source:correctionUrl(reportDate,kind), sha256, rows };
  }
  return {add,finish};
}

// Historical prior-day files can exceed 100 MB. Bound expansion and one
// line separately. Hash the original bytes including their line endings.
export const CTA_PRIOR_BYTES = 145_000_000;
export async function parsePriorArchive(chunks:AsyncIterable<Uint8Array>,day:string) {
  const decoder=new TextDecoder("utf-8",{fatal:true}), hash=createHash("sha256");
  const parser=correctionParser(day,"PRIORDAY");
  let bytes=0, lines=0, pending="", trailer=false;
  function line(raw:string) {
    if (trailer || !raw.length || raw.length>4096) throw Error("Invalid prior-day archive line");
    if (raw.endsWith("\r")) raw=raw.slice(0,-1);
    if (lines===0) {
      if(archiveDay(raw)!==day) throw Error("Unexpected CTA report date");
    } else if(lines===1) {
      if(raw!==correctionHeaders.PRIORDAY) throw Error("Unexpected prior-day schema");
    } else if(raw.startsWith("total ")) {
      if(raw!=="total "+(lines-2)) throw Error("CTA row count differs");
      trailer=true;
    } else parser.add(raw);
    lines++;
  }
  for await (const chunk of chunks) {
    bytes+=chunk.byteLength;
    if (bytes>CTA_PRIOR_BYTES) throw Error("Excessive CTA expansion");
    hash.update(chunk);
    const block=pending+decoder.decode(chunk,{stream:true});
    let start=0;
    for(let i=block.indexOf("\n");i!==-1;i=block.indexOf("\n",start)) {
      line(block.slice(start,i));
      start=i+1;
    }
    pending=block.slice(start);
    if(pending.length>4096) throw Error("Unbounded prior-day line");
  }
  pending+=decoder.decode();
  if(pending.length) line(pending);
  if (!trailer) throw Error("Incomplete prior-day archive");
  return parser.finish(hash.digest("hex"));
}

type ClosingSummary = { at: string; close: number; venue: string; open?: number };
type Selection = {
  firstConsolidated?: string;
  lastConsolidated?: ClosingSummary;
  lastParticipant?: ClosingSummary;
};

function newest(
  previous: ClosingSummary | undefined,
  current: ClosingSummary,
): ClosingSummary {
  if (!previous || previous.at < current.at) return current;
  if (
    previous.at === current.at &&
    (previous.close !== current.close || previous.open !== current.open || previous.venue !== current.venue)
  ) throw new Error("Conflicting final CTA summary rows");
  return previous;
}

/**
 * Independent Tape B price checks from CTA's anonymous end-of-day archive.
 * The primary listing participant reports its first qualifying and last price.
 * The summary is not a timestamped record of opening or closing auction prints.
 * Confirm any unreviewed historical session against the exchange before passing it here.
 */
export function parseCtaReference(bytes: Uint8Array, bounds: Session): CtaReference {
  checkSession(bounds);
  if (!bytes.byteLength || bytes.byteLength > CTA_ARCHIVE_LIMIT)
    throw new Error("CTA archive is empty or exceeds 80 MB");

  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const lines = text.split(/\r?\n/);
  if (archiveDay(lines[0]) !== bounds.session || lines[1] !== HEADER)
    throw new Error("CTA archive schema or session date differs");
  const close = Date.parse(bounds.closeAt);
  const selections = new Map<string, Selection>(CTA_REFERENCE_SYMBOLS.map(symbol => [symbol, {}]));

  for (let i = 2; i < lines.length; i++) {
    const line = lines[i];
    if (!/,(?:SPY|IWM|DIA),/.test(line)) continue;
    const [kind, clock, , symbol, asset, participant, previousDate, last, , , opening, , , listing] = line.split(",");
    const selected = selections.get(symbol);
    const consolidated = CONSOLIDATED.has(kind);
    if (!selected || (!consolidated && !(PARTICIPANT.has(kind) && participant === "ARCA"))) continue;
    if (asset !== "Equity" || previousDate !== "_")
      throw new Error("CTA summary is not a current equity price");
    const at = summaryTime(bounds.session, clock);
    if (Date.parse(at) < close) throw new Error("CTA summary precedes the core session close");
    const rawClose = positivePrice(last);

    if (consolidated) {
      if (opening !== "" || listing !== "ARCA") throw new Error("CTA listing or consolidated price schema changed");
      if (!selected.firstConsolidated || at < selected.firstConsolidated)
        selected.firstConsolidated = at;
      selected.lastConsolidated = newest(selected.lastConsolidated, { at, close: rawClose, venue: listing });
    } else {
      selected.lastParticipant = newest(selected.lastParticipant, { at, close: rawClose, venue: participant, open: positivePrice(opening) });
    }
  }

  const rows = CTA_REFERENCE_SYMBOLS.map(symbol => {
    const { firstConsolidated, lastConsolidated, lastParticipant } = selections.get(symbol)!;
    if (
      !firstConsolidated || Date.parse(firstConsolidated) > close + 30 * MINUTE ||
      !lastConsolidated || !lastParticipant || lastParticipant.open === undefined ||
      // Appendix D's final sweep is about four hours after the core close.
      // The verified short-day archive shifts both the core close and the sweep.
      Math.min(Date.parse(lastConsolidated.at), Date.parse(lastParticipant.at)) < close + CTA_FINAL_DELAY ||
      Math.abs(Date.parse(lastConsolidated.at) - Date.parse(lastParticipant.at)) >= MINUTE
    ) throw new Error(`CTA archive lacks a complete final ARCA summary for ${symbol}`);
    return { ...bounds, symbol, open: lastParticipant.open, close: lastParticipant.close, summaryAt: lastParticipant.at };
  });

  return {
    scope: "private-price-reconciliation",
    basis: "as-traded-primary-listing-participant-eod-summary",
    source: ctaReferenceUrl(bounds.session),
    sha256: createHash("sha256").update(bytes).digest("hex"),
    rows,
  };
}

/** Supply previously downloaded private archive bytes to validate without another request. */
export async function collectCtaReference(
  day: string,
  options: { cachedBytes?: Uint8Array; fetcher?: Fetcher; sessionClock?: typeof exchangeSession } = {},
): Promise<{ reference: CtaReference; bytes: Uint8Array }> {
  const bounds = (options.sessionClock ?? exchangeSession)(day);
  if (!bounds) throw new Error("CTA date has no reviewed exchange session");
  if (options.cachedBytes) {
    return { reference: parseCtaReference(options.cachedBytes, bounds), bytes: options.cachedBytes };
  }
  if (Date.now() < Date.parse(bounds.closeAt) + CTA_FINAL_DELAY)
    throw new SourceMissingError("CTA final summary is not due yet");
  const bytes = await fetchCtaArchive(ctaReferenceUrl(day), CTA_ARCHIVE_LIMIT, options.fetcher);
  return { reference: parseCtaReference(bytes, bounds), bytes };
}

export async function collectCtaCorrectionReport(reportDate: string, kind: CtaCorrectionKind, cachedBytes?: Uint8Array, fetcher?: Fetcher) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) throw new Error("Invalid CTA correction report date");
  const bytes = cachedBytes ?? await fetchCtaArchive(correctionUrl(reportDate, kind), MAX_CORRECTION_BYTES, fetcher);
  return { report: parseCtaCorrectionReport(bytes, reportDate, kind), bytes };
}

async function fetchCtaArchive(url: string, maximum: number, fetcher = fetch as Fetcher): Promise<Uint8Array> {
  const response = await sourceResponse(fetcher, url, {
    redirect: "error",
    signal: AbortSignal.timeout(60_000),
    headers: {
      "User-Agent": "The Daily Consensus public research https://thedailyconsensus.com",
      Accept: "text/csv,application/octet-stream",
    },
  });
  const reader = response.body!.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    const declared = response.headers.get("content-length");
    if (declared !== null && Number(declared) > maximum)
      throw new Error("CTA archive exceeds its byte limit");
    for (;;) {
      const piece = await sourceChunk(reader);
      if (piece.done) break;
      size += piece.value.byteLength;
      if (size > maximum) throw new Error("CTA archive exceeds its byte limit");
      chunks.push(piece.value);
    }
    const encoding = response.headers.get("content-encoding");
    if (declared !== null && (!encoding || encoding === "identity") && Number(declared) !== size)
      throw new Error("CTA archive is incomplete");
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}
