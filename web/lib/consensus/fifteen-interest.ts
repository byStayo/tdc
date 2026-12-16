import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {pairedOptionReports} from "../../scripts/research-cftc-option-positioning.ts";
import type {FifteenEvidence} from "../../scripts/fifteen-calendar.ts";
import {sha} from "./confluence-inputs.ts";
import {digest} from "./history.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {RANGE_FUNDS} from "./regular-session-range.ts";

const amendment="2ccc08a52c3f37ec4c3712f83ddbd02f6b252b95b615b054768c8ccfd8cd1f78";
const initial="d444f2e9ac194a7f36007ff220ebff1cacf554b199b57dbaf997fe45182725f9";
const cftc="54c6c9bae2f7036e31e3421211bea17ca049d3f442e6e383c85ee48b28df7813";
const contracts={SPY:"13874A", QQQ:"209742", IWM:"239742", DIA:"124603", TLT:"020601"};
type Report=ReturnType<typeof pairedOptionReports>[number];

export function changeInInterest(previous:Report,current:Report){
  const {futures:now,combined:both}=current;
  const {futures:old,combined:prior}=previous;
  const sizes=[now.interest,both.interest,old.interest,prior.interest];
  if(Date.parse(current.date)-Date.parse(previous.date)!==7*86_400_000 ||
    [both,old,prior].some(v=>v.units!==now.units||v.label!==now.label) ||
    sizes.some(n=>!Number.isSafeInteger(n)||n<=0) || both.interest<now.interest || prior.interest<old.interest)
    throw Error("Noncomparable option interest reports");
  return ((both.interest-now.interest)-(prior.interest-old.interest))/now.interest;
}

export function originalConstants({panel,prepared}:FifteenEvidence) {
  const training=panel.rows.slice(0,Math.floor(panel.rows.length*.6));
  return RANGE_FUNDS.filter((_,i)=>
    new Set(training.map(r=>prepared.rows[r.index].positions[i].optionsChange)).size===1);
}

export async function optionsInterest(root:string,{panel,prepared}:FifteenEvidence){
  if(sha(await readFile(join(root,"docs/FIFTEEN_INTEREST.md")))!==amendment||digest(panel)!==initial||
    panel.rows.length!==275 || originalConstants({panel,prepared}).join()!=="DIA" ||
    cftc!==prepared.manifest.sources.cftc)throw Error("Changed calendar or options study");
  const rows=await interestForDates(root,prepared,panel.rows);
  const train=rows.slice(0,165);
  if(new Set(train.map(r=>r.reportDate)).size!==45||
      RANGE_FUNDS.some((_,f)=>new Set(train.map(r=>r.values[f])).size!==45))
    throw Error("Unexpected weekly variation");
  return {method:"historical-fifteen-options-interest-v1",amendment,initial,cftc,rows};
}

export async function interestForDates(root:string,prepared:FifteenEvidence["prepared"],
  dates:readonly {day:string;index:number}[]) {
  if(prepared.manifest.sources.cftc!==cftc)throw Error("CFTC source differs");
  const evidence=await readResearchReceipt<{sha256:string;source:string}>(
    join(root,".consensus/private-cftc-options/cftc-tff-options-history-v1.json"));
  if(!evidence||evidence.sha256!==cftc||sha(evidence.source)!==cftc)throw Error("Changed CFTC data");
  const originals=JSON.parse(evidence.source);
  const reports=RANGE_FUNDS.map(f=>pairedOptionReports(originals,contracts[f]));
  return dates.map(({day,index})=>{
    const dated=prepared.rows[index];
    if(dated.day!==day)throw Error("Mismatched option date");
    const values=reports.map((list,f)=>{
      const source=dated.positions[f];
      const i=list.findIndex(r=>r.date===source.reportDate);
      if(i<1)throw Error("Missing weekly pair");
      const latest=list[i], prior=list[i-1];
      const futures=latest.futures.net-prior.futures.net;
      const combined=latest.combined.net-prior.combined.net;
      if(futures/latest.futures.interest!==source.futuresChange ||
        combined/latest.futures.interest-source.futuresChange!==source.optionsChange ||
        contracts[RANGE_FUNDS[f]]===contracts.DIA&&combined!==futures)
        throw Error("Underlying CFTC change differs");
      return changeInInterest(prior,latest);
    });
    const reportDate=dated.positions[0].reportDate;
    if(dated.positions.some(p=>p.reportDate!==reportDate))throw Error("Different report weeks");
    return {day,reportDate,values};
  });
}
export type Interest=Awaited<ReturnType<typeof optionsInterest>>;
