import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {disclosureBundle} from "../lib/consensus/fund-current-report-source.ts";
import {disclosureWindow,type DisclosureFund} from "../lib/consensus/fund-current-reports.ts";
import {readFilingEvents} from "../lib/consensus/filing-event-source.ts";
import {filingSummary} from "../lib/consensus/filing-events.ts";
import {readResearchReceipt} from "../lib/consensus/research-price-capture.ts";
import {newYorkDate} from "../lib/consensus/time.ts";
import {rangeInstant} from "../lib/consensus/regular-session-range.ts";

const root=fileURLToPath(new URL("../",import.meta.url)), args=process.argv.slice(2);
const [day,mode]=args;
if(!/^\d{4}-\d\d-\d\d$/.test(day)||args.length>2||args.length===2&&mode!=="--capture")
  throw Error("Usage: consensus:filing-events -- YYYY-MM-DD [--capture]");
const release=await acquirePublicationLock(root,"filing-events");
let failure;
try{
  const prior=await readResearchReceipt<{verifiedAt:string}>(join(root,".consensus/private-issuer-updates/v1/issues",day+".json"));
  if(!prior||!rangeInstant(prior.verifiedAt)||disclosureWindow(prior.verifiedAt)?.date!==day)
    throw Error("No verified filing comparison for "+day);
  const bundle=await disclosureBundle(root,prior.verifiedAt,false);
  if(!bundle?.signals.length)throw Error("Missing company sample");
  const now=new Date().toISOString();
  if(mode&&newYorkDate(now)!==day)throw Error("Only today's sample can collect new details");
  const panel=await readFilingEvents(root,bundle,now,mode?fetch:undefined);
  const funds=bundle.signals.map(s=>{
    const fund=s.instruments[0] as DisclosureFund;
    const {recent,older}=filingSummary(panel.reports,fund,s.series[0].date);
    return {fund,earlier:older.period.length,recent:recent.period.length,issuers:recent.issuers,
      subjects:[...new Set(recent.period.flatMap(r=>r.items))].sort()};
  });
  console.log(JSON.stringify({day,verifiedAt:panel.verifiedAt,reports:panel.reports.length,
    issuers:new Set(panel.reports.map(r=>r.cik)).size,proof:panel.proof,funds}));
} catch(error){
  failure={error};
  throw error;
} finally {
  await finishPublicationLock(release,failure);
}
