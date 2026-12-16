import { execFile } from "node:child_process";
import { join } from "node:path";
import { isDeepStrictEqual, promisify } from "node:util";
import { readVerifiedPrivateRegularDaily } from "./free-regular-daily.ts";
import { openingEvents, validateMorningDistributions, type MorningDistribution } from "./morning-distributions.ts";
import { morningWindow, TAPE_PREFIX } from "./morning-tape.ts";
import { replayMorningTape } from "./morning-tape-source.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import type { Snapshot, Signal } from "./types.ts";

type Event = ReturnType<typeof openingEvents>[number];
type Tape = Parameters<typeof replayMorningTape>[0];
type References = Parameters<typeof replayMorningTape>[2];
type Proof = Omit<MorningDistribution, "gapAfterCash"> & { gross: string };
type View = Pick<Snapshot, "signals" | "cutoff" | "issuedAt" | "morningDistributions">;
type Interval = { timestamp: number; open: number };

function issuer(root: string, event: Event, cutoff: null): Promise<void>;
function issuer(root: string, event: Event, cutoff: string): Promise<Proof | null>;
async function issuer(root: string, event: Event, cutoff: string | null): Promise<Proof | null | void> {
  try {
    const { stdout } = await promisify(execFile)("python3", ["-B", join(root, "scripts", "morning-distribution.py"),
      event.fund, event.ex, event.pay, cutoff ? "read" : "capture", cutoff ?? "-"],
      { cwd: root, timeout: cutoff ? 45_000 : 60_000, maxBuffer: 4096 });
    const row = JSON.parse(stdout);
    if (!row && cutoff) return null;
    if (row.fund !== event.fund || row.session !== event.ex || row.pay !== event.pay)
      throw Error("Mismatched distribution");
    if (!cutoff) return;
    if (typeof row.gross !== "string") throw Error("Missing private distribution amount");
    return row;
  } catch {
    // Never forward child stdout / stderr from a failed private replay.
    throw Error("The original opening distribution could not be verified for " + event.fund);
  }
}

export async function collectMorningDistributions(root: string) {
  return Promise.all(openingEvents(new Date().toISOString()).map(async event => {
    try {
      await issuer(root, event, null);
      return { fund: event.fund, status: "confirmed" };
    } catch {
      return { fund: event.fund, status: event.optional ? "unconfirmed_optional" : "needs_review" };
    }
  }));
}

// Work from both original prices. A rounded gap cannot recover the first trade.
// Exclude a chart whose previous close already reflects a distribution. The
// original tape reader requires exact agreement with the as-traded close.
export function compareMorningCash(tape: Tape, references: References, proof: Proof,
  signal: Signal, cutoff: string): MorningDistribution {
  const { fund, session, pay, retrievedAt, sha256, gross } = proof;
  const w = morningWindow(cutoff);
  if (!w || w.session !== session || !openingEvents(cutoff).some(e=>e.fund===fund && e.pay===pay) ||
      !isDeepStrictEqual(signal, replayMorningTape(tape, fund, references, cutoff)))
    throw Error("The opening comparison requires the same verified chart");
  const first = (key: "five" | "fifteen") => {
    const rows: Interval[] = JSON.parse(Buffer.from(tape.packet[key].base64, "base64").toString("utf8"));
    return rows.find(b => b.timestamp >= w.start && b.timestamp < w.end)?.open;
  };
  const price = first("five"), previous = references.find(r => r.fund === fund)?.bars.at(-1)?.close;
  if (!price || price !== first("fifteen") || !previous || typeof gross !== "string" ||
      !/^\d{1,5}(?:\.\d{1,12})?$/.test(gross) || !(Number(gross) > 0 && Number(gross) < previous))
    throw Error("Opening prices or issuer cash do not agree");

  // Subtract gross cash from the prior close on a constant share basis.
  // Round the ratio once to a tenth of one percentage point, ties away
  // from zero. This is a cash-only comparison, never a settlement price.
  const values = [String(price), String(previous), gross];
  if (!values.every(x => /^\d{1,8}(?:\.\d{1,14})?$/.test(x))) throw Error("Unsupported price precision");
  const scale = Math.max(...values.map(x => x.split(".")[1]?.length ?? 0));
  const [trade, prior, payment] = values.map(x => {
    const [n, fraction=""] = x.split(".");
    return BigInt(n + fraction.padEnd(scale,"0"));
  });
  const base = prior - payment;
  const delta = (trade - base) * 1000n;
  const tenths = ((delta < 0n ? -delta : delta) * 2n + base) / (base * 2n);
  const gapAfterCash = Number(delta < 0n ? -tenths : tenths) / 10;
  // Enumerate only public fields. The receipt also contains private cash.
  return { fund, session, pay, retrievedAt, sha256, gapAfterCash };
}

export async function readMorningDistributions(root: string, view: View,
  report?: (fund: Event["fund"]) => void) {
  const rows: MorningDistribution[] = [];
  const { signals, cutoff } = view;
  let daily: References | undefined;
  for (const event of openingEvents(cutoff)) {
    const signal = signals.find(s => s.id === TAPE_PREFIX + event.fund);
    if (!signal) continue;
    try {
      const proof = await issuer(root, event, cutoff);
      if (!proof) continue;
      const receipt = await readResearchReceipt<Tape>(join(root, ".consensus", "private-sentisense",
        "morning-tape-v1", event.ex + "-" + event.fund + ".json"));
      if (!receipt) throw Error("Missing early trading chart");
      daily ??= await readVerifiedPrivateRegularDaily(root, cutoff);
      const row = compareMorningCash(receipt, daily, proof, signal, cutoff);
      validateMorningDistributions({ ...view, morningDistributions: [row] });
      rows.push(row);
    } catch {
      if (!report) throw Error("Cash comparison requires rechecking " + event.fund);
      report(event.fund);
    }
  }
  return rows;
}

export async function verifyMorningDistributions(root: string, view: View) {
  validateMorningDistributions(view);
  if (!view.morningDistributions) return;
  if (!isDeepStrictEqual(await readMorningDistributions(root, view), view.morningDistributions))
    throw Error("Early trading comparisons differ from verified issuer and chart originals");
}
