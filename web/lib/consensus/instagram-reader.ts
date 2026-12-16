/** Meta Instagram Business Discovery via Facebook Login.
 * Only read the operator-selected linked professional account. No inbox,
 * follower graph, posting permissions or access tokens in URLs. */
import { instagramCaptionText } from "./instagram-post-text.ts";
import type { NativeAnnotationCapture } from "./social-annotation-capture.ts";

export const metaVersion = "v27.0";
export type MetaSettings = { graphVersion: string; accountId: string; token: string; handles: string[] };
export type MetaIssue = "authorization" | "permissions" | "profile" | "rate_limit" | "transport" | "invalid" | "timeout" | "configuration" | "billing";
export class MetaFailure extends Error {
  readonly reason: MetaIssue;
  constructor(reason: MetaIssue) { super("Instagram check failed"); this.reason = reason; }
}
export const metaIssue = (e: unknown): MetaIssue => e instanceof MetaFailure ? e.reason : "invalid";
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new MetaFailure("invalid");
  return value as Record<string, unknown>;
};
const id = (s: unknown): s is string => typeof s === "string" && /^\d{1,25}$/.test(s);
const handle = (s: unknown): s is string => typeof s === "string" && /^[a-z0-9._]{1,30}$/.test(s);
const token = (s: unknown): s is string => typeof s === "string" && /^[\x21-\x7e]{1,2048}$/.test(s);
export function credential(input: unknown): MetaSettings {
  const s = record(input);
  if ("provider" in s || "keyRef" in s || !id(s.accountId) || !token(s.token) || typeof s.graphVersion !== "string" || !/^v\d{1,2}\.0$/.test(s.graphVersion) ||
    !Array.isArray(s.handles) || s.handles.length < 1 || s.handles.length > 20 ||
    !s.handles.every(handle) || new Set(s.handles).size !== s.handles.length) throw new MetaFailure("configuration");
  return { accountId: s.accountId, graphVersion: s.graphVersion, token: s.token, handles: s.handles };
}

/** Both providers apply the same byte ceiling, even when no length was advertised. */
export async function instagramJSON(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader(), chunks: Uint8Array[] = [];
  let count = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      count += value.byteLength;
      if (count > 512_000) throw new MetaFailure("invalid");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  try { return record(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)))); }
  catch { throw new MetaFailure("invalid"); }
}

export function instagramCaption(author: string, row: Record<string, unknown>) {
  const text = instagramCaptionText(row.caption);
  if (row.caption != null && typeof row.caption !== "string" || typeof row.timestamp !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|\+00:?00)$/.test(row.timestamp) ||
    !Number.isFinite(Date.parse(row.timestamp)) ||
    new Date(row.timestamp).toISOString().slice(0, 19) !== row.timestamp.slice(0, 19))
    throw new MetaFailure("invalid");
  return text === null ? [] : [{ author, at: Date.parse(row.timestamp), text }];
}

const deadline = () => Date.now() + 60_000;
const authError = (code: unknown, status: number): MetaIssue => {
  if (code === 190 || code === 102 || status === 401) return "authorization";
  if (code === 4 || code === 17 || code === 32 || code === 613 || status === 429) return "rate_limit";
  if (code === 10 || code === 200 || status === 403) return "permissions";
  if (status >= 500) return "transport";
  if (code === 100 || code === 110 || status === 404) return "profile";
  return "invalid";
};
async function graph(version: string, path: string, params: Record<string, string>, bearer: string, until: number) {
  const url = new URL("https://graph.facebook.com/" + version + "/" + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const left = until - Date.now();
  if (left <= 0) throw new MetaFailure("timeout");
  const signal = AbortSignal.timeout(Math.min(12_000, left));
  try {
    const res = await fetch(url.href, {
      method: "GET", credentials: "omit", redirect: "error", signal,
      headers: { Authorization: "Bearer " + bearer }
    });
    if (res.redirected || res.url && res.url !== url.href || res.ok && res.status !== 200)
      throw new MetaFailure("invalid");
    if (!res.body) throw new MetaFailure(authError(undefined, res.status));
    let data;
    try { data = await instagramJSON(res.body); }
    catch (error) { if (error instanceof MetaFailure) throw new MetaFailure(authError(undefined, res.status)); throw error; }
    if (!res.ok || "error" in data) throw new MetaFailure(authError(data.error ? record(data.error).code : undefined, res.status));
    return data;
  } catch (e) {
    if (e instanceof MetaFailure) throw e;
    throw new MetaFailure(signal.aborted ? "timeout" : "transport");
  }
}

const grants = ["pages_show_list", "pages_read_engagement", "instagram_basic", "instagram_manage_insights"];
const next = (body: Record<string, unknown>) => body.paging !== undefined && typeof record(body.paging).next === "string";
/** Select by exact, operator-supplied username, including when multiple Pages are linked.
 * Do not follow provider URLs, list unrelated account names or request Page tokens. */
export async function discoverInstagram(input: unknown): Promise<MetaSettings> {
  const req = record(input), until = deadline();
  if ("provider" in req || "keyRef" in req || !token(req.token) || !handle(req.username)) throw new MetaFailure("configuration");
  const permission = await graph(metaVersion, "me/permissions", { limit: "100" }, req.token, until);
  if (!Array.isArray(permission.data) || next(permission)) throw new MetaFailure("permissions");
  const list = permission.data.map(record);
  if (!grants.every(name => list.filter(r => r.permission === name).length === 1 &&
    list.some(r => r.permission === name && r.status === "granted"))) throw new MetaFailure("permissions");
  const matches = new Set<string>();
  const seen = new Set<string>();
  let after: string | undefined;
  for (let i = 0; i < 4; i++) {
    const page = await graph(metaVersion, "me/accounts", {
      fields: "id,instagram_business_account{id,username}", limit: "50", ...(after && { after })
    }, req.token, until);
    if (!Array.isArray(page.data) || page.data.length > 50) throw new MetaFailure("invalid");
    for (const raw of page.data) {
      const p = record(raw);
      if (!id(p.id)) throw new MetaFailure("invalid");
      if (p.instagram_business_account == null) continue;
      const ig = record(p.instagram_business_account);
      if (!id(ig.id) || typeof ig.username !== "string" || !handle(ig.username.toLowerCase())) throw new MetaFailure("invalid");
      if (ig.username.toLowerCase() === req.username) matches.add(ig.id);
    }
    if (!next(page)) break;
    const cursor = record(record(page.paging).cursors).after;
    if (i === 3 || typeof cursor !== "string" || cursor.length < 1 || cursor.length > 2048 || seen.has(cursor)) throw new MetaFailure("invalid");
    seen.add(cursor); after = cursor;
  }
  if (matches.size !== 1) throw new MetaFailure("profile");
  return credential({ graphVersion: metaVersion, token: req.token, handles: req.handles, accountId: [...matches][0] });
}

export async function instagramProfiles(input: unknown, capture?: NativeAnnotationCapture) {
  const account = credential(input), until = deadline();
  const posts: { author: string; at: number; text: string }[] = [];
  const authors = new Set<string>();
  let truncated = false, issue: MetaIssue | undefined;
  for (const requestedUsername of account.handles) {
    try {
      const annotate = capture?.acceptsInstagramHandle?.(requestedUsername) ? capture.observe : undefined;
      const selection = annotate ? "id,caption,timestamp" : "caption,timestamp";
      const fields = "business_discovery.username(" + requestedUsername + "){id,username,media.limit(10){" + selection + "}}";
      const data = await graph(account.graphVersion, account.accountId, { fields }, account.token, until);
      if (!data.business_discovery) throw new MetaFailure("profile");
      const profile = record(data.business_discovery);
      if (!id(profile.id) || authors.has(profile.id) || profile.username !== requestedUsername) throw new MetaFailure("profile");
      const media = record(profile.media);
      if (!Array.isArray(media.data) || media.data.length > 10) throw new MetaFailure("invalid");
      const author = profile.id;
      const batch = media.data.map(record).flatMap(row => instagramCaption(author, row));
      const more = next(media);
      annotate?.(null, { requestedUsername, business_discovery: profile });
      truncated ||= more;
      authors.add(author);
      posts.push(...batch);
    } catch (e) {
      issue = metaIssue(e);
      if (!["invalid", "profile"].includes(issue)) break;
    }
  }
  const unavailableAccounts = account.handles.length - authors.size;
  return { posts, accounts: account.handles.length, unavailableAccounts, truncated, ...(issue && { issue }) };
}
