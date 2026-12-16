/** Optional owner-authorized Instagram Business Discovery via Zernio API v2.
 * Three GET shapes only. No account creation, refresh, pagination, posting,
 * inbox, media downloads, X or native annotation. No plaintext grant on disk. */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { instagramCaption, instagramJSON, MetaFailure, metaIssue, type MetaIssue } from "./instagram-reader.ts";

type Row = Record<string, unknown>;
type Identity = { accountId: string; profileId: string; platformUserId: string };
type Settings = { username: string; handles: string[]; keyRef: string };
type Post = { author: string; at: number; text: string };
const row = (value: unknown): Row => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new MetaFailure("invalid");
  return value as Row;
};
const match = (s: unknown, pattern: RegExp): s is string => typeof s === "string" && pattern.test(s);
const handle = (s: unknown): s is string => match(s, /^[a-z0-9._]{1,30}$/);
const lower = (s: unknown) => typeof s === "string" ? s.toLowerCase().replace(/^@/, "") : "";
const id = (s: unknown): s is string => match(s, /^\d{1,25}$/);
const ref = (s: unknown): s is string => match(s, /^[a-f0-9]{24}$/);
const limit = 10;

function settings(input: unknown, setup: boolean): Settings & { pinned?: Identity & { panel: string } } {
  const s = row(input);
  const allowed = ["provider", "username", "handles", "keyRef"];
  if (!setup) allowed.push("accountId", "profileId", "platformUserId", "panel", "registration");
  if (s.provider !== "zernio" || Object.keys(s).some(k => !allowed.includes(k)) ||
      !handle(s.username) || !match(s.keyRef, /^[a-f0-9]{32}$/) ||
      !Array.isArray(s.handles) || !s.handles.length || s.handles.length > 20 ||
      !s.handles.every(handle) || new Set(s.handles).size !== s.handles.length)
    throw new MetaFailure("configuration");
  const common = { username: s.username, handles: s.handles, keyRef: s.keyRef };
  if (setup) return common;
  if (!ref(s.accountId) || !ref(s.profileId) || !id(s.platformUserId) || !match(s.panel, /^[a-f0-9]{64}$/))
    throw new MetaFailure("configuration");
  return { ...common, pinned: { accountId: s.accountId, profileId: s.profileId,
    platformUserId: s.platformUserId, panel: s.panel } };
}

async function keychain(keyRef: string) {
  // Only the dedicated service and a locally generated nonsecret reference.
  if (process.platform !== "darwin") throw new MetaFailure("configuration");
  const { stdout } = await promisify(execFile)("/usr/bin/security", ["find-generic-password",
    "-a", keyRef, "-s", "com.bystayo.daily-consensus.instagram.zernio", "-w"],
    { timeout: 8_000, maxBuffer: 4096, encoding: "utf8" });
  return stdout.replace(/\r?\n$/, "");
}

function reason(status: number): MetaIssue {
  if (status === 401) return "authorization";
  if (status === 403) return "permissions";
  if (status === 402 || status === 409) return "billing";
  if (status === 429) return "rate_limit";
  if (status >= 500) return "transport";
  if (status === 400 || status === 404 || status === 422) return "profile";
  return "invalid";
}

function transport(secret: string, deadline: number, request: typeof fetch) {
  return async (path: string, params: Record<string, string> = {}) => {
    const url = new URL("https://api.zernio.com/v2/accounts" + path);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new MetaFailure("timeout");
    const signal = AbortSignal.timeout(Math.min(12_000, remaining));
    try {
      const res = await request(url.href, {
        method: "GET", credentials: "omit", redirect: "error", cache: "no-store", signal,
        headers: { Authorization: "Bearer " + secret, Accept: "application/json" }
      });
      if (res.status !== 200 || res.redirected || res.url && res.url !== url.href || !res.body) {
        await res.body?.cancel().catch(() => undefined);
        throw new MetaFailure(reason(res.status));
      }
      const data = await instagramJSON(res.body);
      if ("error" in data || "errors" in data || data.partial === true) throw new MetaFailure("invalid");
      return data;
    } catch (e) {
      if (e instanceof MetaFailure) throw e;
      throw new MetaFailure(signal.aborted ? "timeout" : "transport");
    }
  };
}

function more(data: Row) {
  const { hasMore, nextCursor } = row(data.pagination);
  if (hasMore === false && nextCursor === null) return false;
  if (hasMore === true && typeof nextCursor === "string" && nextCursor.length) return true;
  throw new MetaFailure("invalid");
}

function identity(account: Row, username: string): Identity {
  if (account.platform !== "instagram" || lower(account.username) !== username ||
      !ref(account.id) || !ref(account.profileId) || !id(account.platformUserId)) throw new MetaFailure("profile");
  if (account.status === "parked" || account.parkedAt != null) throw new MetaFailure("billing");
  if (account.status !== "connected" || account.isActive !== true || account.needsReconnection !== false ||
      account.isEnabled !== true || account.parkedAt !== null) throw new MetaFailure("authorization");
  const areas = account.requestedScopeAreas;
  if (!Array.isArray(areas) || !areas.every(a => ["read", "analytics", "comments_read", "messaging_read"].includes(a)) ||
      !(areas.includes("analytics") || areas.includes("read"))) throw new MetaFailure("permissions");
  return { accountId: account.id, profileId: account.profileId, platformUserId: account.platformUserId };
}

async function resolveAccount(get: ReturnType<typeof transport>, s: ReturnType<typeof settings>) {
  if (s.pinned) {
    const account = identity(await get("/" + s.pinned.accountId), s.username);
    if (account.accountId !== s.pinned.accountId || account.profileId !== s.pinned.profileId ||
        account.platformUserId !== s.pinned.platformUserId) throw new MetaFailure("profile");
    return account;
  }
  const result = await get("", { platform: "instagram", status: "connected", excludeHidden: "true", search: s.username });
  if (!Array.isArray(result.data) || more(result)) throw new MetaFailure("profile");
  const exact = result.data.map(row).filter(a => lower(a.username) === s.username);
  if (exact.length !== 1) throw new MetaFailure("profile");
  return identity(exact[0], s.username);
}

export function zernioReader(keyFor = keychain, request?: typeof fetch) {
  return async (input: unknown, setup = false) => {
    const s = settings(input, setup), deadline = Date.now() + 60_000;
    const authors = new Set<string>(), ids = new Set<string>(), posts: Post[] = [];
    const accounts = s.handles.length, provider = "zernio" as const;
    let truncated = false;
    try {
      let key: string;
      try { key = await keyFor(s.keyRef); }
      catch { throw new MetaFailure("authorization"); }
      if (!/^sk_[0-9a-fA-F]{64}$/.test(key)) throw new MetaFailure("authorization");
      const get = transport(key, deadline, request ?? fetch);
      const account = await resolveAccount(get, s);
      for (const username of s.handles) {
        const data = await get("/" + account.accountId + "/profile-lookups", { username, limit: String(limit) });
        const profile = row(data.profile);
        if (data.platform !== "instagram" || lower(profile.username) !== username ||
            !id(profile.id) || authors.has(profile.id)) throw new MetaFailure("profile");
        if (!Array.isArray(data.media) || data.media.length > limit) throw new MetaFailure("invalid");
        const capped = more(data);
        truncated ||= capped || data.media.length === limit;
        for (const item of data.media.map(row)) {
          if (!id(item.id) || ids.has(item.id) || !("caption" in item) ||
              typeof item.caption === "string" && item.caption.length > 12_000) throw new MetaFailure("invalid");
          ids.add(item.id);
          posts.push(...instagramCaption(profile.id, item));
        }
        authors.add(profile.id);
      }
      // Bind each ordered handle to its public account. A reassigned username
      // or a panel edit requires fresh approval. Never export the underlying IDs.
      const ordered = [...authors];
      const panel = createHash("sha256").update(JSON.stringify(s.handles.map((name, i) =>
        [name, ordered[i]]))).digest("hex");
      if (s.pinned && panel !== s.pinned.panel) throw new MetaFailure("profile");
      return { proof: setup ? { ...account, panel, provider } : undefined,
        delivery: { provider, posts, accounts, unavailableAccounts: 0, truncated } };
    } catch (e) {
      // No usable subsample or key material survives even a final-profile failure.
      return { proof: undefined, delivery: { provider, posts: [] as Post[], accounts, truncated: false,
        unavailableAccounts: authors.size === accounts ? accounts : accounts - authors.size, issue: metaIssue(e) } };
    }
  };
}

export const readZernio = zernioReader();
