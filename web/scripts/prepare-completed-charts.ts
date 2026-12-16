import {fileURLToPath} from "node:url";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {measuredSentiSense} from "../lib/consensus/sentisense-usage.ts";
import {collectCompletedCharts,readPriorHours,verifyPriorHours} from "../lib/consensus/prior-hour-source.ts";
import {priorHourSignals,priorHourWindow,validatePriorHours} from "../lib/consensus/prior-hours.ts";
import {validateSourceCitation} from "../lib/consensus/source-citation.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const args=process.argv.slice(2);
if (args.length && (args.length!==1 || args[0]!=="--free-only"))
  throw Error("Use --free-only for a manual capture or no arguments for an offline check");
const release=await acquirePublicationLock(root,"private-completed-charts");
let failure;
try {
  const captured=args.length ? await collectCompletedCharts(root,{scheduled:false,receive:measuredSentiSense(root).receive}) : null;
  const at=new Date().toISOString(), w=priorHourWindow(at);
  const {rows,invalid}=await readPriorHours(root,at);
  const signals=priorHourSignals(rows,at);
  validatePriorHours(signals,at,at);
  for (const s of signals) validateSourceCitation(s.source.url);
  await verifyPriorHours(root,{signals,cutoff:at,issuedAt:at});
  const ready=rows.filter(r=>r.premarket!==null).map(r=>r.fund);
  const eligible=!!w && Date.parse(at)<Date.parse(w.expires)-330*60_000;
  const status=invalid.length?"source_review":ready.length===5?"verified":
    !w || args.length&&!eligible?"outside_window":rows.length?"partial":"unavailable";
  console.log(JSON.stringify({status,session:w?.session??null,checkedAt:at,captured,
    regular:rows.map(r=>r.fund),premarket:ready,invalid}));
  if(status!=="verified")process.exitCode=2;
} catch {
  failure={error:new Error("Could not verify the completed charts. Review the private receipts.")};
  throw failure.error;
} finally {await finishPublicationLock(release,failure);}
