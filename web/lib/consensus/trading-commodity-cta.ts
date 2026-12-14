import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { durableDirectory } from "../publication-storage.ts";
import { CTA_REFERENCE_SYMBOLS, type CtaReference } from "./cta-reference.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { digest } from "./history.ts";
import { ctaReport } from "./kibot-session-witnesses.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { arcaCloses, retainedTradingCommodity } from "./trading-commodity.ts";

type Price = { session: string; open: number; close: number };
export function checkArcaSummary(bars: Price[], rows: CtaReference["rows"], fund: typeof CTA_REFERENCE_SYMBOLS[number]) {
  const reference = rows.filter(r => r.symbol === fund);
  if (!bars.length || reference.length !== bars.length || new Set(bars.map(r => r.session)).size !== bars.length)
    throw Error("Missing or duplicate Arca comparison");
  const compared = bars.map(bar => {
    const matches = reference.filter(r => r.session === bar.session);
    const r = matches[0], clock = exchangeSession(bar.session);
    if (matches.length !== 1 || !clock || clock.openAt !== r.openAt || clock.closeAt !== r.closeAt ||
      !Number.isFinite(Date.parse(r.summaryAt)) || Date.parse(r.summaryAt) < Date.parse(clock.closeAt) + 240 * 60_000 ||
      ![bar.open, bar.close, r.open, r.close].every(n => Number.isFinite(n) && n > 0))
      throw Error("Incomplete Arca listing summary");
    return {
      day: bar.session, open: bar.open === r.open, close: bar.close === r.close,
      within: Math.abs(bar.open / r.open - 1) * 10000 <= 3 + 1e-10, sign: Math.sign(bar.close - bar.open) === Math.sign(r.close - r.open)
    };
  });
  return {
    fund, sessions: bars.length, opensEqual: compared.filter(c => c.open).length, opensWithinLimits: compared.filter(c => c.within).length,
    closesEqual: compared.filter(c => c.close).length, sameDirection: compared.filter(c => c.sign).length,
    differences: compared.filter(c => !c.within || !c.close || !c.sign)
  };
}

/** Replay raw CTA in sequence. There is no automatic bulk download during publication. */
export async function compareArcaHistory(root: string, through: string, collect = false) {
  const sample = await retainedTradingCommodity(root, through);
  const folder = join(root, ".consensus/private-trading-commodity/cta");
  if (collect) await durableDirectory(folder, 0o700);
  const tape: CtaReference["rows"] = [];
  const files = [];
  for (const { session } of sample[0].bars) {
    if (session === "2026-11-27") {
      const saved = await arcaCloses(root);
      tape.push(...saved);
      files.push({ session, retained: digest(saved) });
      continue;
    }
    const earlier = join(root, ".consensus/private-kibot/sources", session);
    const previous = await readResearchReceipt(join(earlier, "cta.json"));
    const directory = previous ? earlier : join(folder, session);
    if (!previous && collect) await durableDirectory(directory, 0o700);
    for (const path of previous ? [directory] : [folder, directory]) {
      const stat = await lstat(path);
      if (!stat.isDirectory() || (stat.mode & 0o077)) throw Error("Require private CTA directory");
    }
    // The manual archive replay can afford longer than the morning publisher.
    const report = await ctaReport(directory, session, collect && !previous, (url, init) =>
      fetch(url, { ...init, signal: AbortSignal.timeout(180_000) }));
    const captured = Date.parse(report.capturedAt);
    if (!Number.isFinite(captured) || captured > Date.now() || report.rows.some(r => Date.parse(r.summaryAt) > captured))
      throw Error("CTA retained file has an invalid clock");
    files.push({ session, sha256: report.sha256 });
    tape.push(...report.rows);
  }
  const byFund = CTA_REFERENCE_SYMBOLS.map(f => checkArcaSummary(sample.find(s => s.fund === f)!.bars, tape, f));
  return {
    through, sessions: files.length, scope: "private_arca_participant_summary", byFund,
    pages: digest(sample.map(s => s.sha256)), sources: digest({ files, pages: sample.map(s => s.sha256) }), settlements: 0
  };
}
