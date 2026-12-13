import {isDeepStrictEqual} from "node:util";
import type {PublicDocument} from "./calendars.ts";
import {nyFedReverseRepo,reverseRepoURL} from "./fed-market-data.ts";
import {replayPublicOriginal,retainPublicOriginal} from "./public-original-receipt.ts";
import {repoOriginalId,repoUseId,repoUseSignal} from "./repo-use.ts";
import {newYorkDate} from "./time.ts";
import type {Signal,Snapshot} from "./types.ts";

const provider="nyfed-repo-use";

export async function retainRepoOriginal(root:string,url:string,doc:PublicDocument){
  if(url!==reverseRepoURL(newYorkDate(doc.retrievedAt)))throw Error("Unexpected overnight repo query");
  nyFedReverseRepo(doc.text,doc.retrievedAt);
  await retainPublicOriginal(root,provider,url,doc);
}

async function replay(root:string,signal:Signal,cutoff:string){
  const {retrievedAt,sha256,releasedAt}=signal.source;
  if(!sha256 || retrievedAt>cutoff)throw Error("Missing New York Fed receipt");
  const text=await replayPublicOriginal(root,provider,reverseRepoURL(newYorkDate(retrievedAt)),
    {receivedAt:retrievedAt,sourceHash:sha256});
  const parsed=nyFedReverseRepo(text,retrievedAt);
  if(parsed.releasedAt!==releasedAt || !isDeepStrictEqual(parsed.series,signal.series))
    throw Error("The overnight amounts do not agree with the archived operation series");
  const {operations}=JSON.parse(text).repo;
  const counts=parsed.series.slice(-2).map(p=>{
    const rows=operations.filter((r:{operationDate:string;note?:string})=>
      r.operationDate===p.date && !/small value exercise/i.test(r.note??""));
    const row=rows[0];
    if(rows.length!==1 || !Number.isSafeInteger(row.acceptedCpty) || !Number.isSafeInteger(row.participatingCpty) ||
       row.acceptedCpty<1 || row.participatingCpty<row.acceptedCpty || row.participatingCpty>1000 ||
       !Number.isSafeInteger(row.totalAmtSubmitted) || row.totalAmtSubmitted<row.totalAmtAccepted ||
       !row.lastUpdated.startsWith(p.date+" ") || row.totalAmtAccepted/1e9!==p.value)
      throw Error("Cannot reconcile accepted counterparty count");
    return row.acceptedCpty as number;
  });
  return repoUseSignal(signal,counts,cutoff);
}

export async function withRepoUse(root:string,snapshot:Snapshot):Promise<Snapshot>{
  const signals=snapshot.signals.filter(s=>s.id!==repoUseId);
  const totals=signals.filter(s=>s.id===repoOriginalId && s.status==="available");
  if(totals.length===1){
    const row=await replay(root,totals[0],snapshot.cutoff).catch(()=>null);
    if(row)signals.push(row);
  }
  return {...snapshot,signals};
}
export async function verifyRepoUseOriginal(root:string,signals:Signal[],cutoff:string){
  const rows=signals.filter(s=>s.id===repoUseId);
  if(!rows.length)return;
  const totals=signals.filter(s=>s.id===repoOriginalId);
  if(rows.length!==1 || totals.length!==1 || !isDeepStrictEqual(rows[0],await replay(root,totals[0],cutoff)))
    throw Error("Mean accepted amount differs from the original New York Fed operations");
}
