import { randomUUID } from "node:crypto";
import { rename, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { durableDirectory, durableJSON, syncDirectory } from "../publication-storage.ts";
import { FAMILIES } from "./registry.ts";
import { auditDirectionalPanel } from "./directional-panel-evaluation.ts";
import { previewStudyInputs, type InputPreview } from "./study-input-preview.ts";
import { studyReadiness } from "./study-readiness.ts";

type Progress = Awaited<ReturnType<typeof studyReadiness>>;
type Replay = Awaited<ReturnType<typeof auditDirectionalPanel>>;
const text = (v: unknown) => String(v ?? "—").replaceAll("&","&amp;").replaceAll("<","&lt;")
  .replaceAll(">","&gt;").replaceAll('"',"&quot;");
const label = (family: string) => FAMILIES.find(f => f.id === family)?.label ?? family;
const ratio = (n: number | null, d: number) => d && n !== null ? n + " / " + d : "—";

// Local, self-contained and aggregate only. Never embed receipts, prices, identifiers
// for individual observations, test labels, participant counts or model parameters.
export function renderStudyBoard(progress: Progress, replay: Replay, preview?: InputPreview) {
  const when = new Intl.DateTimeFormat("en-US", {timeZone:"America/New_York", dateStyle:"medium",timeStyle:"short"}).format(new Date(replay.asOf));
  const n = replay.combined.reduce((v,r) => v+r.directional,0);
  const correct = replay.combined.reduce((v,r) => v+r.correct,0);
  const baseline = replay.combined.reduce((v,r) => v+Math.round((r.alwaysUpAccuracy ?? 0)*r.directional),0);
  const stages: Record<string,string> = {
    collecting_train:"Collecting training data", collecting_validation:"Collecting validation data",
    collecting_test:"Collecting test data", private_evidence_needs_review:"Check evidence",
    not_registered:"Registration missing", failed_gates:"Did not qualify", ready_for_review:"Ready for review",
  };
  const scores = replay.combined.map(r => `<tr><th scope="row">${text(r.instrument)}</th><td>${r.paired}</td><td>${r.neutral}</td>
    <td>${ratio(r.correct,r.directional)}</td><td>${ratio(Math.round((r.alwaysUpAccuracy ?? 0)*r.directional),r.directional)}</td></tr>`).join("");
  if (preview && (preview.edition !== replay.edition || preview.asOf !== replay.asOf)) throw Error("Study board input date mismatch");
  const inputs = new Map(preview?.rows.map(r => [r.family + "/" + r.instrument, r]));
  const states = { matched:"Source checked", calendar:"Release window", missing:"Missing input", review:"Verify source" };
  const diagnostic = (key: string) => {
    const p = inputs.get(key);
    return p ? `<div class="input ${p.state}"><strong>${states[p.state]}</strong> ${text(p.detail)}</div>` : "";
  };
  const groups = [...new Set(progress.rows.map(r => r.family))].map(family => {
    const rows = progress.rows.filter(r => r.family === family);
    return `<details open><summary>${text(label(family))}</summary>${rows.map(r => `<div class="study"><b>${text(r.instrument)}</b>
      <div><strong>${text(stages[r.stage] ?? r.stage)}</strong><br>${text(r.confirmed)} confirmed · ${text(r.enrolled)} enrolled</div>
      <div>Training <b>${ratio(r.train,300)}</b><br>Validation ${ratio(r.validation,100)} · Test ${ratio(r.test,100)}</div>
      <div>${r.blockers.map(text).join(" ") || "Review the verified inputs and frozen decision before any release."}</div>
      ${diagnostic(r.family + "/" + r.instrument)}
      </div>`).join("")}</details>`;
  }).join("");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
    <title>Study progress · The Daily Consensus</title><style>
    *{box-sizing:border-box}body{margin:auto;padding:clamp(16px,4vw,48px);max-width:1160px;background:#0d1214;color:#f0f3ed;font:15px/1.55 system-ui;font-variant-numeric:tabular-nums}
    small,strong,summary{color:#a2d5bb}h1,h2,summary{letter-spacing:-.025em;line-height:1.12}h1{font-size:clamp(28px,5vw,46px);margin:14px 0}h2{margin:36px 0 12px}
    p,.study{color:#becac9}p{max-width:78ch}table{width:100%;border-collapse:collapse;text-align:right}th,td{padding:10px 3px;border-bottom:1px solid #2b3a3f}
    th:first-child{text-align:left}summary{cursor:pointer;font-size:18px;font-weight:600;padding:16px 0}details{border-top:1px solid #2b3a3f}
    .study{display:grid;grid-template-columns:60px 1fr 1.25fr 1.65fr;gap:14px;padding:14px;background:#141d20;margin-bottom:5px;font-size:14px}b{color:#f0f3ed}
    .input{grid-column:1/-1;padding-top:10px;border-top:1px solid #2b3a3f}.input strong{display:inline-block;margin-right:9px}
    .missing strong,.review strong{color:#f3bd85}.calendar strong{color:#abc6df}
    @media(max-width:720px){.study{grid-template-columns:1fr;gap:6px}table{font-size:12px}}
    </style><main><small>THE DAILY CONSENSUS · PRIVATE · ${text(when)} ET</small>
    <h1>${progress.readyForReview} of ${progress.cohorts} ETF studies ready for review</h1>
    <p>${progress.studies} signal families have studies to track. Each ETF needs its own training, validation and untouched test observations. A passing test still requires review before it can vote.</p>
    <h2>Daily evidence replay</h2>
    <p>${replay.approvedFundSessions} eligible ETF outcomes. The balance got ${ratio(correct,n)} directions right. Always up got ${ratio(baseline,n)} on the same calls. Ties sit out. Several ETFs can share one date. This retrospective check supplies no training credit.</p>
    <table><thead><tr><th>ETF</th><th>Paired</th><th>Ties</th><th>Correct</th><th>Always up</th></tr></thead><tbody>${scores}</tbody></table>
    <h2>What each study still needs</h2>
    ${preview ? `<p><strong>${text(preview.matched)} of ${text(preview.rows.length)} source checks matched</strong> for ${text(preview.session ?? "the next open")}. These checks read the saved edition. They cannot enroll a study or add a vote. Enrollment requires a public confirmation on the morning of the open.</p>` : ""}
    ${groups}
    <p>Edition ${text(replay.edition)} · ${text(replay.panelVersion)} · Training prefix only</p></main></html>`;
}

export async function refreshStudyBoard(root: string) {
  const directory = resolve(root, ".consensus/private-research");
  await durableDirectory(directory, 0o700);
  const progress = await studyReadiness(root);
  const replay = await auditDirectionalPanel(root);
  const preview = await previewStudyInputs(root, progress, replay.edition, replay.asOf);
  await durableJSON(resolve(directory, "study-readiness.json"), { asOf: replay.asOf, ...progress, preview });
  await durableJSON(resolve(directory, "directional-panel.json"), replay);
  const target = resolve(directory, "study-progress.html");
  const tmp = target + "." + randomUUID() + ".tmp";
  await writeFile(tmp, renderStudyBoard(progress,replay,preview), { flag:"wx", mode:0o600 });
  try { await rename(tmp,target); await syncDirectory(directory); }
  finally { await unlink(tmp).catch((e: NodeJS.ErrnoException) => { if (e.code !== "ENOENT") throw e; }); }
  return { edition: replay.edition, studies:progress.studies, cohorts:progress.cohorts, ready:progress.readyForReview,
    needsReview: progress.rows.filter(r => r.stage === "private_evidence_needs_review").length,
    inputTarget:preview.session, inputsMatched:preview.matched, approvedFundSessions:replay.approvedFundSessions, file:target };
}
