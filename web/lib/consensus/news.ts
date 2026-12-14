import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import { INSTRUMENTS } from "./types.ts";
import type { Signal } from "./types.ts";
import { publicDate } from "../public-normalization.ts";
import { sourceResponse, sourceChunk, sourceFailureKind, SourceMissingError } from "./source-failure.ts";

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export interface NewsStory {
  id: string;
  title: string;
  url: string;
  domain: string;
  batchAt: string;
  publishedAt: string | null;
  tone: number;
  themes: string[];
  mentions: number;
}
export interface NewsPulse {
  batchAt: string;
  sourceUrl: string;
  sourceHash: string;
  rowsScanned: number;
  matchedArticles: number;
  storyCount: number;
  publishers: number;
  positive: number;
  negative: number;
  balanced: number;
  meanTone: number | null;
  stories: NewsStory[];
  lookback?: { startedAt: string; empty: EmptyBatch[]; sha256: string };
  methodology: string;
}
const THEMES = new Set([
  "ECON_STOCKMARKET",
  "ECON_CENTRALBANK",
  "ECON_INTEREST_RATES",
  "ECON_INFLATION",
  "ECON_WORLDCURRENCIES",
  "WB_332_CAPITAL_MARKETS",
]);
const FINANCE =
  /\b(?:stocks?|equities|equity|nasdaq|dow jones|wall street|s&p|treasur(?:y|ies)|bonds?|yields?|federal reserve|fed|ecb|boe|boj|central bank|inflation|interest rates?|earnings|profits?|revenues?|liquidity|currenc(?:y|ies)|forex|ftse|dax|nikkei|hang seng|ipo)\b/i;
const clean = (s: string) =>
  s
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
export function gdeltTime(raw: string): string | null {
  if (!/^\d{14}$/.test(raw)) return null;
  const iso = `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}T${raw.slice(8, 10)}:${raw.slice(10, 12)}:${raw.slice(12, 14)}.000Z`;
  return publicDate(iso) && new Date(iso).toISOString() === iso ? iso : null;
}
function articleURL(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (
      u.protocol !== "https:" ||
      u.username ||
      u.password ||
      u.port ||
      !u.hostname.includes(".") ||
      /^(?:localhost|127\.|10\.|192\.168\.|169\.254\.)/.test(u.hostname) ||
      /(?:token|api[_-]?key|secret|password)=/i.test(u.search)
    )
      return null;
    u.hash = "";
    for (const key of [...u.searchParams.keys()])
      if (key.startsWith("utm_") || ["fbclid", "gclid"].includes(key))
        u.searchParams.delete(key);
    return u.href;
  } catch {
    return null;
  }
}
export function parseGkg(
  text: string,
  batchAt: string,
  sourceUrl: string,
  sourceHash: string,
  cutoff: string,
): NewsPulse {
  if (
    !gdeltTime(batchAt.replaceAll(/[-:.TZ]/g, "").slice(0, 14)) ||
    batchAt > cutoff
  )
    throw new Error("Invalid or future news batch");
  const seen = new Set<string>(),
    groups = new Map<string, NewsStory>();
  let rowsScanned = 0,
    matchedArticles = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    if (++rowsScanned > 100000)
      throw new Error("News batch row limit exceeded");
    const row = line.split("\t");
    if (row.length !== 27 || row[2] !== "1" || gdeltTime(row[1]) !== batchAt)
      continue;
    const themes = row[7].split(";").filter((t) => THEMES.has(t));
    if (!themes.length) continue;
    const title = clean(
      row[26].match(/<PAGE_TITLE>([\s\S]*?)<\/PAGE_TITLE>/)?.[1] ?? "",
    );
    if (!FINANCE.test(title) || title.length < 8 || title.length > 500)
      continue;
    const url = articleURL(row[4]);
    if (!url || seen.has(url)) continue;
    const toneParts = row[15].split(","),
      tone = Number(toneParts[0]);
    if (
      toneParts.length !== 7 ||
      !toneParts[0] ||
      !Number.isFinite(tone) ||
      Math.abs(tone) > 100 ||
      Number(toneParts[6]) < 50
    )
      continue;
    const rawPublished = row[26].match(
        /<PAGE_PRECISEPUBTIMESTAMP>(\d{14})<\/PAGE_PRECISEPUBTIMESTAMP>/,
      )?.[1],
      publishedAt = rawPublished ? gdeltTime(rawPublished) : null;
    if (
      rawPublished &&
      (!publishedAt ||
        publishedAt > cutoff ||
        Date.parse(cutoff) - Date.parse(publishedAt) > 48 * 3600000)
    )
      continue;
    seen.add(url);
    matchedArticles++;
    // Exact normalized headlines collapse syndication. Paraphrased duplicates may remain.
    const normalized = title
      .toLowerCase()
      .replace(/\s+[|]\s+[^|]+$/, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
    const prior = groups.get(normalized);
    if (prior) {
      prior.mentions++;
      continue;
    }
    groups.set(normalized, {
      id: createHash("sha256").update(normalized).digest("hex").slice(0, 20),
      title: title.slice(0, 200),
      url,
      domain: new URL(url).hostname.replace(/^www\./, ""),
      batchAt,
      publishedAt,
      tone,
      themes,
      mentions: 1,
    });
  }
  const stories = [...groups.values()];
  const domains = new Map<string, number[]>();
  for (const s of stories)
    domains.set(s.domain, [...(domains.get(s.domain) ?? []), s.tone]);
  const publisherMeans = [...domains.values()].map(
    (x) => x.reduce((a, b) => a + b, 0) / x.length,
  );
  return {
    batchAt,
    sourceUrl,
    sourceHash,
    rowsScanned,
    matchedArticles,
    storyCount: stories.length,
    publishers: domains.size,
    positive: stories.filter((s) => s.tone > 1).length,
    negative: stories.filter((s) => s.tone < -1).length,
    balanced: stories.filter((s) => Math.abs(s.tone) <= 1).length,
    meanTone: publisherMeans.length
      ? publisherMeans.reduce((a, b) => a + b, 0) / publisherMeans.length
      : null,
    stories: stories.sort(
      (a, b) => b.mentions - a.mentions || a.id.localeCompare(b.id),
    ),
    methodology:
      "One GDELT English-language 15-minute batch, matched to declared finance themes and headline terms; exact normalized headlines collapse syndication. Tone bins: below −1, within ±1, above +1. Mean gives each publisher equal weight. Batch time is not a verified article publication time; publisher timestamps are shown separately when supplied. This is a bounded global sample, not all news or investor sentiment. Tone is descriptive and casts no directional trading vote.",
  };
}
export function gdeltManifest(
  text: string,
  cutoff: string,
): { url: string; size: number; md5: string; at: string } {
  const rows = text
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split(/\s+/));
  const entry = rows.find(
    (r) => r.length === 3 && /\.gkg\.csv\.zip$/.test(r[2]),
  );
  if (!entry) throw new Error("No news batch in manifest");
  const [size, md5, raw] = entry,
    url = new URL(raw);
  if (!/^https?:$/.test(url.protocol)) throw Error("Invalid GDELT scheme");
  url.protocol = "https:";
  const m = url.pathname.match(/^\/gdeltv2\/(\d{14})\.gkg\.csv\.zip$/),
    at = m ? gdeltTime(m[1]) : null;
  if (
    url.hostname !== "data.gdeltproject.org" ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !at ||
    at > cutoff ||
    Date.parse(cutoff) - Date.parse(at) > 6 * 3600000 ||
    !/^\d+$/.test(size) ||
    +size < 1 ||
    +size > 12000000 ||
    !/^[a-f0-9]{32}$/.test(md5)
  )
    throw new Error("Invalid news batch manifest");
  return { url: url.href, size: +size, md5, at };
}
export function unpackGkg(data: Uint8Array, expectedName: string): string {
  let accepted = 0;
  const files = unzipSync(data, {
    filter: (file) => {
      if (
        file.name !== expectedName ||
        file.originalSize > 60000000 ||
        ++accepted > 1
      )
        throw new Error("Unexpected ZIP entry or size");
      return true;
    },
  });
  const output = files[expectedName];
  if (
    !output ||
    Object.keys(files).length !== 1 ||
    output.byteLength > 60000000
  )
    throw new Error("Invalid news archive");
  return new TextDecoder("utf-8", { fatal: true }).decode(output);
}
async function bytes(
  url: string,
  limit: number,
  fetcher: Fetcher,
  range?: string,
): Promise<Uint8Array> {
  const u = new URL(url);
  if (
    u.protocol !== "https:" ||
    u.hostname !== "data.gdeltproject.org" ||
    u.port ||
    u.search ||
    u.username ||
    u.password ||
    !/^\/gdeltv2\/(?:masterfilelist\.txt|\d{14}\.gkg\.csv\.zip)$/.test(u.pathname)
  )
    throw new Error("Unexpected GDELT source");
  const r = await sourceResponse(fetcher, url, {
    redirect: "error",
    signal: AbortSignal.timeout(20000),
    ...(range ? { headers: { Range: range } } : {}),
  });
  if (range && (r.status !== 206 || !/^bytes \d+-\d+\/\d+$/.test(r.headers.get("Content-Range") ?? ""))) {
    await r.body!.cancel().catch(() => undefined);
    throw new Error("GDELT did not return a bounded index range");
  }
  const reader = r.body!.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await sourceChunk(reader);
      if (part.done) break;
      size += part.value.byteLength;
      if (size > limit) throw new Error("GDELT download limit");
      chunks.push(part.value);
    }
  } catch (e) {
    await reader.cancel().catch(() => undefined);
    throw e;
  }
  return Buffer.concat(chunks);
}

const quarterHour = 15 * 60_000;
const signature = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const checkedWindow = "Use the newest quarter-hour with a finance match. Check up to four adjacent files from the past hour. A newer file must pass all integrity checks and contain zero matching stories before checking its predecessor.";
const timeKey = (at: string) => at.replace(/\D/g,"").slice(0,14);
const archiveURL = (at: string) => "https://data.gdeltproject.org/gdeltv2/" + timeKey(at) + ".gkg.csv.zip";

export interface GdeltReceipt {
  startedAt: string;
  index: string;
  responses: (string | null)[];
}

type EmptyBatch = { batchAt: string; rowsScanned: number; sourceHash: string };
type ReadArchive = (url: string, limit: number) => Promise<Uint8Array | null>;

function noMatchNotice(n:number) {
  return n===1 ? "The next batch had no matches." : `The next ${n} batches had no matches.`;
}

class NoFinanceMatches extends Error {
  constructor(batches: number) {
    super(`No finance stories matched the filters in ${batches === 1 ? "the latest verified batch" : "the latest "+batches+" verified batches"}. There is no tone reading.`);
  }
}

// A broken download or a changed feed layout is not evidence that the news was quiet.
function confirmReadableBatch(text: string, batchAt: string) {
  const key = timeKey(batchAt);
  let parsed = 0, titles = 0, themes = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    const row = line.split("\t"), tone = row[15]?.split(",");
    if (row.length !== 27 || !row[0].startsWith(key+"-") || row[1] !== key ||
        row[2] !== "1" || !row[3] || !/^https?:\/\//.test(row[4]) ||
        tone?.length !== 7 || tone.some(x=>!x.trim() || !Number.isFinite(Number(x))) ||
        Math.abs(Number(tone[0]))>100 || !Number.isSafeInteger(Number(tone[6])) || Number(tone[6])<0)
      throw Error("Unverified GDELT row in empty batch");
    parsed++;
    if (/<PAGE_TITLE>[\s\S]*?\S[\s\S]*?<\/PAGE_TITLE>/.test(row[26])) titles++;
    if (row[7].trim()) themes++;
  }
  if (!parsed || !titles || !themes) throw Error("Missing GDELT record fields");
}

export async function selectFinanceBatch(index: string, startedAt: string, read: ReadArchive) {
  const candidates = new Map<string, ReturnType<typeof gdeltManifest>>();
  for (const line of index.split(/\r?\n/).slice(1)) {
    if (!line.endsWith(".gkg.csv.zip")) continue;
    let manifest;
    try { manifest = gdeltManifest(line, startedAt); }
    catch { continue; } // Out of the original time, host or size limits.
    const old = candidates.get(manifest.url);
    if (old && (old.md5 !== manifest.md5 || old.size !== manifest.size))
      throw Error("Conflicting news archive manifests");
    candidates.set(manifest.url, manifest);
  }
  const newest = [...candidates.values()].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);
  const receipts: (Uint8Array | null)[] = [], empty: EmptyBatch[] = [];
  let total = 0;
  for (const { url, size, at, md5 } of newest) {
    if (empty.length && (empty.length >= 4 || Date.parse(startedAt) - Date.parse(at) > quarterHour * 4 ||
        Date.parse(empty.at(-1)!.batchAt) - Date.parse(at) !== quarterHour))
      break;
    if (total + size > 24_000_000) throw Error("News sample exceeds the bounded download");
    let zip: Uint8Array | null;
    try { zip = await read(url, size); }
    catch (err) {
      // The current batch was delivered. A failed additional lookup must not
      // revive an unrelated previous edition through the transport policy.
      if (empty.length) throw Error("Incomplete GDELT news window");
      throw err;
    }
    receipts.push(zip);
    if (!zip) {
      if (empty.length) throw Error("Missing intervening GDELT archive");
      continue; // The master list can announce a file before its ZIP is served.
    }
    total += zip.byteLength;
    if (zip.byteLength !== size || createHash("md5").update(zip).digest("hex") !== md5)
      throw Error("GDELT checksum mismatch");
    const hash = signature(zip);
    const data = unpackGkg(zip, url.split("/").at(-1)!.replace(/\.zip$/, ""));
    const pulse = parseGkg(data, at, url, hash, startedAt);
    if (!pulse.storyCount) {
      confirmReadableBatch(data, at);
      empty.push({batchAt:at,rowsScanned:pulse.rowsScanned,sourceHash:hash});
      continue;
    }
    if (!empty.length) return {pulse};
    const receipt: GdeltReceipt = { startedAt, index,
      responses: receipts.map(r => r ? Buffer.from(r).toString("base64") : null) };
    pulse.lookback = {startedAt, empty, sha256: signature(JSON.stringify(receipt))};
    pulse.methodology += " " + checkedWindow;
    return {pulse, receipt};
  }
  if (empty.length) throw new NoFinanceMatches(empty.length);
  throw Error("No recent GDELT news archive is available");
}

async function latestBatch(fetcher: Fetcher, startedAt: string) {
  const index = new TextDecoder().decode(await bytes(
    "https://data.gdeltproject.org/gdeltv2/masterfilelist.txt", 16384, fetcher, "bytes=-16384",
  ));
  return selectFinanceBatch(index, startedAt, async (url, limit) => {
    try { return await bytes(url, limit, fetcher); }
    catch (error) {
      if (error instanceof SourceMissingError) return null;
      throw error;
    }
  });
}

export function validateNewsWindow(pulse:NewsPulse, signal:Signal) {
  const window=pulse.lookback;
  if (window===undefined) {
    if (pulse.methodology?.endsWith(checkedWindow) || signal.methodology?.endsWith(checkedWindow))
      throw Error("Missing GDELT lookback");
    return;
  }
  const iso=(v:string) => typeof v==="string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)
    && Number.isFinite(Date.parse(v)) && new Date(v).toISOString()===v;
  const key=(v:string) => typeof v==="string" && /^[0-9a-f]{64}$/.test(v);
  if (!window || !iso(window.startedAt) || !iso(pulse.batchAt) || !iso(signal.source.retrievedAt) ||
      !key(window.sha256) || window.startedAt>signal.source.retrievedAt ||
      Date.parse(signal.source.retrievedAt)-Date.parse(pulse.batchAt)>quarterHour*4 ||
      Date.parse(pulse.batchAt)%quarterHour || pulse.sourceUrl!==archiveURL(pulse.batchAt) ||
      !Array.isArray(window.empty) || !window.empty.length || window.empty.length>3 ||
      !pulse.methodology.endsWith(checkedWindow) || !signal.methodology.endsWith(checkedWindow) ||
      Object.values(signal.scores).some(s=>s!==null))
    throw Error("Invalid GDELT news window");
  let t=Date.parse(pulse.batchAt)+window.empty.length*quarterHour;
  const seen=new Set([pulse.sourceHash]);
  for (const row of window.empty) {
    if (!row || !iso(row.batchAt) || Date.parse(row.batchAt)!==t || row.batchAt>window.startedAt ||
        !Number.isSafeInteger(row.rowsScanned) || row.rowsScanned<1 || row.rowsScanned>100_000 ||
        !key(row.sourceHash) || seen.has(row.sourceHash)) throw Error("Invalid newer GDELT batch");
    seen.add(row.sourceHash);
    t-=quarterHour;
  }
}

export async function collectNews(
  fetcher: Fetcher = fetch,
  root?: string,
): Promise<{ signal: Signal; pulse: NewsPulse | null }> {
  const at = new Date().toISOString();
  const signal: Signal = {
    id: "gdelt-finance-news",
    family: "news",
    title: "Global financial news tone",
    shortLabel: "News tone",
    instruments: [...INSTRUMENTS],
    status: "unavailable",
    summary: "A current financial-news sample is unavailable.",
    source: {
      name: "The GDELT Project",
      url: "https://www.gdeltproject.org/",
      retrievedAt: at,
      observedAt: null,
      releasedAt: null,
      frequency: "15-minute batch",
      attribution: "The GDELT Project · https://www.gdeltproject.org/",
      usage:
        "Open GDELT metadata, redistributed with citation and source link. Original articles remain with their publishers.",
      sha256: null,
    },
    methodology:
      "Bounded public GKG batch, finance-theme and headline filters, syndicated headline deduplication, publisher-balanced tone. No directional score inferred from tone.",
    limitation:
      "Sampled English-language global finance coverage with possible topic errors and residual syndication. This is not the full daily news cycle or sentiment toward an individual ETF.",
    series: [],
    metrics: [],
    scores: { daily: null, weekly: null, monthly: null },
    staleAfterDays: 1,
    unit: "tone",
  };
  try {
    const {pulse,receipt} = await latestBatch(fetcher, at);
    const retrievedAt = new Date().toISOString();
    const {sourceHash:hash,batchAt} = pulse;
    if (receipt && pulse.lookback) {
      signal.methodology += " " + checkedWindow;
      validateNewsWindow(pulse,{ ...signal,source:{...signal.source,retrievedAt} });
      if (root) {
        const {retainGdeltWindow}=await import("./news-window-proof.ts");
        await retainGdeltWindow(root, pulse.lookback.sha256, receipt);
      }
    }
    return {
      pulse,
      signal: {
        ...signal,
        status: "available",
        source: {
          ...signal.source,
          retrievedAt,
          observedAt: batchAt,
          sha256: hash,
        },
        summary: `${pulse.storyCount} finance ${pulse.storyCount === 1 ? "story" : "stories"} from ${pulse.publishers} ${pulse.publishers === 1 ? "publisher" : "publishers"} in the ${batchAt.slice(11, 16)} UTC batch. ` +
          (pulse.lookback ? `${noMatchNotice(pulse.lookback.empty.length)} ` : "") +
          "News tone is descriptive, not a trading call.",
        metrics: [
          {
            label: "Distinct sampled stories",
            value: pulse.storyCount,
            unit: "stories",
            date: batchAt,
          },
          {
            label: "Publishers represented",
            value: pulse.publishers,
            unit: "publishers",
            date: batchAt,
          },
          {
            label: "Publisher-balanced tone",
            value: pulse.meanTone!,
            unit: "−100 to +100",
            date: batchAt,
          },
        ],
      },
    };
  } catch (error) {
    if (error instanceof NoFinanceMatches) signal.summary=error.message;
    return { signal: {...signal, failureKind: sourceFailureKind(error)}, pulse: null };
  }
}
