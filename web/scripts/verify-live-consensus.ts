import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { openingGap } from "../lib/consensus/opening-gap.ts";
import { nextRuleTarget } from "../lib/consensus/daily-rule-window.ts";
import { asIssuedConsensus } from "../lib/consensus/as-issued.ts";
import { assertWitnessedBoard, openingCapture, openingNeedsAttention } from "../lib/consensus/opening-delivery.ts";
import { PUBLIC_ORIGIN, recordPreopenReceipt, scheduledOpening } from "../lib/consensus/preopen-receipt.ts";
import { enrollWitnessedStudies } from "../lib/consensus/secondary-studies.ts";
import { studyIntake } from "../lib/consensus/study-intake-receipt.ts";
import { QUARTERLY_PRICE_FILE } from "../lib/consensus/quarterly-price-check.ts";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { HORIZONS, INSTRUMENTS, type Snapshot } from "../lib/consensus/types.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const file = (path: string) => readFile(new URL("../" + path, import.meta.url));
async function live(path: string) {
  const response = await fetch(PUBLIC_ORIGIN + path, {
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Public ${path} returned HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

type OwnerBoardMode = "save" | "weekday_preparation";
export async function verify(snapshot: Snapshot, session?: string, mode: OwnerBoardMode = "save") {
  const health = JSON.parse((await live("/api/health")).toString());
  if (health.status !== "ready" || health.consensus?.edition !== snapshot.id || health.research?.status !== "ok" ||
      INSTRUMENTS.some(symbol => symbol !== "MARKET" && health.reports?.[symbol]?.status !== "ok"))
    throw new Error(`Public health or reports differ from the expected edition ${snapshot.id}`);
  const verified = new Map<string, Buffer>();
  for (const name of [snapshot.id + ".json", "index.json", "outcomes.json", "outcome-selection.json"]) {
    const path = "/consensus/" + name;
    const [current, expected] = await Promise.all([live(path), file("public" + path)]);
    if (!current.equals(expected)) throw new Error(`Live bytes differ for ${path}`);
    if (session && (name === snapshot.id + ".json" || name === "index.json")) verified.set(name, current);
  }
  // A deployment check also verifies the historical comparison. Pre-open witnesses only depend on as-issued evidence.
  if (!session) {
    const [current, expected] = await Promise.all([live(QUARTERLY_PRICE_FILE), file("public" + QUARTERLY_PRICE_FILE)]);
    if (!current.equals(expected)) throw new Error("The live historical ETF price comparison differs from this release");
  }
  const mismatches: string[] = [];
  for (const symbol of INSTRUMENTS) {
    const reports = await Promise.all(HORIZONS.map(async horizon => {
      const report = JSON.parse((await live(`/api/consensus?symbol=${symbol}&horizon=${horizon}`)).toString());
      return report.edition === snapshot.id && report.consensusBasis === "as-issued" &&
        isDeepStrictEqual(report.consensus, asIssuedConsensus(snapshot, symbol, horizon));
    }));
    reports.forEach((matched, i) => { if (!matched) mismatches.push(`${symbol}/${HORIZONS[i]}`); });
  }
  if (mismatches.length) throw new Error("Live consensus differs from the saved edition for " + mismatches.join(", "));
  const observedAt = new Date().toISOString();
  const preopen = session ? await recordPreopenReceipt(root, session, snapshot.id,
    verified.get(snapshot.id + ".json")!, verified.get("index.json")!, observedAt) : undefined;
  // A weekend or evening deployment proves the archive was public. It cannot
  // substitute for the independent check on the target New York morning.
  const capture = session ? openingCapture(snapshot.issuedAt, session, observedAt, new Date().toISOString()) : undefined;
  const studies = session && preopen && capture === "same_day_preopen"
    ? await enrollWitnessedStudies(root, session, snapshot.id) : undefined;
  // A public byte match is independent of enrollment. Re-open the saved
  // issue under the same publication lock. Report missing study entries
  // without replacing a successful live receipt with a verification failure.
  let opening;
  let openingBalance;
  if (capture === "same_day_preopen" && session && preopen) {
    try {
      const { recordOpeningBalance } = await import("../lib/consensus/opening-balance-source.ts");
      const balance = await recordOpeningBalance(root,snapshot.id,session);
      // The figures belong only on the local board. A diagnostic failure never replaces
      // the website witness or authorizes a new publication.
      openingBalance = balance.status === "recorded" ? { status:balance.status, session,
        recordedAt:balance.recordedAt, complete:balance.funds.filter(f => f.full.used===14).length } :
        { status:balance.status };
    } catch {
      openingBalance = {status:"review"};
      console.error("Check the private pre-open comparison. No new result was counted.");
    }
  }
  if(capture==="opening_passed"){
    opening={needsAttention:true,status:capture,edition:snapshot.id,target:session};
  }else if(capture==="same_day_preopen"){
    try{
      if(!studies || !session)throw Error("Missing morning intake");
      const witness = {edition:snapshot.id, session, checkedAt:observedAt};
      // The weekday harvest already saves the full board with the pending
      // draft. A standalone check has no subsequent preparation to do so.
      const board = mode === "weekday_preparation"
        ? await (await import("../lib/consensus/daily-rule-board.ts")).dailyRuleBoard(root,snapshot.id,new Date().toISOString())
        : await (await import("../lib/consensus/private-study-board.ts")).refreshOpeningBoard(root,witness);
      assertWitnessedBoard(board,witness);
      const d=board.delivery;
      if(!d)throw Error("Missing morning delivery proof");
      opening={edition:board.edition,target:d.target,proof:d.proof,expectedByDate:board.eligible,enrolled:board.enrolled,
        needsAttention:openingNeedsAttention(d,studies),review:d.review,missing:d.rows.filter(r=>r.step!=="close")};
    }catch{
      opening={needsAttention:true,status:"replay_failed"};
    }
  }
  if(opening?.needsAttention){
    process.exitCode=2;
    console.error(capture==="opening_passed"
      ? "Public edition verified. The opening passed before this check finished. No new enrollment."
      : "Public edition verified. Check private opening records before counting comparisons.");
  }
  console.log(JSON.stringify({ edition: snapshot.id, health: health.status, reports: INSTRUMENTS.length,
    matchedPublicFiles: session ? 4 : 5, matchedConsensusViews: INSTRUMENTS.length * HORIZONS.length, preopen, capture, opening, openingBalance,
    ...(studies ?? { secondaryFamilies: {} }) }));
}

// Callers recording a witness must already own the publication lock.
export async function verifyBeforeOpening(snapshot:Snapshot, session:string, mode: OwnerBoardMode = "save") {
  try { await verify(snapshot, session, mode); }
  catch (error) {
    // Keep the original public verification failure fatal. No retry, receipt
    // substitution or private enrollment is authorized by this diagnostic.
    const intake = studyIntake({ phase: "preopen", session, edition: snapshot.id });
    intake.observe("all")("verification_failed");
    console.error("Private pre-open study intake", JSON.stringify(await intake.save(root)));
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [option, explicitSession, ...extra] = process.argv.slice(2);
  if (extra.length || (option === "--record-preopen" ? !explicitSession :
      option === "--scheduled-preopen" ? !!explicitSession : option !== undefined))
    throw new Error("Usage: consensus:verify-live [--record-preopen YYYY-MM-DD | --scheduled-preopen]");
  const readCurrent = async (): Promise<Snapshot> => JSON.parse((await file("lib/consensus/current.json")).toString());
  if (!option) {
    await verify(await readCurrent());
  } else {
    const release = await acquirePublicationLock(root, "public-preopen-verification");
    let failure;
    try {
      const snapshot = await readCurrent();
      const checkedAt = new Date().toISOString();
      const scheduled = explicitSession ? undefined : scheduledOpening(snapshot.issuedAt, checkedAt);
      const session = explicitSession ?? scheduled?.session;
      if (session) {
        await verifyBeforeOpening(snapshot, session, scheduled ? "weekday_preparation" : "save");
      } else {
        const gap = openingGap(nextRuleTarget(snapshot.issuedAt), checkedAt);
        const skipped = { ...scheduled, edition: snapshot.id, ...(gap && { publicationGap: gap }) };
        if (scheduled?.status === "closed") console.log(JSON.stringify(skipped));
        else {
          console.error("No morning verification for a scheduled opening", JSON.stringify(skipped));
          process.exitCode = 2;
        }
      }
    } catch (error) {
      failure = { error };
      throw error;
    } finally {
      await finishPublicationLock(release, failure);
    }
  }
}
