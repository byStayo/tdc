import { isDeepStrictEqual } from "node:util";
import { OCC_VOLUME_SYMBOLS as funds } from "./occ-volume.ts";
import { priorRegularDay } from "./regular-daily-delivery.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { missingSignals } from "./registry.ts";
import { newYorkDate } from "./time.ts";
import type { Signal, Snapshot } from "./types.ts";

export type ProfileFund = typeof funds[number];
export type ProfileWindow = { session:string; retrievedAt:string; sha256:string };
export type ProfileBands = { turnover:number; skew:number; term:number };
export const OPTION_PROFILE_URL = "https://sentisense.ai/docs/api/options/";
export const PROFILE_PREFIX = "etf-option-profile-";
export const profileId = (symbol:ProfileFund)=>PROFILE_PREFIX+symbol.toLowerCase();
export const hasProfiles = (s:Signal)=>s.id.startsWith(PROFILE_PREFIX);
const ordinal = ["lowest","second","middle","fourth","highest"];
const chain = "options-chain";

export function optionProfile(symbol:ProfileFund, {turnover,skew,term}:ProfileBands, stamp:ProfileWindow):Signal {
  const { session, retrievedAt, sha256 } = stamp;
  const values = [turnover,skew,term];
  if (!funds.includes(symbol) || !values.every(v=>Number.isSafeInteger(v) && v>=1 && v<=5) ||
      !rangeInstant(retrievedAt) || priorRegularDay(retrievedAt)!==session ||
      !/^[0-9a-f]{64}$/.test(sha256)) throw Error("Invalid ETF option profile");
  return {
    id:profileId(symbol), family:"options", title:symbol+" · Put trading and option pricing",
    shortLabel:symbol+" options", instruments:[symbol], directionalInstruments:[],
    status:"available", unit:"of 5", staleAfterDays:5,
    summary:`Relative to the mix of open contracts, put trading in ${symbol} ranked in the ${ordinal[turnover-1]} fifth of its recent range. The relative put volatility premium ranked in the ${ordinal[skew-1]} fifth.`,
    series:[{date:session,value:turnover}],
    metrics:["Put share of volume less put share of open interest at the prior close","Put versus call implied volatility relative to 30-day volatility",
      "30-day relative to 90-day implied volatility"].map((label,i)=>({label,value:values[i],unit:"of 5",date:session})),
    methodology:"Subtract the share of puts in open interest at the prior close from their share of volume in the completed session. Separately, divide the 25-delta put minus call implied volatility spread by 30-day at-the-money volatility, then compare 30-day with 90-day volatility. Rank each result against 60 sessions ending five sessions earlier, using the midpoint for ties. Higher bands mean larger values for this fund.",
    limitation:"Volume includes opening and closing trades. It does not identify buyers or dealer positions. The closest available contracts can differ from 25 delta. The provider may revise recent sessions.",
    source:{name:"SentiSense · ETF option history",url:OPTION_PROFILE_URL,observedAt:session,
      releasedAt:null,retrievedAt,sha256,frequency:"daily after the close",
      attribution:"The Daily Consensus calculations using SentiSense options history.",
      usage:"Only relative bands are published. Source fields and underlying contracts stay private."},
    scores:{daily:null,weekly:null,monthly:null},
  };
}

/** A single packet covers all five ETFs. Partial packets, stale sessions and
 * extra fields cannot turn a derived observation into a production score. */
export function validateOptionProfiles(signals:Signal[],cutoff:string) {
  const rows=signals.filter(hasProfiles);
  if (!rows.length) return;
  const {retrievedAt,sha256,observedAt} = rows[0].source;
  if (rows.length!==funds.length || !rangeInstant(cutoff) || !rangeInstant(retrievedAt) || retrievedAt>cutoff ||
      !sha256 || !observedAt || priorRegularDay(cutoff)!==observedAt || newYorkDate(retrievedAt)<=observedAt)
    throw Error("Incomplete or stale ETF option profiles");
  for (const symbol of funds) {
    const row=rows.find(r=>r.id===profileId(symbol));
    if (!row) throw Error("Missing ETF option profile");
    const [turnover,skew,term]=row.metrics.map(m=>m.value);
    const rebuilt=optionProfile(symbol,{turnover,skew,term},{retrievedAt,sha256,session:observedAt});
    if (!isDeepStrictEqual(rebuilt,row)) throw Error("Unrecognized ETF option profile, clock or score");
  }
}

export function replaceOptionProfiles(snapshot:Snapshot, profiles:Signal[]) {
  if (profiles.some(row=>!hasProfiles(row))) throw Error("Unexpected option profile");
  validateOptionProfiles(profiles,snapshot.cutoff);
  const absent=missingSignals(snapshot.cutoff).find(s=>s.id===chain)!;
  if (profiles.length) {
    const reason="Fund-level option activity and relative volatility are available. A complete strike-by-strike chain and verified dealer positions are still missing.";
    Object.assign(absent,{ title:"Strike-level options and dealer gamma",shortLabel:"Dealer gamma",
      summary:reason,reason,limitation:reason });
  }
  const signals=snapshot.signals.filter(s=>!hasProfiles(s) && s.id!==chain);
  const collectionErrors=snapshot.collectionErrors.filter(e=>!e.startsWith(PROFILE_PREFIX) && !e.startsWith(chain+":"));
  collectionErrors.push(chain+": "+absent.instruments.join(", ")+". "+absent.summary);
  return {...snapshot,signals:[...signals,absent,...profiles],collectionErrors,
    sourcesAttempted:snapshot.sourcesAttempted+funds.length};
}
