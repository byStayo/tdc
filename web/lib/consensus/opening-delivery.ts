import {lstat,readFile} from "node:fs/promises";
import {join} from "node:path";
import {nextRuleTarget} from "./daily-rule-window.ts";
import {exchangeSession} from "./exchange-calendar.ts";
import {PUBLIC_OUTCOME_INDEX,validateOutcomeIndex} from "./outcome-ledger.ts";
import {scheduledPreopenSession,verifyPreopenWithMorningConfirmation} from "./preopen-receipt.ts";
import type {StudyIntakeSummary} from "./study-intake-receipt.ts";
import {newYorkDate} from "./time.ts";
import type {Family,Instrument,Snapshot} from "./types.ts";

type Cell={rule:string;family:Family;scope:Instrument;checks:readonly {instrument:Instrument;gate:string;registeredAt:string|null}[]};
type Proof="missing"|"earlier"|"confirmed"|"invalid";
type Timing="before"|"morning"|"trading"|"closed";
type Step="registration"|"check"|"missed"|"confirm"|"inspect"|"later"|"close"|"price"|"transaction"|"admission"|"accepted";
type Receipt={proof:Proof;observedAt:string|null};
const pending=(error:unknown)=>(error as NodeJS.ErrnoException)?.code==="ENOENT";

// A previous deployment can have a genuine evening receipt and still need
// a morning check. Only the existing replay verifier can establish the latter.
export async function publishedOpening(root:string,edition:string,session:string,asOf:string):Promise<Receipt>{
  try{
    try{await lstat(join(root,".consensus/private-preopen",session,edition+".json"));}
    catch(error){if(pending(error))return {proof:"missing",observedAt:null};throw error;}
    const bytes=await readFile(join(root,"public/consensus",edition+".json"));
    const {observedAt}=await verifyPreopenWithMorningConfirmation(root,session,edition,bytes,asOf);
    return {proof:newYorkDate(observedAt)===session?"confirmed":"earlier",observedAt};
  }catch{return {proof:"invalid",observedAt:null};}
}

// Only read the public identities, never the internal outcome or test label.
async function settledFunds(root:string,snapshot:Snapshot) {
  try{
    const rows:unknown=JSON.parse(await readFile(join(root,PUBLIC_OUTCOME_INDEX),"utf8"));
    validateOutcomeIndex(rows);
    const selected=rows.filter(r=>r.snapshotId===snapshot.id && r.horizon==="daily");
    const funds=new Set(selected.map(r=>r.instrument));
    if(funds.size!==selected.length || selected.some(r=>r.engineVersion!==snapshot.engineVersion || r.instrument==="MARKET"))
      return null;
    return funds;
  }catch{return null;}
}

function next(gate:string,timing:Timing,proof:Proof,fundSettled:boolean|null):Step|null {
  const entered=gate==="witnessed" || gate==="settling" || gate==="admitted";
  const scheduled=entered || gate==="registered" || gate==="needs_witness" || gate==="missed";
  if(gate==="unverified")return "check";
  if(!scheduled)return null;
  if(proof==="invalid" || (entered && proof!=="confirmed"))return "check";
  if(!entered){
    if(timing==="trading" || timing==="closed")return "missed";
    if(timing==="before")return "later";
    return proof==="confirmed"?"inspect":"confirm";
  }
  if(timing!=="closed")return gate==="witnessed"?"close":"check";
  if(gate==="settling")return "transaction";
  if(fundSettled===null)return "check";
  if(gate==="admitted")return fundSettled?"accepted":"check";
  return fundSettled?"admission":"price";
}

export const deliverySteps:Record<Step,string>={
  registration:"Verify the original registration for this rule. A missing record cannot enroll a comparison.",
  check:"Recheck the original evidence. The records disagree.",
  missed:"The opening passed without enrollment. Leave the date out.",
  confirm:"Verify the live edition before the open.",
  inspect:"The morning check passed. Check the study phase, reservation and evidence before the open.",
  later:"Verify this edition again on the trading morning if it is still current.",
  close:"Enrolled. Wait for the regular close.",
  price:"Check the first approved daily price for this ETF.",
  transaction:"Finish the pending evaluation transaction.",
  admission:"The daily outcome settled. Check selection and the holdout before counting this input.",
  accepted:"The first approved settlement includes this input."
};
const investigate=new Set<Step>(["registration","check","missed","confirm","inspect","transaction","admission"]);

/** Display only. A source can be dated correctly but still fail an evidence,
 * phase or holdout check. Never retry intake or authorize publication here. */
export async function openingDelivery(root:string,snapshot:Snapshot,target:string|null,asOf:string,groups:readonly Cell[]){
  if(!target)return null;
  const clock=exchangeSession(target);
  if(!clock || nextRuleTarget(snapshot.issuedAt)!==target || asOf>new Date().toISOString() || !/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(snapshot.id) ||
     new Date(asOf).toISOString()!==asOf || snapshot.issuedAt>asOf)throw Error("Invalid opening inspection");
  const timing:Timing=newYorkDate(asOf)<target?"before":asOf<clock.openAt?"morning":asOf<clock.closeAt?"trading":"closed";
  const receipt=await publishedOpening(root,snapshot.id,target,asOf);
  const settled=timing==="closed"?await settledFunds(root,snapshot):null;
  const rows=groups.flatMap(g=>g.checks.flatMap(c=>{
    // Registration is independent of today's feed availability. A lost
    // registration can leave a never-enrolled trial completely empty.
    const step=c.gate==="unregistered"||(!c.registeredAt&&c.gate!=="unverified")
      ?"registration" as const:next(c.gate,timing,receipt.proof,settled?.has(c.instrument)??null);
    if(!step)return [];
    return [{rule:g.rule,family:g.family,scope:g.scope,instrument:c.instrument,step}];
  }));
  const count=(s:Step)=>rows.filter(r=>r.step===s).length;
  // The live edition is evidence for other studies even when this set has
  // no eligible inputs. A previous evening's receipt cannot cover the morning.
  const confirmationDue=timing==="morning" && (receipt.proof==="missing" || receipt.proof==="earlier");
  return {target,confirmationDue,openAt:clock.openAt,closeAt:clock.closeAt,timing,...receipt,rows,
    review:rows.filter(r=>investigate.has(r.step)).length,accepted:count("accepted"),
    awaitingOpen:count("later")+count("confirm"),missingPrice:count("price"),
    needsAttention:confirmationDue || receipt.proof==="invalid" || rows.some(r=>investigate.has(r.step))};
}
export type OpeningDelivery=NonNullable<Awaited<ReturnType<typeof openingDelivery>>>;

export type OpeningWitness = { edition: string; session: string; checkedAt: string };

export function assertWitnessedBoard(
  board: {edition: string; target: string | null; asOf: string; delivery: Pick<OpeningDelivery, "target" | "proof" | "observedAt"> | null},
  witness: OpeningWitness,
) {
  const d = board.delivery;
  const market = exchangeSession(witness.session);
  if (!market || board.edition !== witness.edition || board.target !== witness.session ||
      !d || d.proof !== "confirmed" || d.target !== witness.session || !d.observedAt ||
      ![witness.checkedAt, board.asOf, d.observedAt].every(t =>
        Number.isFinite(Date.parse(t)) && new Date(t).toISOString() === t) ||
      board.asOf < witness.checkedAt || d.observedAt > witness.checkedAt ||
      newYorkDate(d.observedAt) !== witness.session || witness.checkedAt >= market.openAt)
    throw Error("The owner board does not include this confirmed opening");
}

// A repeated check can return an earlier receipt even if the clock crossed
// the bell during verification. Only the current attempt can enter studies.
export function openingCapture(issuedAt:string,session:string,observedAt:string,completedAt:string) {
  const clock=exchangeSession(session);
  if(!clock || completedAt<observedAt)throw Error("Invalid opening verification clock");
  if(completedAt>=clock.openAt)return "opening_passed";
  return scheduledPreopenSession(issuedAt,observedAt)===session
    ? "same_day_preopen" : "awaiting_same_day_confirmation";
}

// The daily board covers only its own comparisons. Other study failures
// and an unreadable receipt still need attention on this morning's run.
export function openingNeedsAttention(delivery:Pick<OpeningDelivery,"needsAttention">, studies:{
  studyIntake:Pick<StudyIntakeSummary,"status"|"failures">; trials:{failed:number};
}) {
  const {studyIntake, trials}=studies;
  return delivery.needsAttention || trials.failed>0 || studyIntake.failures>0 ||
    (studyIntake.status!=="complete" && studyIntake.status!=="empty");
}
