import { jetstreamDecoder, jetstreamDictionary } from "./bluesky-compression.ts";
import { createHash } from "node:crypto";
import { BlueskyFailure, type BlueskyFailureReason } from "./bluesky-failure.ts";
import { INSTRUMENTS, type Instrument } from "./types.ts";
import { closingDirection, otherAssetContext, priceMoveDirection } from "./social-asset.ts";
import { xDisplayText } from "./x-post-text.ts";

/** Never persist network frames, post text, account identifiers or record URIs. */
// Collection filters alone still deliver sync and identity events for the entire network.
// Keep account events so removals invalidate contributions within the same window.
export const BLUESKY_STREAM = "wss://jetstream.us-east.bsky.network/xrpc/network.bsky.jetstream.subscribeEvents?collections=app.bsky.feed.post&kinds=commit&kinds=account";
export const BLUESKY_METHOD = "bluesky-market-stance-v4" as const;
export const X_STANCE_METHOD = "x-explicit-stances-v6" as const;
export const FROZEN_X_METHOD = "x-explicit-stances-v5" as const;
export const MINIMUM_PARTICIPANTS = 10;
export type LanguageCue = "upward" | "downward" | "mixed" | "unclassified";
export type CueCounts = Record<LanguageCue, number>;
export interface CommunityReading {
  instrument: Instrument;
  participants: number;
  distribution: CueCounts | null;
}
export interface BlueskySample {
  schemaVersion: 1;
  method: typeof BLUESKY_METHOD;
  source: { name: "Bluesky Jetstream"; url: "https://bsky.network/docs/jetstream/" };
  startedAt: string;
  endedAt: string;
  expiresAt: string;
  durationSeconds: number;
  status: "sampled" | "insufficient_sample";
  stopReason: "time_limit" | "event_limit" | "byte_limit" | "recent_window_complete";
  receivedEvents: number;
  malformedEvents: number;
  filters: Record<string, number>;
  deletionEvents: number;
  accountRemovals: number;
  matchedRecords: number;
  minimumParticipants: 10;
  readings: CommunityReading[];
  sourceDigest: string;
  methodology: string;
  limitations: string[];
}
interface Contribution {
  actor: string;
  record: string;
  sequence: number;
  instruments: Instrument[];
  cues: Partial<Record<Instrument, LanguageCue>>;
}
export type Exclusions = { actors: string[]; records: string[] };
export function privateIdentifier(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
const emptyCounts = (): CueCounts => ({ upward: 0, downward: 0, mixed: 0, unclassified: 0 });
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const validDID = (v: unknown): v is string => typeof v === "string" && /^did:(?:plc:[a-z2-7]{24}|web:[a-zA-Z0-9.:%_-]+)$/.test(v);
const etfNames = {
  SPY: /\$(?:SPY|SPX)\b|\bS\s*&\s*P\s*500\b/i,
  QQQ: /\$(?:QQQ|NDX)\b|\bNASDAQ\s*100\b/i,
  IWM: /\$(?:IWM|RUT)\b|\bRUSSELL\s*2000\b/i,
  DIA: /\$(?:DIA|DJI)\b|\bDOW\s+JONES\b/i,
  TLT: /\$TLT\b/i,
};
const etfAliases = Object.entries(etfNames) as [Exclude<Instrument, "MARKET">, RegExp][];
const equityMarket = /#stockmarket\b|\b(?:stock market|U\.?S\.? (?:stocks|equities)|Wall Street(?! Journal))\b/i;
const relatedMarket = /\$(?:AAPL|MSFT|NVDA|AMZN|GOOGL|META|TSLA)\b|\b(?:Federal Reserve|Treasury yields)\b/i;
const stanceSubjects = [...etfAliases, ["MARKET", equityMarket] as const];
function marketText(text: string, source?: "x") {
  if (otherAssetContext(text)) return "";
  const cleaned = text.replace(/https?:\/\/\S+/gi, " ");
  return source === "x" ? xDisplayText(cleaned).replace(/\bNasdaq[-‐‑](?=100\b)/gi, "Nasdaq ") : cleaned;
}
export function marketInstruments(text: string, source?: "x"): Instrument[] {
  const cleaned = marketText(text, source);
  const instruments = etfAliases.filter(([, pattern]) => pattern.test(cleaned)).map(([instrument]) => instrument);
  return instruments.length || equityMarket.test(cleaned) || relatedMarket.test(cleaned) ? ["MARKET", ...instruments] : [];
}

const uncertain = /\b(?:not|no|never|isn['’]t|aren['’]t|wasn['’]t|don['’]t|doesn['’]t|won['’]t|can['’]t|could|might|if|unless)\b/i;
const retrospectiveOrReported = /\b(?:yesterday|last (?:week|month|year)|(?:days?|weeks?|months?) ago|said|says|according to|sarcasm)\b/i;
const xQualifiedOrNonprice = /\b(?:above|below|provided|assuming|only when|as long as|gain (?:exposure|market share))\b/i;
const xAttributedView = /\b(?:analysts?|strategists?|traders?|they|he|she)\s+(?:expect|say|think|believe)s?\b/i;
const upward = /\bbullish\b/i;
const downward = /\bbearish\b/i;
const forwardMove = /^\s*(?:will|should|to)\s+(?:(rise|climb|gain|rally|break out|move up|go up)|(fall|drop|decline|sell off|break down|move down|go down))\b/i;

function combineCue(prior: LanguageCue | undefined, next: LanguageCue): LanguageCue {
  if (!prior || prior === "unclassified") return next;
  if (next === "unclassified" || prior === next) return prior;
  return "mixed";
}

export type XAbstentionReason = "guardedContext" | "noSingleSubject" | "noAttachedDirection";

// Determine ownership before breaking a sentence at commas. A lead-in or
// trailing attribution commonly occupies a separate clause. A genuine
// contrast, new sentence or semicolon can introduce a different speaker.
const doubt = /\b(?:doubt(?:s|ing|ful)?|unlikely|uncertain|unsure|unclear|whether|wouldn['’]t|shouldn['’]t|couldn['’]t|hardly|maybe|perhaps)\b/i;
const indirect = /\b(?:they|she|he|analysts?|strategists?|traders?|brokers?|desk|bank|reports?|models?|experts?|someone|everyone)\s+(?:believe|expect|think|say|argue|claim|predict|forecast|suggest|see|project|call)s?\b/i;
const alternatives = /\bor\s+(?:(?:will|should|may|could|might|to|go|move|close|finish|push|break)\s+)*(?:fall|decline|drop|rise|bounce|rally|gain|climb|sell|recover|higher|lower|down|up|red|green|bullish|bearish)\b/i;
function authorSegments(text:string) {
  return text.split(/[;!]|\.(?=\s|$)|(?<=\?)\s+|\b(?:but|while|whereas)\b/i).map(segment=>{
    const line=segment.replace(/\s+/g," ");
    return {segment,guarded:retrospectiveOrReported.test(line)||uncertain.test(line)||
      doubt.test(line)||indirect.test(line)||alternatives.test(line)||line.includes("?")};
  });
}

function analyzeStances(text: string, source?: "x", reference = false): {
  cues: Partial<Record<Instrument, LanguageCue>>; abstentionReason: XAbstentionReason | null;
} {
  const cleaned = marketText(text, source);
  const cues: Partial<Record<Instrument, LanguageCue>> = {};
  // A quoted or interrogative post is too ambiguous to classify across clauses.
  const unresolvedEntity = source === "x" && /&(?:[a-z][a-z0-9]*|#(?:[0-9]+|x[0-9a-f]+));/i.test(cleaned);
  if (unresolvedEntity || (source === "x" ? /["“”]/ : /[?"“”]/).test(cleaned) ||
      /(?:^|\s)\/s\b|\b(?:if|unless)\b/i.test(cleaned)) return { cues, abstentionReason: "guardedContext" };
  let guarded = false, singleSubject = false;
  const normalized = cleaned.replace(/\bU\.?S\.? (?=stocks|equities)/gi, "US ");
  const clauses = reference
    ? normalized.split(/[,;!\n]|\.(?=\s|$)|(?<=\?)\s+|\b(?:but|while|whereas)\b/i)
    : authorSegments(normalized).flatMap(({segment,guarded:skip})=>{
      if (!skip) return segment.split(/[,\n]/);
      if (source==="x" && stanceSubjects.some(([,subject])=>subject.test(segment))) guarded=true;
      return [];
    });
  for (const clause of clauses) {
    if (clause.includes("?") || uncertain.test(clause) || retrospectiveOrReported.test(clause) || relatedMarket.test(clause) ||
        (source === "x" && (xQualifiedOrNonprice.test(clause) || xAttributedView.test(clause)))) {
      if (source === "x" && stanceSubjects.some(([, subject]) => subject.test(clause))) guarded = true;
      continue;
    }
    const subjects = stanceSubjects.flatMap(([instrument, pattern]) => {
      const match = pattern.exec(clause);
      return match ? [{ instrument, start: match.index, end: match.index + match[0].length }] : [];
    });
    if (subjects.length !== 1) continue;
    singleSubject = true;
    const [{ instrument, start, end }] = subjects;
    const before = clause.slice(0, start);
    const after = clause.slice(end);
    let stance = after.match(/^\s*(?:(?:looks?|remains?|is|am|stays?)\s+)?(bullish|bearish)\b/i)?.[1] ??
      before.match(/\b(bullish|bearish)\s+on\s*$/i)?.[1];
    const tail = source === "x" ? after.replace(/^\s*(?:(?:[:=→–—-]|🟢|🔴)\s*)+/u, "") : after;
    const expectation = source === "x"
      ? /(?:^\s*expect(?:ing)?|\b(?:i|we)\s+expect|\b(?:i(?:['’]m| am)|we(?:['’]re| are))\s+expecting)\s+(?:the\s+)?$/i.test(before)
      : /\b(?:expect|expects|expecting)\s*$/i.test(before);
    let move = /^\s*to\b/i.test(tail) && !expectation ? null : tail.match(forwardMove);
    if (source === "x") {
      // Ticker-first headings and concise first-person calls are common on X.
      const lead = before.replace(/(?:[:=→–—-]|🟢|🔴|\s)+$/u, "");
      stance ??= tail.match(/^\s*(?:(?:still|now|very|leaning|looks?|remains?|is|stays?)\s+){0,2}(bullish|bearish)\b/i)?.[1] ??
        tail.match(/^\s*(?:bias|outlook|stance)\s*(?:is\s+|[:=]\s*)(bullish|bearish)\b/i)?.[1] ??
        lead.match(/^(?:\s*|\s*i(?:['’]m| am)\s+)(bullish|bearish)(?:\s+(?:bias|outlook|stance))?(?:\s+(?:on|for)(?:\s+the)?)?$/i)?.[1];
      if (!stance && /\b(?:i(?:['’]m|\s+am)\s+|we(?:['’]re|\s+are)\s+)?(?:going|leaning)\s+(?:long|short)\s+(?:on\s+)?$/i.test(before))
        stance = /\bshort\s+(?:on\s+)?$/i.test(before) ? "bearish" : "bullish";
      move ??= tail.match(/^\s*(?:will|should)\s+(?:(bounce|recover|push higher|break higher)|(roll over|push lower|break lower|selloff))\b/i);
      if (!stance && expectation) {
        const direction = tail.match(/^\s*(higher|lower)\b/i)?.[1]?.toLowerCase();
        if (direction) stance = direction === "higher" ? "bullish" : "bearish";
      }
    }
    stance ??= closingDirection(before, tail);
    if (!reference) stance ??= priceMoveDirection(before, tail);
    let cue: LanguageCue = "unclassified";
    if (stance) {
      cue = upward.test(stance) ? "upward" : "downward";
      if (upward.test(after) && downward.test(after)) cue = "mixed";
    } else if (move) cue = move[1] ? "upward" : "downward";
    cues[instrument] = combineCue(cues[instrument], cue);
    if (instrument !== "MARKET") cues.MARKET = combineCue(cues.MARKET, cue);
  }
  let abstentionReason: XAbstentionReason | null = null;
  if (!cues.MARKET || cues.MARKET === "unclassified") {
    abstentionReason = guarded ? "guardedContext" : singleSubject ? "noAttachedDirection" : "noSingleSubject";
  }
  return { cues, abstentionReason };
}

// Keep the existing comparison's reference model immutable. Never use its
// output to interpret new X, Instagram or Bluesky digest records.
export function frozenStance(text:string) {
  return analyzeStances(text,"x",true);
}

export function marketStances(text: string, source?: "x") {
  return analyzeStances(text, source).cues;
}

export function xStanceAnalysis(text: string) {
  return analyzeStances(text, "x");
}

/** A bounded window, with one most recent qualifying record per account for each view. */
export class BlueskyWindow {
  readonly startedAt: string;
  private readonly started: number;
  private readonly recentCursor: boolean;
  private contributions = new Map<string, Contribution>();
  private lastSequence = new Map<string, number>();
  private excludedActors: Set<string>;
  private excludedRecords: Set<string>;
  private inactiveActors = new Set<string>();
  private digest = createHash("sha256");
  private events = 0;
  private malformed = 0;
  private deletes = 0;
  private accounts = 0;
  private matched = 0;
  private filters: Record<string, number> = { originalRecords: 0, timestamp: 0, language: 0, replyOrQuote: 0, selfLabel: 0, noMarketMatch: 0, excluded: 0 };
  constructor(startedAt: string, exclusions: Exclusions = { actors: [], records: [] }, recentCursor = false) {
    this.started = Date.parse(startedAt);
    this.recentCursor = recentCursor;
    if (!Number.isFinite(this.started)) throw new Error("Invalid sample start");
    this.startedAt = new Date(this.started).toISOString();
    this.excludedActors = new Set(exclusions.actors);
    this.excludedRecords = new Set(exclusions.records);
  }
  ingest(frame: string, receivedAt: number): void {
    this.events++;
    // Hash is evidence of the received stream, not a stored or recoverable corpus.
    this.digest.update(frame).update("\n");
    let event: Record<string, unknown>;
    try {
      const envelope: unknown = JSON.parse(frame);
      if (!object(envelope) || !object(envelope.payload)) throw new Error();
      event = envelope.payload;
      if (typeof event.$type !== "string") throw new Error();
    } catch { this.malformed++; return; }
    if (!validDID(event.did) || !Number.isSafeInteger(event.seq) || Number(event.seq) < 0) { this.malformed++; return; }
    const actor = privateIdentifier(event.did);
    const sequence = Number(event.seq);
    if (event.$type.endsWith("#account")) {
      // Both flattened and nested documented account payload forms are accepted.
      const account = object(event.account) ? event.account : event;
      if (account.active === false) {
        this.inactiveActors.add(actor);
        for (const [key, value] of this.contributions) if (value.actor === actor) this.contributions.delete(key);
        this.accounts++;
      }
      return;
    }
    if (!event.$type.endsWith("#commit") || event.collection !== "app.bsky.feed.post") return;
    if (typeof event.rkey !== "string" || !/^[A-Za-z0-9._~:-]{1,512}$/.test(event.rkey)) { this.malformed++; return; }
    const recordKey = privateIdentifier(`at://${event.did}/app.bsky.feed.post/${event.rkey}`);
    if (sequence <= (this.lastSequence.get(recordKey) ?? -1)) return;
    this.lastSequence.set(recordKey, sequence);
    if (event.operation === "delete") {
      this.contributions.delete(recordKey);
      this.deletes++;
      return;
    }
    if (event.operation !== "create" && event.operation !== "update") { this.malformed++; return; }
    // An edit can remove eligibility or change the cue; never retain its previous classification.
    this.contributions.delete(recordKey);
    if (this.excludedActors.has(actor) || this.excludedRecords.has(recordKey) || this.inactiveActors.has(actor)) { this.filters.excluded++; return; }
    if (!object(event.record)) { this.malformed++; return; }
    const record = event.record;
    this.filters.originalRecords++;
    const eventTime = typeof event.time === "string" ? Date.parse(event.time) : NaN;
    const authored = typeof record.createdAt === "string" ? Date.parse(record.createdAt) : NaN;
    const earliest = this.started - (this.recentCursor ? 0 : 30_000);
    const authorUpperBound = (this.recentCursor ? eventTime : receivedAt) + 10_000;
    if (!Number.isFinite(eventTime) || !Number.isFinite(authored) || eventTime < earliest ||
        eventTime > receivedAt + 10_000 || (!this.recentCursor && receivedAt - eventTime > 30_000) ||
        authored < earliest || authored > authorUpperBound) { this.filters.timestamp++; return; }
    if (!Array.isArray(record.langs) || !record.langs.includes("en") || typeof record.text !== "string" || Buffer.byteLength(record.text) > 12_000) { this.filters.language++; return; }
    if (record.reply || (object(record.embed) && typeof record.embed.$type === "string" && record.embed.$type.includes("record"))) { this.filters.replyOrQuote++; return; }
    if (object(record.labels) && Array.isArray(record.labels.values) && record.labels.values.length > 0) { this.filters.selfLabel++; return; }
    const instruments = marketInstruments(record.text);
    if (!instruments.length) { this.filters.noMarketMatch++; return; }
    this.matched++;
    this.contributions.set(recordKey, { actor, record: recordKey, sequence, instruments, cues: marketStances(record.text) });
  }
  finish(endedAt: string, stopReason: BlueskySample["stopReason"]): BlueskySample {
    const ended = Date.parse(endedAt);
    if (!Number.isFinite(ended) || ended <= this.started || ended - this.started > 901_000) throw new Error("Invalid sample window");
    const readings = INSTRUMENTS.map((instrument): CommunityReading => {
      const actors = new Map<string, Contribution>();
      for (const c of this.contributions.values()) {
        if (!c.instruments.includes(instrument)) continue;
        if (c.sequence > (actors.get(c.actor)?.sequence ?? -1)) actors.set(c.actor, c);
      }
      const counts = emptyCounts();
      for (const c of actors.values()) counts[c.cues[instrument] ?? "unclassified"]++;
      return { instrument, participants: actors.size, distribution: actors.size >= MINIMUM_PARTICIPANTS ? counts : null };
    });
    const sample: BlueskySample = {
      schemaVersion: 1, method: BLUESKY_METHOD,
      source: { name: "Bluesky Jetstream", url: "https://bsky.network/docs/jetstream/" },
      startedAt: this.startedAt, endedAt: new Date(ended).toISOString(),
      expiresAt: new Date(ended + 24 * 60 * 60_000).toISOString(),
      durationSeconds: (ended - this.started) / 1000,
      status: readings[0].distribution ? "sampled" : "insufficient_sample", stopReason,
      receivedEvents: this.events, malformedEvents: this.malformed, filters: { ...this.filters }, deletionEvents: this.deletes,
      accountRemovals: this.accounts, matchedRecords: this.matched,
      minimumParticipants: 10, readings, sourceDigest: this.digest.digest("hex"),
      methodology: "Bounded Jetstream sample. English-tagged original posts containing an exact supported cashtag/index name or a declared financial-market phrase or selected large-cap cashtag; no replies, quotes or self-labelled posts. One most recent qualifying post per distinct account per view. Local English-language rules attach explicit forward moves or stances to a single named equity subject per clause. Questions, uncertain language, hindsight and unclear subjects are left unclassified. Updates, deletes and account removals received during the window are applied. No post text, handles or raw account identifiers saved; private exclusion hashes are retained only to honor reports.",
      limitations: [
        "Selected Bluesky discussion, not X, Instagram, all Bluesky, representative retail positioning or verified unique people. Accounts may be bots or coordinated.",
        "The rules can miss context, irony and indirect expressions. Unclassified does not mean neutral. No classifier accuracy or investment intent is established.",
        "A short capture is not a full day. Posts with absent/other language tags, replies, quotes, other tickers, old timestamps and missing stream events are excluded.",
        "Post-window changes cannot be reconciled to individual counts after identifiers are discarded; a removal report invalidates the entire sample. Samples expire after24hours and are excluded from consensus, immutable archives and model training.",
        "Each instrument uses its own matching sample. Multi-instrument posts can appear in more than one view; do not add those counts together.",
      ],
    };
    this.contributions.clear(); this.lastSequence.clear(); this.inactiveActors.clear();
    return sample;
  }
}

export type JetstreamTransfer = { wireBytes: number; decodedBytes: number; dictionaryBytes: number };
export async function collectBlueskySample(options: { seconds?: number; recentSeconds?: number; compressed?: boolean; onTransfer?: (stats: JetstreamTransfer) => void; exclusions?: Exclusions; maxEvents?: number; maxBytes?: number } = {}): Promise<BlueskySample> {
  const seconds = options.seconds ?? 120;
  const maxEvents = options.maxEvents ?? 100_000;
  const maxBytes = options.maxBytes ?? 50_000_000;
  const recentSeconds = options.recentSeconds;
  if (recentSeconds !== undefined && (options.seconds !== undefined || !Number.isInteger(recentSeconds) || recentSeconds < 60 || recentSeconds > 840))
    throw new BlueskyFailure("invalid_arguments");
  if (!Number.isFinite(seconds) || seconds < 10 || seconds > 900 || !Number.isInteger(maxEvents) || maxEvents < 1 || maxEvents > 100_000 || !Number.isInteger(maxBytes) || maxBytes < 1024 || maxBytes > 50_000_000) throw new BlueskyFailure("invalid_arguments");
  if (options.compressed && recentSeconds === undefined) throw new BlueskyFailure("invalid_arguments");
  // Pin the window before fetching the dictionary so network delay never changes the cutoff.
  const cutoff = recentSeconds === undefined ? null : Date.now() - 15_000;
  const compression = options.compressed ? await jetstreamDictionary(maxBytes) : null;
  const decoder = compression && jetstreamDecoder(compression);
  const dictionaryBytes = compression?.dictionary.length ?? 0;
  return await new Promise((resolve, reject) => {
    let window: BlueskyWindow | null = null, bytes = dictionaryBytes, events = 0, settled = false, lastReceivedAt = 0;
    let connectTimer: ReturnType<typeof setTimeout> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cursorStart = cutoff === null || recentSeconds === undefined ? null : cutoff - recentSeconds * 1000;
    let sawStart = false;
    const endpoint = new URL(BLUESKY_STREAM);
    if (cursorStart !== null) endpoint.searchParams.set("cursor", String(cursorStart * 1000));
    let socket: WebSocket;
    if (compression) endpoint.searchParams.set("zstdDictionary", String(compression.id));
    try {
      socket = new WebSocket(endpoint.href, "xrpc.v1.json");
      if (decoder) socket.binaryType = "arraybuffer";
    }
    catch { reject(new BlueskyFailure("transport")); return; }
    const stop = () => {
      settled = true;
      clearTimeout(connectTimer);
      clearTimeout(timer);
      try { socket.close(); } catch { /* A closed connection supplies no further frames. */ }
    };
    const fail = (reason: BlueskyFailureReason) => {
      if (settled) return;
      stop();
      reject(new BlueskyFailure(reason));
    };
    const finish = (reason: BlueskySample["stopReason"]) => {
      if (settled) return;
      if (cutoff !== null && reason !== "recent_window_complete") {
        if (reason === "event_limit" || reason === "byte_limit") return fail(reason);
        return fail("cursor_timeout");
      }
      if (!window || !events || Date.now() - lastReceivedAt > 30_000) return fail("stream_inactive");
      try {
        const sample = window.finish(new Date(cutoff ?? Date.now()).toISOString(), reason);
        if (sample.filters.originalRecords === 0 || sample.malformedEvents > sample.receivedEvents * 0.01) return fail("stream_schema");
        options.onTransfer?.({ wireBytes: bytes, decodedBytes: decoder?.bytes ?? bytes, dictionaryBytes });
        stop();
        resolve(sample);
      } catch { fail("stream_schema"); }
    };
    connectTimer = setTimeout(() => fail("connect_timeout"), 15_000);
    socket.addEventListener("open", () => {
      if (settled) return;
      clearTimeout(connectTimer);
      window = new BlueskyWindow(new Date(cursorStart ?? Date.now()).toISOString(), options.exclusions, cursorStart !== null);
      timer = setTimeout(() => finish("time_limit"), cursorStart === null ? seconds * 1000 : 90_000);
    });
    socket.addEventListener("message", (event) => {
      if (settled || !window) return;
      if (decoder ? !(event.data instanceof ArrayBuffer) : typeof event.data !== "string") return fail("stream_schema");
      lastReceivedAt = Date.now();
      bytes += decoder ? event.data.byteLength : Buffer.byteLength(event.data);
      if (bytes > maxBytes) return finish("byte_limit");
      let text: string;
      try { text = decoder ? decoder.decode(event.data) : event.data; }
      catch (error) { return fail(error instanceof BlueskyFailure ? error.reason : "compressed_frame"); }
      if (cursorStart !== null && cutoff !== null) {
        let when = NaN;
        try {
          const envelope = JSON.parse(text);
          if (envelope?.$type === "error") { fail("provider_rejected"); return; }
          when = Date.parse(envelope?.payload?.time);
        } catch { /* The window counts malformed frames without retaining them. */ }
        if (Number.isFinite(when)) {
          if (!sawStart && Math.abs(when - cursorStart) > 30_000) { fail("cursor_window_incomplete"); return; }
          sawStart = true;
          if (when >= cutoff) { finish("recent_window_complete"); return; }
        }
      }
      events++;
      window.ingest(text, Date.now());
      if (events >= maxEvents) finish("event_limit");
    });
    socket.addEventListener("error", () => fail("transport"));
    socket.addEventListener("close", event => {
      if (!window || cutoff === null || (event.code && event.code !== 1000 && event.code !== 1001)) fail("transport");
      else fail("cursor_window_incomplete");
    });
  });
}
