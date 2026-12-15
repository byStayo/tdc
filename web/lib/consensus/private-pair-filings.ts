import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { reconcileFilings } from "./paired-flow-filings.ts";
import { pairFolder, type FlowPacket } from "./paired-flow-source.ts";

const history = "93956aaab514e77b8630ef8b4fecd9e53974beb353ba3d87b24af5ef6d8f088f";
// Recomputed from the frozen SEC listings, all 40 XML files, acceptance clocks
// and the issuer and class checks. Raw values never enter the board.
const ledger = "41dbe69b22ca2a20a6ba68b7b2181ecc35cc7c9c83d79f6a3fed76235a0655ac";

export async function checkFilings(root: string, packet: FlowPacket, capture = false) {
  if (packet.sha256 !== history) throw Error("The registered ETFIQ history is required");
  const args = ["-B", "scripts/compare-pair-filings.py", ...(capture ? ["--capture"] : [])];
  const { stdout } = await promisify(execFile)("python3", args, { cwd: root, encoding: "utf8", timeout: capture ? 360_000 : 30_000 });
  const raw = stdout.trimEnd();
  const parsed = JSON.parse(raw);
  const report = reconcileFilings(packet.data.series, parsed);
  const times = Object.values(parsed).flatMap(entry => (entry as { filings: {verifiedAt:string}[] }).filings.map(f => f.verifiedAt));
  const verifiedAt = times.sort().at(-1);
  if (!verifiedAt || !Number.isFinite(Date.parse(verifiedAt))) throw Error("Missing verification time");
  return { reviewed: createHash("sha256").update(raw).digest("hex") === ledger, verifiedAt, report };
}

export type FiledProgress = ReturnType<typeof reconcileFilings> | "review" | null;

export async function filingProgress(root: string, packet: FlowPacket, at: string): Promise<FiledProgress> {
  try {
    const exists = await lstat(join(pairFolder(root), "b6-v1")).catch(error => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    if (!exists) return null;
    if (!exists.isDirectory()) return "review";
    const { reviewed, verifiedAt, report } = await checkFilings(root, packet);
    if (!reviewed || !Number.isFinite(Date.parse(at))) return "review";
    return Date.parse(verifiedAt) < Date.parse(at) ? report : null;
  } catch {
    return "review";
  }
}

export function renderFilingProgress(v: FiledProgress) {
  if (!v) return "";
  if (v === "review") return "<p>Recheck the separate quarterly filings before comparing amounts.</p>";
  const byQuarter = (end: string) => new Intl.DateTimeFormat("en-US", {
    month: "long", day: "numeric", year: "numeric", timeZone: "UTC",
  }).format(new Date(end));
  const mismatches = Array.from(new Set(v.signDifferences.map(r => r.period))).map(end => {
    const names = v.signDifferences.filter(r => r.period === end).map(r => r.ticker);
    return `The estimates and filings pointed in opposite directions for ${new Intl.ListFormat("en").format(names)} in the quarter ending ${byQuarter(end)}.`;
  });
  return `<details><summary>How closely did the daily flows match the filings?</summary>
    <p>We checked four quarters from September 2025 through August 2026. For each pair, we subtracted the inverse fund’s net sales from the long fund’s.</p>
    <table aria-label="Quarterly flow comparisons with filed sales less redemptions">
      <thead><tr><th scope="col">Quarterly total</th><th scope="col">Usable</th><th scope="col">Same sign</th><th scope="col">Amount</th></tr></thead>
      <tbody>${[v.funds, v.pairs].map((r, i) =>
        `<tr><th scope="row">${i ? "Pairs" : "Funds"}</th><td>${r.complete}/${r.expected}</td><td>${r.sameSign}/${r.complete}</td><td>${r.roundingMatches}/${r.complete}</td></tr>`).join("")}</tbody>
    </table>
    <p>Amounts must match within 50 cents per fund per trading day. Even a quarterly match can hide daily differences.</p>
    <p>${mismatches.join(" ")}
    ${v.gaps.map(r => `We excluded ${r.ticker} and its pair for the quarter ending ${byQuarter(r.period)} because ${r.missingOrderDates.length} daily readings were unavailable.`).join(" ")}</p>
    <p><a href="https://etfiq.com/methodology/flows" rel="noreferrer">ETFIQ flow estimates</a> compared with
    <a href="https://www.sec.gov/files/formn-port.pdf" rel="noreferrer">SEC Form N-PORT, item B.6</a>.</p></details>`;
}
