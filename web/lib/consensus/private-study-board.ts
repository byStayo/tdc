import { randomUUID } from "node:crypto";
import { rename, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { durableDirectory, durableJSON, syncDirectory } from "../publication-storage.ts";
import { privateJapanStatus } from "./private-japan-status.ts";
import { privateFilingStatus } from "./private-filing-status.ts";
import { privateInternationalStatus } from "./private-international-status.ts";
import { privatePriceStatus } from "./private-price-status.ts";
import { privateOptionIntake } from "./family-monitor.ts";
import { FAMILIES } from "./registry.ts";
import { auditDirectionalPanel } from "./directional-panel-evaluation.ts";
import { previewStudyInputs, type InputPreview } from "./study-input-preview.ts";
import { socialStatus } from "./private-social-status.ts";
import { privateCollectionStatus, type CollectionPin, type PendingCollection } from "./private-collection-status.ts";
import { studyReadiness } from "./study-readiness.ts";

type Intake = Awaited<ReturnType<typeof privateOptionIntake>>;
type Progress = Awaited<ReturnType<typeof studyReadiness>>;
type Replay = Awaited<ReturnType<typeof auditDirectionalPanel>>;
const text = (v: unknown) => String(v ?? "—").replaceAll("&","&amp;").replaceAll("<","&lt;")
  .replaceAll(">","&gt;").replaceAll('"',"&quot;");
const label = (family: string) => FAMILIES.find(f => f.id === family)?.label ?? family;
const ratio = (n: number | null, d: number) => d && n !== null ? n + " / " + d : "—";

type Japan=Awaited<ReturnType<typeof privateJapanStatus>>;
export function renderJapanTest(row:Japan) {
  if(!row)return "";
  const title='<h2 id="japan-test">Did Japanese yields improve the TLT forecast?</h2>';
  if(row==="review")return title+"<p>Recheck the original bond comparison before using the result.</p>";
  return title+`<p><strong>${row.researchPass?"Passed the research test.":"Did not pass the research test."}</strong>
    We compared the previous TLT session alone with the same information plus the change in Japan’s 20- and 30-year yields.
    We used the scheduled publication time and a later copy of the yield history. Earlier revisions may be missing.</p>
    <table class="research" aria-label="TLT forecast errors"><thead>
    <tr><th scope="col">ETF</th><th scope="col">Control</th><th scope="col">With yields</th><th scope="col">Gain</th></tr></thead>
    <tbody><tr><th scope="row">TLT</th><td>${row.control.toFixed(6)}</td><td>${row.international.toFixed(6)}</td>
    <td>${row.improvement.toFixed(6)}</td></tr></tbody></table>
    <p>${row.samples.toLocaleString("en-US")} sessions through November 2, 2026 included ${row.train} for training, ${row.validation}
    for validation and ${row.test} for testing. A gain above 0.01 in Brier score against every baseline is required.
    We used only dates before launch. A negative gain indicates a worse forecast.</p>`;
}

type Filings=Awaited<ReturnType<typeof privateFilingStatus>>;
export function renderFilingTest(rows:Filings) {
  if (!rows) return "";
  const title='<h2 id="filing-test">Did more company filings help?</h2>';
  if (rows==="review") return title+"<p>The filing comparison needs verification. Scores are withheld.</p>";
  const passed=rows.filter(r=>r.researchPass).length;
  return title+`<p><strong>${passed} of 4 cleared the research threshold.</strong> We tested whether a change in the number of
    companies filing an 8-K helped predict the next trading session. We excluded companies that filed a quarterly
    or annual report on the same day. The control uses only the usual reporting calendar.</p>
    <table class="research" aria-label="Effect of current reports on forecast errors"><thead>
    <tr><th scope="col">ETF</th><th scope="col">Control</th><th scope="col">With 8-Ks</th><th scope="col">Gain</th></tr></thead>
    <tbody>${rows.map(r=>`<tr><th scope="row">${text(r.fund)}</th><td>${r.control.toFixed(6)}</td><td>${r.currentReports.toFixed(6)}</td>
      <td>${r.improvement>0?"+":""}${r.improvement.toFixed(6)}</td></tr>`).join("")}</tbody></table>
    <p>Each fund had 405 training, 135 validation and 136 test sessions. The four funds shared those test dates from June 5 to December 31, 2025.
    A negative gain means the extra input increased forecast error. The required Brier improvement is more than 0.01 against each baseline.
    These dates also appear in earlier studies. No result changes a live vote.</p>`;
}

type International = Awaited<ReturnType<typeof privateInternationalStatus>>;
export function renderInternationalTest(rows: International) {
  if (!rows) return "";
  const title = '<h2 id="international-test">Did international funds help?</h2>';
  if (rows === "review") return title + "<p>The original comparison needs verification. Scores are withheld.</p>";
  const passed = rows.filter(row => row.researchPass).length;
  return title + `<p><strong>${passed} of 5 cleared the research threshold.</strong> We added the prior U.S. session’s broad ex-US return and
    regional breadth to each ETF’s own previous move. Lower Brier scores mean smaller probability errors. A positive gain means the extra inputs helped.</p>
    <table class="research" aria-label="Impact of international equity inputs on forecast errors"><thead>
    <tr><th scope="col">ETF</th><th scope="col">Control</th><th scope="col">With funds</th><th scope="col">Gain</th></tr></thead>
    <tbody>${rows.map(r => `<tr><th scope="row">${text(r.fund)}</th><td>${r.control.toFixed(6)}</td><td>${r.international.toFixed(6)}</td>
      <td>${r.improvement > 0 ? "+" : ""}${r.improvement.toFixed(6)}</td></tr>`).join("")}</tbody></table>
    <p>Per ETF we used 716 training, 239 validation and 239 test sessions. The test ran from November 13, 2025 through November 2, 2026.
    A pass requires over 0.01 less error than each of the control, a fixed 50% forecast and the training frequency.
    This historical comparison leaves all live forecasts and reserved outcomes unchanged.</p>`;
}

type Prices = Awaited<ReturnType<typeof privatePriceStatus>>|"review";
export function renderPriceComparison(report:Prices) {
  if (!report) return "";
  const heading = '<h2 id="price-checks">Price source comparison</h2>';
  if (report==="review") return heading+'<p>Verify the private price receipts before using this comparison.</p>';
  const {rows}=report;
  const opens=rows.reduce((n,r)=>n+r.opens,0), closes=rows.reduce((n,r)=>n+r.closes,0);
  const listing=rows.reduce((n,r)=>n+(r.listing??0),0);
  const payments=rows.flatMap(r=>r.payments.map(day=>r.fund+" "+day));
  const exceptions=rows.flatMap(r=>r.exceptions.map(day=>r.fund+" "+day));
  return heading+`<p>${text(report.from)} to ${text(report.through)} · SentiSense and Plover agreed on ${opens} of 105 opens and ${closes} of 105 closes.
    The table counts windows that also passed the Market History price limits, share checks and any applicable dividend adjustments.</p>
    <table aria-label="Historical price checks by ETF"><thead><tr><th scope="col">ETF</th><th scope="col">1 day</th><th scope="col">5 days</th><th scope="col">21 days</th></tr></thead>
    <tbody>${rows.map(r=>`<tr><th scope="row">${text(r.fund)}</th><td>${ratio(r.daily,21)}</td><td>${ratio(r.weekly,17)}</td><td>${ratio(r.monthly,1)}</td></tr>`).join("")}</tbody></table>
    ${exceptions.length?`<p>Failed session checks affect every window containing ${text(exceptions.join(", "))}.</p>`:""}
    ${payments.length?`<p>Verified issuer ex-dates include ${text(payments.join(", "))}.</p>`:""}
    <p>${listing} of 32 Nasdaq closing executions matched for QQQ and TLT. Neither November 27 opening auction price is verified here.
    These checks measure agreement between sources. They grant no forecast or training credit.</p>`;
}

export function renderPlatformCoverage(p:Awaited<ReturnType<typeof socialStatus>>["platforms"]){
  if(!p) return `<p>No current SentiSense check. The weekday collector needs a configured free API key.</p>`;
  const status={checked:"Matched", no_activity:"No daily reading",no_social_pair:"No paired sources", unavailable:"Delivery failed", invalid:"Unverified",
    access:"Check access",rate_limit:"Rate limit",skipped:"Skipped",timeout:"Timed out"};
  const fmt=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",dateStyle:"medium",timeStyle:"short"});
  const count=p.rows.filter(r=>r.status==="checked").length;
  return `<h3 id="platform-coverage">Social sources · ${count} of 5 ETFs</h3>
    <p>SentiSense · ${text(p.day)} in New York. Each named platform returned a share of mentions and a sentiment reading for the same day. News is excluded. The feed does not verify distinct authors, so these readings stay outside the vote.</p>
    <table aria-label="Daily social sources"><thead><tr><th>ETF</th><th>Sources with both readings</th><th>Check</th></tr></thead>
    <tbody>${p.rows.map(row=>`<tr><th scope="row">${text(row.fund)}</th><td>${text(row.sources.join(", ")||"—")}</td><td>${text(status[row.status])}</td></tr>`).join("")}</tbody></table>
    <p>Checked ${text(fmt.format(new Date(p.checkedAt)))} ET. Expires ${text(fmt.format(new Date(p.expiresAt)))} ET.</p>`;
}

const stageName = { vote:"Vote", comparison:"Comparison", input:"Input only", absent:"No input", "current-only":"Temporary" };

function renderCollection(c: PendingCollection) {
  if (!c) return "";
  if (c.status==="unverified") return "<p>Could not verify the private collection against the current edition. Its input counts are withheld.</p>";
  const checked=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",dateStyle:"medium",timeStyle:"short"}).format(new Date(c.cutoff));
  return `<section aria-label="Unpublished collection">
    <h2>Awaiting review</h2>
    <p>Collection cutoff · ${text(checked)} ET. <strong>${c.available} of ${c.total} inputs current</strong> across all scopes.
    Compared with the published edition, ${c.advanced} have newer observations, ${c.added} became available and ${c.lost} lost coverage.</p>
    <details class="collection"><summary>Compare inputs by family</summary>
      <p>Each input counts once, even when it covers several ETFs. A new download of an unchanged observation earns no update. These counts cannot enroll studies or change the score.</p>
      <table aria-label="Unpublished inputs compared with the issued edition"><thead><tr><th scope="col">Family</th>
        <th scope="col">Current</th><th scope="col">Newer</th><th scope="col">Added</th><th scope="col">Lost</th></tr></thead>
      <tbody>${c.rows.map(r=>`<tr><th scope="row">${text(label(r.family))}</th>
        <td>${ratio(r.available,r.total)}</td><td>${r.advanced}</td><td>${r.added}</td><td>${r.lost}</td></tr>`).join("")}</tbody></table>
    </details></section>`;
}

function renderMonitor(progress: Progress, replay: Replay, intake: Intake, collection: PendingCollection, prices: Prices, international: International, filings: Filings, japan: Japan) {
  const clearing = { before_cutoff:"All five reports arrived before this edition’s cutoff.",
    after_cutoff:"All five reports arrived after the cutoff. They need a later edition to qualify by time.",
    missing:"No complete report is saved.", review:"Check the private receipt." };
  const { edition, scopes, rows } = replay.monitor;
  if (edition !== replay.edition) throw Error("Study board edition mismatch");
  const market = scopes.find(s => s.instrument === "MARKET")!;
  const tracked = new Set<string>(progress.rows.map(r => r.family));
  const grid = rows.map(({ family, cells }) => {
    const target = family === "social" ? "social" : tracked.has(family) ? "study-" + family : "scores";
    const title = `<a href="#${text(target)}">${text(label(family))}</a>`;
    const content = cells.map(c => {
      const { stage, instrument, available, expected, replay:count } = c;
      const sources = stage === "current-only" ? "" : `<span>${available}/${expected} inputs</span>`;
      const pairs = count && stage !== "current-only"
        ? `<span>${count.paired} paired</span><span>${count.directional ? ratio(count.correct, count.directional) + " right" : "No calls"}</span>` : "";
      return `<td class="${stage}"><span class="ticker" aria-hidden="true">${text(instrument)}</span>
        <strong>${stageName[stage]}</strong>${sources}${c.matchedOptionPair ? "<span>+ OPRA pair</span>" : ""}${pairs}</td>`;
    }).join("");
    return `<tr data-family="${text(family)}"><th scope="row">${title}</th>${content}</tr>`;
  }).join("");
  const issued = new Intl.DateTimeFormat("en-US", { timeZone:"America/New_York", dateStyle:"medium", timeStyle:"short" }).format(new Date(replay.monitor.issuedAt));
  return `<h1>${market.voting} of ${rows.length} daily market votes</h1>
    <p>Published ${text(issued)} ET · ${market.measured} families have a market reading, including the ${market.voting} voting rules.
    Open a family to see its next requirement. Each ETF has its own inputs and eligible outcomes.</p>
    <nav><a href="#family-grid">All families</a>${prices?'<a href="#price-checks">Price checks</a>':""}${international?'<a href="#international-test">International test</a>':""}${filings?'<a href="#filing-test">News test</a>':""}${japan?'<a href="#japan-test">TLT test</a>':""}<a href="#scores">Daily replay</a><a href="#studies">Next open</a></nav>
    <div class="scope-grid">${scopes.map(({ instrument, voting, measured }) =>
      `<div><b>${text(instrument)}</b><strong>${voting}/${rows.length} votes</strong>${measured} readings</div>`).join("")}</div>
    ${renderCollection(collection)}
    <h2 id="family-grid">Daily connections</h2>
    <p>Votes enter the published score, including neutral votes. Comparisons are research readings. An input alone provides context.
    The counts under each ETF show eligible historical pairs, then correct calls out of nonzero readings. Neither count advances a forward study.</p>
    <table class="matrix" aria-label="Connections and eligible training comparisons by ETF"><thead><tr><th scope="col">Family</th>
      ${scopes.map(s => `<th scope="col">${text(s.instrument)}</th>`).join("")}</tr></thead><tbody>${grid}</tbody></table>
    ${intake ? `<p><b>OCC customer volume · ${text(intake.day)}</b> · ${clearing[intake.status]}
      This private check covers all contracts. It cannot replace a missing matched OPRA pair or add a vote.</p>` : ""}
    <p id="social"><b>Social pulse</b> · The live aggregate expires. No posts or author counts enter this archive.
    Directional testing requires a permitted sample, independent labels and a passing benchmark.</p>`;
}

// Local, self-contained and aggregate only. Never embed receipts, prices, identifiers
// for individual observations, test labels, participant counts or model parameters.
export function renderStudyBoard(progress: Progress, replay: Replay, preview?: InputPreview, intake: Intake = null,
  social?: Awaited<ReturnType<typeof socialStatus>>, collection: PendingCollection = null, prices:Prices = null, international:International = null, filings:Filings = null, japan:Japan = null) {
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
    const rule=family==="options" ? "<p>SPY compares short and long volatility against the VIX rank. The other four funds test option turnover against the relative put volatility premium. Each test has its own eligible sessions.</p>" : "";
    return `<details open id="study-${text(family)}"><summary>${text(label(family))}</summary>${rule}${rows.map(r => `<div class="study"><b>${text(r.instrument)}</b>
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
    .study .input{grid-column:1/-1;padding-top:10px;border-top:1px solid #2b3a3f}.study .input strong{display:inline-block;margin-right:9px}
    .study .missing strong,.study .review strong{color:#f3bd85}.calendar strong{color:#abc6df}
    a{color:#c9e6ff;text-underline-offset:4px}a:hover,a:focus-visible{color:white}
    nav{display:flex;gap:16px;flex-wrap:wrap;margin:18px 0}
    .scope-grid{display:grid;grid-template-columns:repeat(6,1fr);gap:4px;color:#becac9;font-size:13px}
    .scope-grid div{background:#182325;padding:12px}.scope-grid strong{display:block;font-size:16px}
    .matrix{table-layout:fixed}.matrix th:first-child{width:18%}.matrix th,.matrix td{text-align:left;vertical-align:top;overflow-wrap:anywhere}
    .matrix td{font-size:13px;color:#becac9}.matrix span{display:block}.matrix .ticker{display:none}
    .comparison strong{color:#aecff3}.matrix .input strong,.current-only strong{color:#e2d8bc}.absent strong{color:#f3bd85}
    :target{scroll-margin-top:16px}:target summary,p:target{background:#1d302a}
    @media(max-width:920px){
      .scope-grid{grid-template-columns:repeat(3,1fr)}
      .matrix,.matrix tbody,.matrix th,.matrix td{display:block}.matrix th:first-child{width:auto}
      .matrix thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
      .matrix tr{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:18px}
      .matrix th[scope=row]{grid-column:1/-1;font-size:16px}.matrix .ticker{display:block;color:#f0f3ed;font-weight:600}
    }
    @media(max-width:500px){.scope-grid,.matrix tr{grid-template-columns:repeat(2,1fr)}}
    @media(max-width:720px){.study{grid-template-columns:1fr;gap:6px}table{font-size:12px}}
    </style><main><small>THE DAILY CONSENSUS · PRIVATE · CHECKED ${text(when)} ET</small>
    ${renderMonitor(progress, replay, intake, collection, prices, international, filings, japan)}
    ${social ? `<h2 id="social-connections">Social connections</h2>
    <p>X · ${text(social.x)} &nbsp; Instagram · ${text(social.instagram)}.
    The text check looks for a clear outlook in a complete Stocktwits sample. The tag check separately compares the language with authors’ own labels. Neither check measures forecast accuracy.</p>
    <table aria-label="Private Stocktwits delivery"><thead><tr><th>ETF</th><th>Stocktwits</th><th>Text check</th><th>Tag check</th></tr></thead>
    <tbody>${social.stocktwits.map(row=>`<tr><th scope="row">${text(row.fund)}</th><td>${text(row.delivery)}</td><td>${text(row.outlook)}</td><td>${text(row.tags)}</td></tr>`).join("")}</tbody></table>
    ${social.stocktwitsExpiresAt ? `<p>Stocktwits check expires ${text(new Date(social.stocktwitsExpiresAt).toLocaleString("en-US",{timeZone:"America/New_York",dateStyle:"medium",timeStyle:"short"}))} ET.</p>` : ""}` : ""}
    ${social ? renderPlatformCoverage(social.platforms) : ""}
    ${renderPriceComparison(prices)}
    ${renderInternationalTest(international)}
    ${renderFilingTest(filings)}
    ${renderJapanTest(japan)}
    <h2 id="scores">Daily evidence replay</h2>
    <p>${replay.approvedFundSessions} eligible ETF outcomes. The balance got ${ratio(correct,n)} directions right. Always up got ${ratio(baseline,n)} on the same calls. Ties sit out. Several ETFs can share one date. This retrospective check supplies no training credit.</p>
    <table><thead><tr><th>ETF</th><th>Paired</th><th>Ties</th><th>Correct</th><th>Always up</th></tr></thead><tbody>${scores}</tbody></table>
    <h2 id="studies">${progress.readyForReview} of ${progress.cohorts} ETF studies ready for review</h2>
    <p>${new Set(progress.rows.filter(r=>r.registeredAt).map(r=>r.family)).size} families have a registered forward study. Each ETF needs its own training, validation and untouched test observations. A passing test still requires review before it can vote.</p>
    ${preview ? `<p><strong>${text(preview.matched)} of ${text(preview.rows.length)} source checks matched</strong> for ${text(preview.session ?? "the next open")}. These checks read the saved edition. They cannot enroll a study or add a vote. Enrollment requires a public confirmation on the morning of the open.</p>` : ""}
    ${groups}
    <p>Edition ${text(replay.edition)} · ${text(replay.panelVersion)} · Training prefix only</p></main></html>`;
}

export async function refreshStudyBoard(root: string, pin?: CollectionPin) {
  const directory = resolve(root, ".consensus/private-research");
  await durableDirectory(directory, 0o700);
  const progress = await studyReadiness(root);
  const replay = await auditDirectionalPanel(root);
  const preview = await previewStudyInputs(root, progress, replay.edition, replay.asOf);
  const prices=await privatePriceStatus(root,replay.asOf).catch(()=>"review" as const);
  const international = await privateInternationalStatus(root, replay.asOf).catch(() => "review" as const);
  const japan=await privateJapanStatus(root).catch(()=>"review" as const);
  const filings=await privateFilingStatus(root).catch(()=>"review" as const);
  const social = await socialStatus(root,replay.asOf);
  const collection = await privateCollectionStatus(root,replay.edition,replay.asOf,pin);
  const intake = await privateOptionIntake(root,preview.session,replay.monitor.cutoff,replay.asOf);
  await durableJSON(resolve(directory, "study-readiness.json"), { asOf: replay.asOf, ...progress, preview, optionIntake:intake });
  await durableJSON(resolve(directory, "directional-panel.json"), replay);
  const target = resolve(directory, "study-progress.html");
  const tmp = target + "." + randomUUID() + ".tmp";
  await writeFile(tmp, renderStudyBoard(progress,replay,preview,intake,social,collection,prices,international,filings,japan), { flag:"wx", mode:0o600 });
  try { await rename(tmp,target); await syncDirectory(directory); }
  finally { await unlink(tmp).catch((e: NodeJS.ErrnoException) => { if (e.code !== "ENOENT") throw e; }); }
  return { edition: replay.edition, scopes: replay.monitor.scopes, optionIntake:intake, studies:progress.studies, cohorts:progress.cohorts, ready:progress.readyForReview,
    needsReview: progress.rows.filter(r => r.stage === "private_evidence_needs_review").length,
    collection:collection?.status ?? "none", inputTarget:preview.session, inputsMatched:preview.matched, approvedFundSessions:replay.approvedFundSessions, file:target };
}
