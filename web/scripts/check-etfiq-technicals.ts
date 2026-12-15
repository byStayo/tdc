import {fileURLToPath} from "node:url";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {collectTechnicals,loadTechnicals,verifyTechnicalOriginals} from "../lib/consensus/etfiq-technical-source.ts";
import {validateTechnicals} from "../lib/consensus/etfiq-technicals.ts";

const args=process.argv.slice(2);
if(args.length>1||args.length===1&&args[0]!=="--collect")throw Error("Expected [--collect]");
const root=fileURLToPath(new URL("../",import.meta.url));
const release=await acquirePublicationLock(root,"etfiq-technicals");
let failure:{error:unknown}|undefined;
try {
  if(args.length)await collectTechnicals(root);
  const at=new Date().toISOString();
  const signals=await loadTechnicals(root,at);
  validateTechnicals(signals,at);
  await verifyTechnicalOriginals(root,signals,at);
  if(!signals.length)process.exitCode=2;
  console.log(JSON.stringify({session:signals[0]?.series[0].date??null,
    verifiedFunds:signals.filter(s=>s.instruments[0]!=="MARKET").length,
    indicators:signals.filter(s=>s.instruments[0]!=="MARKET").length*17,
    receipt:signals[0]?.source.sha256??null,source:"https://etfiq.com/technical-analysis/",
    directionalScores:signals.filter(s=>s.scores.daily!==null).length}));
}catch(error){failure={error};throw error;}
finally{await finishPublicationLock(release,failure);}
