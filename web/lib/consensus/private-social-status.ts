import { join } from "node:path";
import { readFundDelivery } from "../bluesky-private.ts";
import { checkedAuthorTags, type TagCheck } from "./author-tag-check.ts";
import { checkedLanguageTrial, type LanguageTrial } from "./private-author-language.ts";
import { xAccessStatus } from "./x-access.ts";
import { readWsbCheck } from "./marketgrep-coverage.ts";
import {xToneDelivery} from "./sentisense-x-tone.ts";
import { readSocialContinuity, readSourceCoverage } from "./sentisense-social.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { FUND_TONE_METHOD, toneResult, toneStatus, type SavedToneCheck } from "./fund-tone.ts";
import { financialCheck, earlierTagCheck, type EarlierTagResult, type FinanceResult } from "./fund-finance-language.ts";
import { AFFECT_METHOD } from "./fund-affect.ts";
import { CLAIM_METHOD } from "./direct-fund-claims.ts";
import { OUTLOOK_METHOD } from "./fund-outlook.ts";
import { MINIMUM_PARTICIPANTS } from "./bluesky.ts";
import { INSTRUMENTS } from "./types.ts";
import { currentFixedSample, discussionStatus, fixedSampleStatus, type SavedDiscussion, type SavedFixedSample } from "./stocktwits-reader.ts";

const dayMs=86_400_000;
function fresh(d:{cutoff?:string;expiresAt?:string}|null,asOf:string) {
  if (!d?.cutoff || !d.expiresAt || ![d.cutoff,d.expiresAt,asOf].every(at=>typeof at==="string" &&
      Number.isFinite(Date.parse(at)) && new Date(at).toISOString()===at)) return false;
  const span=Date.parse(d.expiresAt)-Date.parse(d.cutoff);
  return d.cutoff<=asOf && asOf<d.expiresAt && span>0 && span<=dayMs;
}
const connections = new Map([
  ["ok","Read completed"],["partial","Partial delivery"],["skipped_free_only","Paid read skipped"],
  ["already_attempted","Daily request already used"],["not_configured","Account not connected"],
  ["unavailable","Access or delivery failed"],
]);
const delivery = new Map([
  ["window","Window covered"],["end","Stream ended"],["page_limit","Page limit"],
  ["timeout","Timed out"],["transport","Delivery failed"],["access","Access denied"],
  ["rate_limited","Rate limit"],["invalid","Source check failed"],["skipped","Skipped"],
]);
type Digest = {cutoff:string;expiresAt:string;x?:{status:string};instagram?:{status:string}};
type Delivery = SavedToneCheck & {instrument:string;
  claims?:{direct?:Record<string,number>;tagVsClaim?:Record<string,Record<string,number>>|null}|null;
  outlook?:{text?:Record<string,number>}|null};
type Coverage = {method:string;toneMethod?:string;outlookMethod?:string;claimMethod?:string; privateOnly:boolean; cutoff:string;expiresAt:string;minimum:number;
  pooledAgreement?:{method:string;participants:number;tagged:number;strict:number;covered:number;matched:number|null;
    finance?:FinanceResult|null;
    language?:LanguageTrial|null;
    tagCheck?:TagCheck|null;
    earlierTags?:EarlierTagResult|null;
    affect?:{method:string;covered:number;matched:number|null;majority:number|null}|null}|null;
  readings:Delivery[]};

function crossFundCheck(d:Coverage) {
  const p=d.pooledAgreement;
  if (!p || p.method!=="stocktwits-latest-author-v1" || d.toneMethod!==FUND_TONE_METHOD) return null;
  const count=(x:unknown):x is number=>typeof x==="number" && Number.isSafeInteger(x) && x>=0;
  let perFund=0,perFundTagged=0;
  for(const r of d.readings) {
    if (r.complete!==true || !["window","end"].includes(r.state) || !count(r.participants) ||
      !count(r.taggedParticipants) || r.taggedParticipants>r.participants) return null;
    perFund+=r.participants;
    perFundTagged+=r.taggedParticipants;
  }
  const {participants,tagged,strict,covered,matched}=p;
  if (![participants,tagged,strict,covered].every(count) || participants>perFund || tagged>perFundTagged ||
    tagged<MINIMUM_PARTICIPANTS || tagged>participants || strict>tagged || covered>tagged) return null;

  if (covered<MINIMUM_PARTICIPANTS ? matched!==null : !count(matched) || matched>covered) return null;
  const tone=matched===null ? "Too few paired views" :
    {tagged,strictCovered:strict,toneCovered:covered,coveragePct:Math.round(100*covered/tagged),
    agreementPct:Math.round(100*matched/covered)};
  const a=p.affect;
  function affectCheck() {
    if (!a || a.method!==AFFECT_METHOD || !count(a.covered) || a.covered>tagged) return null;
    if (a.covered<MINIMUM_PARTICIPANTS)
      return a.matched===null && a.majority===null ? "Too few paired views" : null;
    if (!count(a.matched) || a.matched>a.covered || !count(a.majority) ||
        a.majority<Math.ceil(a.covered/2) || a.majority>a.covered) return null;
    return {tagged,covered:a.covered,matched:a.matched,majority:a.majority,
      coveragePct:Math.round(100*a.covered/tagged),agreementPct:Math.round(100*a.matched/a.covered),
      majorityPct:Math.round(100*a.majority/a.covered)};
  }
  const affect=affectCheck();
  const finance=financialCheck(tagged,p.finance,affect!==null?a:null);
  const earlier=finance ? earlierTagCheck(p.earlierTags,participants-tagged,AFFECT_METHOD) : null;
  return {tone,affect,finance,earlier};
}

function outlookStatus(r:Delivery|null, method?:string) {
  if (!r?.complete || !(r.state==="window" || r.state==="end")) return "Withheld";
  if (method!==OUTLOOK_METHOD) return "No check";
  const n=r.participants;
  if (typeof n!=="number" || !Number.isSafeInteger(n) || n<0) return "Withheld";
  if (n<MINIMUM_PARTICIPANTS) return "Below minimum";
  const totals=r.outlook?.text;
  if (!totals) return "Withheld";
  const counts=["upward","downward","mixed","unclassified"].map(k=>totals[k]);
  if (counts.some(x=>!Number.isSafeInteger(x) || x<0) || counts.reduce((a,b)=>a+b,0)!==n) return "Withheld";
  return totals.upward+totals.downward>0 ? "Explicit views found" : "No clear views";
}

function directStatus(r:Delivery|null,method?:string) {
  if (!r?.complete || !["end","window"].includes(r.state)) return "Withheld";
  if (method!==CLAIM_METHOD) return "No check";
  const n=r.participants;
  if (typeof n!=="number" || !Number.isSafeInteger(n) || n<0) return "Withheld";
  if (r.claims===null) return "Below minimum";
  const d=r.claims?.direct;
  const ok=(x:unknown):x is number=>typeof x==="number" && Number.isSafeInteger(x) && x>=0;
  if (!d || !ok(d.upward) || !ok(d.downward) || d.upward+d.downward>n ||
      d.upward+d.downward<MINIMUM_PARTICIPANTS) return "Withheld";
  const p=r.claims?.tagVsClaim;
  if (p===null) return "Views only";
  if (!p || !ok(p.upward?.upward) || !ok(p.downward?.upward) ||
      !ok(p.upward?.downward) || !ok(p.downward?.downward)) return "Withheld";
  const up=p.upward.upward+p.downward.upward;
  const down=p.upward.downward+p.downward.downward;
  return up<=d.upward && down<=d.downward && up+down>=MINIMUM_PARTICIPANTS &&
    ok(r.taggedParticipants) && up+down<=r.taggedParticipants && r.taggedParticipants<=n ?
    "Matched with tags" : "Withheld";
}

type InstagramCurrent = {
  schemaVersion: number; privateOnly: boolean; minimum: number; cutoff: string; expiresAt: string;
  accounts: number; unavailableAccounts: number; status: string; issue?: string; provider?: string;
};
const instagramIssue = new Map([
  ["authorization", "Renew the Meta grant"], ["permissions", "Review Meta permissions"],
  ["profile", "Check professional profiles"], ["transport", "Delivery failed"],
  ["rate_limit", "Rate limit"], ["timeout", "Timed out"], ["invalid", "Source check failed"],
  ["configuration", "Review setup"], ["billing", "Check the free account allowance"],
]);
async function instagramStatus(folder: string, asOf: string, digest: Digest | null, fallback: string) {
  const switchFile = await readResearchReceipt<{schemaVersion:number;registration:string}>(
    join(folder,"instagram-weekday.json")).catch(() => undefined);
  const weekdayInstagram = switchFile === null ? "Off" :
    switchFile?.schemaVersion === 1 && typeof switchFile.registration === "string" &&
      /^[a-f0-9]{32}$/.test(switchFile.registration) ? "Opted in" : "Review setup";
  const current = await readResearchReceipt<InstagramCurrent>(join(folder,"instagram-current.json")).catch(() => undefined);
  let instagram = fallback;
  if (current === undefined) instagram = "Check delivery";
  else if (current && fresh(current,asOf) && (!digest || !fresh(digest,asOf) || current.cutoff>=digest.cutoff)) {
    const missing = current.unavailableAccounts;
    const consistent = current.schemaVersion === 1 && current.privateOnly === true &&
      current.minimum === MINIMUM_PARTICIPANTS && Date.parse(current.expiresAt)-Date.parse(current.cutoff)===dayMs &&
      Number.isInteger(current.accounts) && current.accounts >= 1 && current.accounts <= 20 &&
      Number.isInteger(missing) && missing>=0 && missing<=current.accounts &&
      current.status === (missing === current.accounts ? "unavailable" : missing ? "partial" : "ok");
    const via = current.provider === "zernio";
    const failure = via && current.issue === "authorization" ? "Check Zernio key and Instagram connection" :
      via && current.issue === "permissions" ? "Review Zernio read access" : instagramIssue.get(current.issue??"");
    instagram = !consistent ? "Check delivery" : missing ? failure ?? "Check delivery" :
      current.issue !== undefined ? "Check delivery" : via ? "Read via Zernio" : "Read completed";
  }
  return {instagram,weekdayInstagram};
}

/** Private operational states only. Never copy counts, account details,
 * arbitrary provider messages, directions or individual annotations. */
export async function socialStatus(root:string,asOf:string) {
  const folder=join(root,".editorial");
  const digest=await readResearchReceipt<Digest>(join(folder,"following-digest.json")).catch(()=>null);
  const fixed=await readResearchReceipt<SavedFixedSample>(join(folder,"stocktwits-sample.json")).catch(()=>null);
  const stock=await readResearchReceipt<Coverage & SavedDiscussion>(join(folder,"stocktwits-current.json")).catch(()=>null);
  const account=(key:"x"|"instagram")=>digest && fresh(digest,asOf) ?
    connections.get(digest[key]?.status ?? "") ?? "Check delivery" : "No current check";
  const funds=INSTRUMENTS.filter(f=>f!=="MARKET");
  const valid = stock && stock.privateOnly===true &&
    (stock.method==="stocktwits-native-single-fund-v1" || stock.method==="stocktwits-native-single-fund-v2") &&
    stock.minimum===MINIMUM_PARTICIPANTS && fresh(stock,asOf) && Array.isArray(stock.readings) &&
    stock.readings.length===funds.length && funds.every((f,i)=>stock.readings[i]?.instrument===f);
  const rows = funds.map((fund,i)=>{
    const r = valid ? stock.readings[i] : null;
    const usable = r && ["end","window","page_limit"].includes(r.state);
    const checked = usable && Number.isSafeInteger(r.taggedParticipants) && r.taggedParticipants!>=0;
    const threshold = checked && r.taggedParticipants!>=MINIMUM_PARTICIPANTS && !!r.tagVsText;
    return {fund,tone:toneStatus(r,valid ? stock.toneMethod : undefined),delivery:r ? delivery.get(r.state) ?? "Check delivery" : "No current check",
      outlook:outlookStatus(r,valid ? stock.outlookMethod : undefined),
      claims:directStatus(r,valid ? stock.claimMethod : undefined),
      tags:!checked ? "Withheld" : threshold ? "Self-tag check available" : "Below tag minimum"};
  });
  const platforms=await readSourceCoverage(root,asOf).catch(()=>null);
  const tradingPlatforms=await readSourceCoverage(root,asOf,"session").catch(()=>null);
  const continuity=await readSocialContinuity(root,asOf).catch(()=>null);
  const wsbCoverage=await readWsbCheck(root,asOf).catch(()=>null);
  const xTone=await xToneDelivery(root,asOf).catch(()=>null);
  const pooled=valid && stock.method==="stocktwits-native-single-fund-v2" ? crossFundCheck(stock) : null;
  const stocktwitsCheck=!pooled ? null : typeof pooled.tone==="string" ? "Fewer than ten matched texts" : "Tag comparison available";
  const stocktwitsMood=!pooled?.affect ? null : typeof pooled.affect==="string" ? "Fewer than ten paired texts" :
    "Tag and majority comparisons available";
  const stocktwitsFinance=!pooled?.finance?null:typeof pooled.finance==="string"?"Fewer than ten paired texts":
    pooled.finance.paired?"Direct comparison available":"Check available against author tags only";
  return {bluesky:await readFundDelivery(root,asOf),platforms,tradingPlatforms,continuity,xTone,wsbCoverage,stocktwitsCheck,stocktwitsMood,stocktwitsFinance,
    earlierTags:!!pooled?.earlier,x:account("x"),xAccess:await xAccessStatus(folder,asOf),...await instagramStatus(folder,asOf,digest,account("instagram")),stocktwits:rows,
    stocktwitsExpiresAt:valid ? stock.expiresAt : null,discussion:discussionStatus(stock,asOf),fixed:fixedSampleStatus(fixed,asOf)};
}

/** Read a scoped local result on demand. Never persist agreement rates on a
 * static board where someone could read them after the delivery expires. */
export async function checkSocialTone(root:string,asOf=new Date().toISOString()) {
  const d=await readResearchReceipt<Coverage>(join(root,".editorial","stocktwits-current.json")).catch(()=>null);
  const funds=INSTRUMENTS.filter(f=>f!=="MARKET");
  if (!d || !fresh(d,asOf) || d.method!=="stocktwits-native-single-fund-v2" || d.privateOnly!==true ||
    d.minimum!==MINIMUM_PARTICIPANTS || !Array.isArray(d.readings) || d.readings.length!==funds.length ||
    !funds.every((f,i)=>d.readings[i]?.instrument===f)) return null;
  return tagCheck(d);
}

export async function checkFixedTone(root:string,asOf=new Date().toISOString()) {
  const saved=await readResearchReceipt<Coverage & SavedFixedSample>(join(root,".editorial","stocktwits-sample.json")).catch(()=>null);
  if (!saved || !currentFixedSample(saved,asOf))return null;
  const p=saved.pooledAgreement;
  const result=tagCheck(saved);
  const language=p?.finance && result.financialLanguage ?
    checkedLanguageTrial(p.language,saved.cutoff,p.tagged,p.strict,p.finance):null;
  const bothSides = language ? checkedAuthorTags(p?.tagCheck, saved.cutoff, language.all.tagEstimate) : null;
  const readings: SavedFixedSample["readings"] = saved.readings;
  const taggedFunds = saved.delivery && readings.every(r=>r.taggedSample) ?
    readings.map(r=>({ fund:r.instrument, result:r.taggedSample!.result })) : null;
  return {...result,maxAgeDays:saved.maxAgeDays,size:saved.size,...(language?{language}:{}),
    ...(bothSides?{bothSides}:{}), ...(taggedFunds?{taggedFunds}:{})};
}

function tagCheck(d: Coverage) {
  const funds=INSTRUMENTS.filter(f=>f!=="MARKET");
  const check=crossFundCheck(d);
  return {privateOnly:true,cutoff:d.cutoff,expiresAt:d.expiresAt,
    reference:"Author sentiment tags",acrossFunds:check?.tone ?? null,generalMood:check?.affect ?? null,
    financialLanguage:check?.finance??null,earlierTags:check?.earlier??null,readings:funds.map((fund,i)=>({fund,result:toneResult(d.readings[i],d.toneMethod)}))};
}
