import { createHash } from "node:crypto";
import { readWithOneReconnect, sourceChunk, sourceResponse, type SourceTransportError } from "./source-failure.ts";

const API = "https://getmarkethistory.com/api/v1/";

type PreviewRequest = (url: string, init?: RequestInit) => Promise<Response>;

// Only the public, raw, five-fund session requests. Catalogue, correction,
// history queries and metered requests must keep their own request budgets.
function isSessionPreview(path: string) {
  return /^bars\/stocks\/us\/(SPY|QQQ|IWM|DIA|TLT)\/1d\?hours=(regular|extended&tz=UTC(-0[89]%3A00|%2B(09|10)%3A30))&adjust=raw$/.test(path) ||
    /^stocks\/us\/(SPY|QQQ|IWM|DIA|TLT)\/gaps\?timeframe=1m&hours=extended&start=(\d{4}-\d{2}-\d{2})T0[89]%3A00%3A00\.000Z&end=\2T1[34]%3A29%3A00\.000Z$/.test(path);
}

function droppedConnection(error: SourceTransportError) {
  // A caller can also reject the response (HTTP status, redirect or
  // different URL) before returning it. Require an actual I/O failure.
  const cause = error.cause;
  if (!(cause instanceof Error) || cause.name === "AbortError" || cause.name === "TimeoutError") return false;
  const reason = cause.cause ?? cause;
  const code = (reason as NodeJS.ErrnoException).code;
  return typeof code === "string" &&
    /^(ECONNRESET|ETIMEDOUT|EPIPE|EAI_AGAIN|UND_ERR_(SOCKET|CONNECT_TIMEOUT|HEADERS_TIMEOUT|BODY_TIMEOUT))$/.test(code);
}

/** One public ticker directory per visit. Never cache prices, corporate
 * actions or an authenticated response. A failed read also ends this
 * visit for that ticker. Each consumer validates the original text. */
export class StockCatalogueVisit {
  readonly #symbols = new Map<string, Promise<string>>();
  readonly #request: PreviewRequest;
  constructor(request: PreviewRequest) { this.#request = request; }
  text(symbol:string) {
    if (!/^(SPY|QQQ|IWM|DIA|TLT)$/.test(symbol)) throw Error("Unknown price catalogue");
    const pending = this.#symbols.get(symbol);
    if (pending) return pending;
    const first = marketHistoryPreview("stocks/us/" + symbol, this.#request).then(r => r.text);
    this.#symbols.set(symbol, first);
    return first;
  }
}

export async function marketHistoryPreview(path: string, fetcher: PreviewRequest) {
  const session = isSessionPreview(path);
  const signal = AbortSignal.timeout(15000);
  const read = (key:string) => receivePreview(key,fetcher,signal,session);
  return session ? readWithOneReconnect(read, path, error => !signal.aborted && droppedConnection(error)) : read(path);
}

async function receivePreview(path:string, fetcher:PreviewRequest, signal:AbortSignal, session:boolean) {
  signal.throwIfAborted();
  const bars = path.startsWith("bars/");
  const response = await sourceResponse(fetcher, API + path, { credentials: "omit", redirect: "error",
    signal, headers: { Accept: bars ? "application/x-ndjson" : "application/json" } });
  const reader = response.body!.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    const mime = bars ? "application/x-ndjson" : "application/json";
    if ((session && (response.status !== 200 || response.redirected || (response.url && response.url !== API + path))) ||
        !response.headers.get("content-type")?.toLowerCase().includes(mime) ||
        (response.headers.has("x-bars-charged") && response.headers.get("x-bars-charged") !== "0"))
      throw new Error("Unexpected keyless response");
    for (;;) {
      const chunk = await sourceChunk(reader);
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 500000) throw new Error("Market History response exceeds the preview limit");
      chunks.push(chunk.value);
    }
  } catch (error) { await reader.cancel().catch(() => undefined); throw error; }
  finally { reader.releaseLock(); }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  return { text, sha256: createHash("sha256").update(text).digest("hex"), headers: response.headers };
}
