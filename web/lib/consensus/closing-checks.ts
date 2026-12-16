/**
 * Private evidence of a successful replay, separate from the settlement ledger.
 * The board sees a timestamp and fund ids only. It never reads an outcome file.
 */
import { createHash } from "node:crypto";
import { lstat, readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { digest } from "./history.ts";
import { ETF_SYMBOLS } from "./marketparquet.ts";
import { readResearchReceipt } from "./research-price-capture.ts";

type Fund = typeof ETF_SYMBOLS[number];
export type ClosingCheck = { checkedAt: string; verified: Fund[]; eligible: Fund[] };
type Pin = { session: string; edition: string; observedAt: string; archiveSha256: string };
type Receipt = Pin & ClosingCheck & { schema: 1; inventory: string };

function check(ok: unknown): asserts ok {
  if (!ok) throw Error("Recheck the private closing evidence");
}

const canonical = (s: string) => new Date(s).toISOString() === s;
const file = (root: string, day: string) => join(root, ".consensus/private-research/closing-checks", day + ".json");
const bytesHash = (archive: Buffer) => createHash("sha256").update(archive).digest("hex");

// Weak cache invalidation only. A board receipt is never a price or model input.
// Replaying the original data is mandatory every time a result is computed.
async function inventory(root: string, day: string) {
  const dir = join(root, ".consensus/private-kibot/after-close", day);
  const state = await lstat(dir).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (!state) return digest([]);
  check(state.isDirectory() && !(state.mode & 0o077));
  const names = (await readdir(dir)).sort();
  check(names.length <= 200);
  const stamps = [];
  for (const name of names) {
    const s = await lstat(join(dir, name), { bigint: true });
    check(s.isFile() && !(s.mode & 0o077n));
    stamps.push([name, s.dev, s.ino, s.size, s.ctimeNs, s.mtimeNs].map(String));
  }
  return digest(stamps);
}

function project(data: Receipt, pin: Pin, fingerprint: string, asOf: string): ClosingCheck {
  const { checkedAt, verified, eligible } = data;
  const clock = exchangeSession(pin.session);
  check(clock && canonical(pin.observedAt) && pin.observedAt < clock.openAt &&
    canonical(checkedAt) && canonical(asOf) && clock.closeAt <= checkedAt && checkedAt <= asOf);
  const ordered = (funds: Fund[], set: readonly Fund[]) =>
    Array.isArray(funds) && digest(funds) === digest(set.filter(symbol => funds.includes(symbol)));
  check(ordered(verified, ETF_SYMBOLS) && ordered(eligible, verified));
  const clean = { checkedAt, verified, eligible };
  const expected: Receipt = { schema: 1, ...pin, inventory: fingerprint, ...clean };
  check(digest(expected) === digest(data));
  return clean;
}

/** Called under the publication lock for an owner-requested close, including a delayed completion. */
export async function saveClosingCheck(root: string, day: string, edition: string) {
  check(exchangeSession(day) && /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(edition));
  const { verifyPublicationTree } = await import("./history.ts");
  const { verifiedPrivateSession } = await import("./kibot-verified-session.ts");
  const { verifyPreopenReceipt } = await import("./preopen-receipt.ts");
  const { snapshots, current } = await verifyPublicationTree(root);
  const archive = await readFile(join(root, "public/consensus", edition + ".json"));
  const fingerprint = await inventory(root, day);
  const asOf = new Date().toISOString();
  const { observedAt, archiveSha256 } = await verifyPreopenReceipt(root, day, edition, archive, asOf);
  const result = await verifiedPrivateSession(root, snapshots, day, current.engineVersion, asOf);
  check(result.edition === edition && fingerprint === await inventory(root, day));
  const pin = { session: day, edition, observedAt, archiveSha256 };
  const verified = ETF_SYMBOLS.filter(fund => result.funds.some(r => r.instrument === fund && r.status === "resolved"));
  const eligible = verified.filter(fund => result.funds.some(r => r.instrument === fund && r.inputEligible));
  check(eligible.length === result.eligibleOutcomes);
  const receipt: Receipt = { schema: 1, ...pin, inventory: fingerprint, checkedAt: asOf, verified, eligible };
  const status = project(receipt, pin, fingerprint, asOf);
  const path = file(root, day);
  await durableDirectory(dirname(path), 0o700);
  await durableJSON(path, { receipt, sha256: digest(receipt) });
  return status;
}

export async function readClosingCheck(root: string, session: string, edition: string, observedAt: string,
  archive: Buffer, asOf: string): Promise<ClosingCheck | "review" | undefined> {
  try {
    check(exchangeSession(session));
    const path = file(root, session);
    const saved = await readResearchReceipt<{ receipt: Receipt; sha256: string }>(path);
    if (!saved) {
      const missing = await lstat(path).then(() => false, error => error.code === "ENOENT");
      check(missing);
      return;
    }
    check(digest(saved.receipt) === saved.sha256);
    // Settlement pins the first public observation. The board may instead
    // display a verified morning confirmation of the same unchanged issue.
    // Never accept an arbitrary alternate timestamp or rewrite the receipt.
    if (observedAt !== saved.receipt.observedAt) {
      const { verifyPreopenReceipt, verifyPreopenWithMorningConfirmation } = await import("./preopen-receipt.ts");
      const at = saved.receipt.checkedAt;
      const first = await verifyPreopenReceipt(root, session, edition, archive, at);
      const morning = await verifyPreopenWithMorningConfirmation(root, session, edition, archive, at);
      check(first.observedAt === saved.receipt.observedAt && morning.observedAt === observedAt &&
        first.archiveSha256 === morning.archiveSha256 && first.observedAt < observedAt);
      observedAt = first.observedAt;
    }
    const pin = { session, edition, observedAt, archiveSha256: bytesHash(archive) };
    return project(saved.receipt, pin, await inventory(root, session), asOf);
  } catch {
    return "review";
  }
}
