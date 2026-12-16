/** One reproducible cross-market statistic. No choice of constituents after
 * looking at results, market data, or even the existence of comparable facts. */
import {isDeepStrictEqual} from "node:util";
import {iwmEarningsWindow,iwmIndexUrl} from "./iwm-earnings-point.ts";
import {filingLimit,minimumFilers,listedIncomeId,listedIncomeSignal} from "./listed-income-point.ts";
import {accession,digest,earningsArchive,iso,netIncome,parsed,sameCik,submissions,
  type Document,type Read,type Source,type Window} from "./sec-earnings-archive.ts";
import {newYorkDate} from "./time.ts";
import {rangeInstant} from "./regular-session-range.ts";
import type {Signal,Snapshot} from "./types.ts";

const day=86_400_000;
type Filing={cik:string; form:string; acc:string};
type Fact={accn:string;form:string;filed:string;start:string;end:string;fp:string;fy:number;val:number};
const check=(ok:unknown,why:string)=>{if(!ok)throw Error("SEC income breadth: "+why);};
const dateDistance=(a:string,b:string)=>(Date.parse(a)-Date.parse(b))/day;

function candidates(index:Document,prior:string){
  const rows=parsed(index);
  const date=prior.replaceAll("-","");
  check(Array.isArray(rows)&&rows.length>0&&rows.length<80_000,"invalid daily index");
  const groups=new Map<string,Filing[]>(),seen=new Set<string>();
  let onDay=0;
  for(const row of rows){
    const {dateFiled,cik,fileName,formType:form}=row;
    check(typeof dateFiled==="string" && /^\d{8}$/.test(dateFiled) && dateFiled<=date &&
      typeof cik==="string" && /^[1-9]\d{0,9}$/.test(cik) &&
      typeof form==="string" && typeof fileName==="string" && fileName.startsWith("edgar/data/"+cik+"/") &&
      /^edgar\/data\/\d+\/\d{10}-\d\d-\d{6}\.txt$/.test(fileName),"invalid index entry");
    if(dateFiled!==date)continue;
    onDay++;
    if(!/^10-(?:Q|K)(?:\/A)?$/.test(form))continue;
    const acc=fileName.slice(-24,-4);
    check(accession.test(acc) && !seen.has(fileName),"duplicate or malformed filing");
    seen.add(fileName);
    groups.set(cik,[...groups.get(cik)??[],{cik,form,acc}]);
  }
  check(onDay>0,"no dated filings");
  // Sorting by the hash of the date and CIK avoids always sampling the
  // oldest companies or the earliest submissions during earnings season.
  const eligible=[...groups.values()].filter(g=>g.length===1&&!g[0].form.endsWith("/A")).map(([item])=>({
    ...item,key:digest(prior+"|"+item.cik),
  }));
  return eligible.sort((a,b)=>a.key===b.key?Number(a.cik)-Number(b.cik):a.key<b.key?-1:1);
}

export function matchSubmission(doc:Document,f:Filing,w:Window,indexAt:string){
  const company=parsed(doc), r=company.filings?.recent;
  const fields=["form","accessionNumber","filingDate","reportDate","acceptanceDateTime","isXBRL","primaryDocument"];
  check(sameCik(company.cik,f.cik) && r?.form?.length>0 && r.form.length<20_000 &&
    fields.every(k=>Array.isArray(r[k])&&r[k].length===r.form.length),"incorrect issuer or filing fields");
  const i=r.accessionNumber.indexOf(f.acc);
  check(i>=0 && i===r.accessionNumber.lastIndexOf(f.acc) && r.form[i]===f.form &&
    r.filingDate[i]===w.prior.session && typeof r.primaryDocument[i]==="string" && r.primaryDocument[i].length>0,
    "index and issuer disagree");
  const end=r.reportDate[i],accepted=r.acceptanceDateTime[i];
  check(rangeInstant(accepted) && accepted<=indexAt && indexAt<=doc.receivedAt,"inconsistent acceptance");
  check(typeof company.entityType==="string" && Array.isArray(company.exchanges) && Array.isArray(company.tickers) &&
    company.exchanges.length===company.tickers.length, "missing listing fields");
  if(company.entityType!=="operating" || company.sic==="6770")return "issuer";
  if(!company.exchanges.some((e:string,k:number)=>["NYSE","Nasdaq","NYSE American"].includes(e)&&
      typeof company.tickers[k]==="string" && /^[A-Z][A-Z0-9.-]{0,13}$/.test(company.tickers[k])))return "listing";
  if(newYorkDate(accepted)!==w.prior.session || accepted<=w.prior.openAt)return "timing";
  if(r.isXBRL[i]!==1 || !iso(end) || end>=w.prior.session || dateDistance(w.prior.session,end)>120)return "period";
  // A second report or amendment on the same issuer and period is ambiguous.
  if(r.form.some((form:string,k:number)=>k!==i && /^10-(?:Q|K)(?:\/A)?$/.test(form) &&
      (r.reportDate[k]===end || r.filingDate[k]===w.prior.session)))return "repeat";
  return {end,accepted};
}

export function likePeriods(doc:Document,f:Filing,date:string,end:string){
  const series=parsed(doc);
  check(sameCik(series.cik,f.cik) && series.taxonomy==="us-gaap" && series.tag==="NetIncomeLoss" &&
    series.units && typeof series.units==="object","wrong SEC accounting concept");
  const facts:Fact[]=series.units.USD;
  if(!Array.isArray(facts))return null;
  const length=(p:Fact)=>dateDistance(p.end,p.start)+1;
  const annual=f.form==="10-K";
  const rows=facts.filter(p=>p.accn===f.acc && p.form===f.form && p.filed===date && iso(p.start) && iso(p.end) &&
    (annual ? p.fp==="FY" && [364,365,366].includes(length(p)) :
      ["Q1","Q2","Q3"].includes(p.fp) && length(p)>=89 && length(p)<=92));
  const latest=rows.filter(p=>p.end===end);
  if(latest.length!==1)return null;
  const [now]=latest;
  const earlier=rows.filter(p=>[364,365,366].includes(dateDistance(now.end,p.end)) &&
    [364,365,366].includes(dateDistance(now.start,p.start)));
  if(earlier.length!==1)return null;
  const [past]=earlier;
  if(!Number.isSafeInteger(now.fy)||now.fy!==past.fy||now.fp!==past.fp||Math.abs(length(now)-length(past))>1 ||
    ![now.val,past.val].every(Number.isSafeInteger))return null;
  return now.val>past.val?1:now.val<past.val?-1:0;
}

async function derive(read:Read,w:Window){
  const date=w.prior.session;
  const index=await read(iwmIndexUrl(date),12_000_000);
  const indexAt=index.modifiedAt;
  if(!rangeInstant(indexAt)||indexAt<w.indexAfter||indexAt>index.receivedAt)throw Error("SEC income breadth: wrong daily release clock");
  const all=candidates(index,date),sample=all.slice(0,filingLimit);
  const excluded={issuer:0,listing:0,timing:0,period:0,repeat:0};
  let higher=0,lower=0,unchanged=0,quarterly=0,annual=0;
  for(const f of sample){
    const doc=await read(submissions(f.cik),2_000_000);
    const pair=matchSubmission(doc,f,w,indexAt);
    if(typeof pair==="string"){excluded[pair]++;continue;}
    const concept=await read(netIncome(f.cik),1_500_000);
    check(concept.receivedAt>=doc.receivedAt,"out-of-order SEC receipt");
    const sign=likePeriods(concept,f,date,pair.end);
    if(sign===null){excluded.period++;continue;}
    if(f.form==="10-K")annual++;else quarterly++;
    if(sign>0)higher++;else if(sign<0)lower++;else unchanged++;
  }
  return {date,indexAt,excluded,candidates:all.length,screened:sample.length,higher,lower,unchanged,quarterly,annual};
}

function output(source:Source,stats:Awaited<ReturnType<typeof derive>>){
  const receivedAt=source.documents.at(-1)!.receivedAt;
  check(source.documents.every((doc,i)=>i===0 || doc.receivedAt>=source.documents[i-1].receivedAt),"inconsistent arrival sequence");
  const n=stats.annual+stats.quarterly;
  check(Object.values(stats.excluded).reduce((a,b)=>a+b,n)===stats.screened,"issuer counts differ");
  const signals=n>=minimumFilers?[listedIncomeSignal({...stats,receivedAt},digest(JSON.stringify(source)))]:[];
  return {signals,summary:{status:signals.length?"verified":"too-few-comparable-filings",prior:source.prior,target:source.target,
    candidates:stats.candidates,screened:stats.screened,verified:n,quarterly:stats.quarterly,annual:stats.annual,
    documents:source.documents.length,receivedAt,excluded:stats.excluded}};
}
const archive=earningsArchive({area:"private-sec-income-breadth",method:"listed-income-v1",min:1,
  max:1+2*filingLimit,derive,output});
export const prepareListedIncome=archive.prepare;

export async function loadListedIncome(root:string,cutoff:string):Promise<Signal[]>{
  const w=iwmEarningsWindow(cutoff);
  return w?(await archive.replay(root,w,cutoff))?.signals??[]:[];
}
export async function verifyListedIncomeOriginals(root:string,signals:Signal[],cutoff:string){
  const rows=signals.filter(s=>s.id===listedIncomeId);
  if(rows.length && (rows.length!==1 || !isDeepStrictEqual(rows,await loadListedIncome(root,cutoff))))
    throw Error("Listed net income differs from the original SEC filings");
}

// Private progress can show completed acquisition before publication. Only
// an identical as-issued row counts as part of the edition under inspection.
export async function listedIncomeStatus(root:string,snapshot:Snapshot,asOf:string){
  const w=iwmEarningsWindow(asOf);
  if(!w)return null;
  try{
    const saved=await archive.replay(root,w,asOf);
    if(!saved)return null;
    const included=saved.signals.length===1 && snapshot.cutoff>=saved.summary.receivedAt &&
      isDeepStrictEqual(snapshot.signals.filter(s=>s.id===listedIncomeId),saved.signals);
    return {state:"checked" as const,included,summary:saved.summary};
  }catch{return {state:"review" as const};}
}
