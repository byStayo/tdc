import {isDeepStrictEqual} from "node:util";
import {checkTechnicalSignals,hasTechnical} from "./etfiq-technical-panel.ts";
import type {Signal,Snapshot} from "./types.ts";

export {etfiqTechnicals,hasTechnical,technicalPage,trendMethod,validTechnical,type TechnicalRow} from "./etfiq-technical-panel.ts";

export function validateTechnicals(signals:Signal[],cutoff:string,issuedAt=cutoff){
  checkTechnicalSignals(signals,cutoff,issuedAt,isDeepStrictEqual);
}

export function replaceTechnicals(snapshot:Snapshot,rows:Signal[]):Snapshot{
  if(!rows.every(hasTechnical))throw Error("Unexpected technical reading");
  validateTechnicals(rows,snapshot.cutoff);
  const signals=snapshot.signals.filter(s=>!hasTechnical(s));
  return {...snapshot,signals:[...signals,...rows],sourcesAttempted:snapshot.sourcesAttempted+rows.length};
}
