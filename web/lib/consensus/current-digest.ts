/** Owner-only reader for the independent weekday and manual collectors.
 * Nothing here publishes, refreshes an expiry, requests posts or opens account settings.
 */
import { join } from "node:path";
import { newsletterSources } from "../newsletter-sources.ts";
import { BLUESKY_METHOD, X_STANCE_METHOD, MINIMUM_PARTICIPANTS as minimum, type CueCounts } from "./bluesky.ts";
import { socialStatus } from "./private-social-status.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { readXTone, shortMethod } from "./sentisense-x-tone.ts";
import { cues, currentFixedSample, type SavedFixedSample, currentStockDiscussion, fresh, instant, validNatural as number, type SavedDiscussion } from "./stocktwits-reader.ts";
import { INSTRUMENTS } from "./types.ts";
import { X_POST_TEXT_METHOD } from "./x-post-text.ts";

const funds = INSTRUMENTS.slice(1);
const day = 86_400_000;
type Clock = { cutoff: string; expiresAt: string };
type Reading = { instrument: string; participants: number; counts: CueCounts | null };
type Account = {
  status?: string; provider?: string; classifier?: string; textMethod?: string; truncated?: boolean; mode?: string;
  queries?: { instrument: string; failed: boolean; truncated: boolean }[];
  readings?: Reading[]; accounts?: number; unavailableAccounts?: number;
};
type Bundle = Clock & { schemaVersion: number; x?: Account & Clock; instagram?: Account; newsletters?: Newsletter[] };
type Meta = Clock & Account & { schemaVersion: number; minimum: number; privateOnly: boolean };
type Newsletter = { name: string; feed: string; status: string; entries: { url: string; at: string }[] };
function directSample(r: Account | undefined, kind: "x" | "instagram") {
  if (r?.status !== "ok" || !Array.isArray(r.readings) || r.readings.length !== INSTRUMENTS.length ||
      r.classifier !== (kind === "x" ? X_STANCE_METHOD : BLUESKY_METHOD) ||
      kind === "x" && r.textMethod !== X_POST_TEXT_METHOD ||
      kind === "instagram" && (!number(r.accounts) || r.accounts < 1 || r.accounts > 20 || r.unavailableAccounts !== 0) ||
      !r.readings.every((x, i) => x?.instrument === INSTRUMENTS[i] &&
        number(x.participants) && x.participants <= (kind === "instagram" ? r.accounts! : 10000) &&
        (x.participants >= minimum ? cues(x.counts, x.participants) : x.counts === null))) return null;
  // A successful, capped request remains a sample. Check each cap separately.
  if (kind === "x" && r.mode === "public_search") {
    if (!Array.isArray(r.queries) || r.queries.length !== funds.length ||
        !r.queries.every((q, i) => q?.instrument === funds[i] && q.failed === false &&
          typeof q.truncated === "boolean")) return null;
  } else if (r.mode !== undefined || typeof r.truncated !== "boolean") return null;
  return r.readings.slice(1).map(({ instrument, counts }, i) => ({
    fund: instrument, counts, capped: r.mode === "public_search" ? r.queries![i].truncated : r.truncated!,
  }));
}

function newsletterCounts(bundle: Bundle | null, asOf: string, manual: boolean) {
  if (bundle?.schemaVersion !== 1 || !fresh(bundle, asOf, !manual) || !Array.isArray(bundle.newsletters) ||
      bundle.newsletters.length !== newsletterSources.length) return null;
  const rows = [];
  for (const [i, [name, host]] of newsletterSources.entries()) {
    const feed = bundle.newsletters[i];
    if (feed?.name !== name || feed.feed !== "https://" + host + "/feed" ||
        !["ok", "unavailable"].includes(feed.status) || !Array.isArray(feed.entries) || feed.entries.length > 8 ||
        feed.status !== "ok" && feed.entries.length > 0) return null;
    const links = new Set<string>();
    for (const entry of feed.entries) {
      const prefix = "https://" + host + "/p/";
      if (!instant(entry?.at) || entry.at > bundle.cutoff || Date.parse(bundle.cutoff) - Date.parse(entry.at) >= 4 * day ||
          typeof entry.url !== "string" || !entry.url.startsWith(prefix) ||
          !/^[a-z0-9][a-z0-9-]{0,255}$/.test(entry.url.slice(prefix.length)) || links.has(entry.url)) return null;
      links.add(entry.url);
    }
    rows.push({ name, articles: feed.status === "ok" ? links.size : null });
  }
  return { cutoff: bundle.cutoff, expiresAt: bundle.expiresAt, rows };
}

export async function currentDigest(root: string, asOf: string) {
  if (!instant(asOf)) throw Error("Invalid digest clock");
  const folder = join(root, ".editorial");
  const load = <T>(name: string) => readResearchReceipt<T>(join(folder, name + ".json")).catch(() => null);
  const [bundle, weekday, stock, ig, xEntities, status, equalDepth] = await Promise.all([
    load<Bundle>("following-digest"), load<Bundle>("newsletter-digest"), load<SavedDiscussion>("stocktwits-current"),
    load<Meta>("instagram-current"), readXTone(root, asOf).catch(() => null), socialStatus(root, asOf),
    load<SavedFixedSample>("stocktwits-sample"),
  ]);
  const newsletters = [newsletterCounts(weekday, asOf, false), newsletterCounts(bundle, asOf, true)]
    .filter(r => r !== null).sort((a, b) => b.cutoff.localeCompare(a.cutoff))[0] ?? null;
  const stocktwits = currentStockDiscussion(stock, asOf);
  const recentSample = currentFixedSample(equalDepth, asOf);
  const active = bundle?.schemaVersion === 1 && fresh(bundle, asOf, false) ? bundle : null;
  const x = active?.x && fresh(active.x, asOf) && active.x.cutoff <= active.cutoff &&
    active.expiresAt <= active.x.expiresAt ? { cutoff: active.x.cutoff, expiresAt: active.expiresAt,
      rows: directSample(active.x, "x") } : null;
  const newer = ig && fresh(ig, asOf) && (!active || ig.cutoff >= active.cutoff);
  const instagram = newer ? ig.schemaVersion === 1 && ig.privateOnly === true && ig.minimum === minimum ?
      { cutoff: ig.cutoff, expiresAt: ig.expiresAt, rows: directSample(ig, "instagram"), managed: ig.provider === "zernio" } : null :
    active ? { cutoff: active.cutoff, expiresAt: active.expiresAt, rows: directSample(active.instagram, "instagram"), managed: active.instagram?.provider === "zernio" } : null;
  const accounts = { x: status.x, access: status.xAccess, instagram: status.instagram, weekday: status.weekdayInstagram };
  const delivered = [status.bluesky, newsletters, stocktwits, recentSample, xEntities, x?.rows && x, instagram?.rows && instagram]
    .flatMap(r => r ? [r.expiresAt] : []);
  return {
    privateOnly: true, asOf, firstExpiry: delivered.sort()[0] ?? null, voting: false,
    accounts, newsletters, ...(status.bluesky && { bluesky: status.bluesky }),
    nativeX: x?.rows ? { ...x, rows: x.rows, source: active?.x?.mode === "public_search" ? "Public search" : "Following" } : null, nativeInstagram: instagram?.rows ? { ...instagram, rows: instagram.rows } : null,
    sentisenseX: xEntities && { day: xEntities.day, checkedAt: xEntities.checkedAt,
      ...(xEntities.method === shortMethod && { completedDaysOnly: true }),
      expiresAt: xEntities.expiresAt, rows: xEntities.rows, trading: xEntities.trading, multiple: xEntities.multiple },
    stocktwits, recentSample,
  };
}
