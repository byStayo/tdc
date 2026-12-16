import type { Signal } from "./types.ts";
import type { Fetcher } from "./public-source.ts";

// https://www.cboe.com/terms/ section 2 covers using website material to check
// another source. A Market History grant covers the vendor's own delivery.
// This list records separately reviewed grants, never a user-set env flag.
type Scope="index-history"|"settlements";
type Grant={scope:Scope; starts:string; until:string; permissionDigest:string};
const reviewed:readonly Grant[]=[];
function permitted(scope:Scope,at:string){
  return reviewed.some(g=>g.scope===scope&&g.starts<=at&&at<g.until&&/^[a-f0-9]{64}$/.test(g.permissionDigest));
}
export const clearanceMessage="An independent comparison requires permission to use the exchange website for verification.";
export function referenceForPublisher(scope:Scope,fetcher:Fetcher) {
  return permitted(scope,new Date().toISOString()) ? fetcher : undefined;
}
export function checkReferenceRights(signals:Signal[],at:string){
  for(const s of signals){
    const scope=s.id.startsWith("market-history-iv-")?"index-history":
      s.id==="cfe-vx-monthly-curve"?"settlements":undefined;
    if(scope && s.status==="available" && (!permitted(scope,s.source.retrievedAt)||!permitted(scope,at)))
      throw Error("Cboe website verification is not cleared for a new issue");
  }
}
