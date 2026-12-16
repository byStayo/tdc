import {isDeepStrictEqual} from "node:util";
import {verifiedEcbTime} from "./tlt-currency-source.ts";
import {mayUseTranslation,translation,translationInputs,validateTranslation} from "./tlt-fx-translation.ts";
import type {Snapshot} from "./types.ts";

async function original(root:string,s:Snapshot) {
  return translation(s,await verifiedEcbTime(root,translationInputs(s),s.cutoff));
}

export async function attachTranslation(root:string,s:Snapshot):Promise<Snapshot> {
  const next={...s};
  delete next.tltFxTranslation;
  if(!mayUseTranslation(next))return next;
  try { next.tltFxTranslation=await original(root,next); }
  catch { console.error("Currency translation unavailable. Check the original ECB file, dates and seven cross rates."); }
  return next;
}

export async function verifyTranslation(root:string,s:Snapshot) {
  validateTranslation(s);
  if(s.tltFxTranslation!==undefined && !isDeepStrictEqual(s.tltFxTranslation,await original(root,s)))
    throw Error("Currency translation differs from ECB original");
}
