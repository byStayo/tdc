import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual} from "node:util";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {durableJSON} from "../lib/publication-storage.ts";
import {fifteenHome} from "../lib/consensus/fifteen-history.ts";
import {optionsInterest,originalConstants} from "../lib/consensus/fifteen-interest.ts";
import {evaluateFifteen,validateJoin} from "../lib/consensus/fifteen-study.ts";
import {digest,verifyPublicationTree} from "../lib/consensus/history.ts";
import {boundary} from "../lib/consensus/prelaunch-domestic-prices.ts";
import {readResearchReceipt} from "../lib/consensus/research-price-capture.ts";
import {allChannels,prepareFifteen} from "./fifteen-calendar.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const args=process.argv.slice(2);
const interest=args[0]==="--interest";
if(interest)args.shift();
const initial=!interest&&args[0]==="--initial"&&args[1]==="--inputs";
if(initial)args.shift();
if(args.length>1||args.length===1&&!["--inputs","--seal"].includes(args[0]))
  throw Error("Use --inputs to seal pre-outcome evidence, --seal to score, or no flag to reproduce the study");

async function frozen(name:string,value:unknown,allow:boolean){
  const path=join(root,fifteenHome,name+".json");
  const saved=await readResearchReceipt<unknown>(path);
  if(saved===null && allow)await durableJSON(path,value,true);
  else if(!isDeepStrictEqual(saved,value))throw Error("Missing or changed private "+name+" file");
}

async function run(){
  const {history}=await verifyPublicationTree(root);
  if(history[0]?.issuedAt!==boundary)throw Error("Wrong public launch date");
  const inputs=await prepareFifteen(root,!initial);
  const {rows,excluded,manifest:m}=inputs.panel;
  const inventory={possible:rows.length+excluded.length,accepted:rows.length,channels:allChannels,
    dates:m.dates,inputs:digest(inputs.panel),features:m.features,receipts:m.sources.flatMap(s=>s.stamps).length,
    crossChecks:m.edgeMatches?.flat().reduce((sum,n)=>sum+n,0),
    first:rows[0]?.day,last:rows.at(-1)?.day,periods:m.periods,analystMonths:m.analystMonths,
    excluded:{premarket:excluded.filter(x=>x.premarket.length).length,social:excluded.filter(x=>x.social).length,
      both:excluded.filter(x=>x.social&&x.premarket.length).length}};
  if(rows.length<120) {
    process.exitCode=2;
    return {status:"insufficient_history",inventory};
  }
  validateJoin(inputs);
  await frozen("inputs",inputs.panel,args[0]==="--inputs");
  const constantOptions=originalConstants(inputs);
  if(!interest){
    if(args[0]==="--inputs")return {status:"inputs_only",inventory,constantOptions};
    if(constantOptions.length){
      process.exitCode=2;
      return {status:"constant_options",inventory,constantOptions};
    }
    throw Error("Initial options evidence changed");
  }
  const amended=await optionsInterest(root,inputs);
  await frozen("interest",amended,args[0]==="--inputs");
  if(args[0]==="--inputs")return {status:"interest_inputs_only",inventory,
    interest:digest(amended),constantOptions};
  const {summary,predictions}=await evaluateFifteen(root,inputs,amended);
  await frozen("predictions",predictions,args[0]==="--seal");
  await frozen("comparison",summary,args[0]==="--seal");
  return {status:"private_reconstruction_only",inventory,sha256:digest(summary),
    split:summary.results[0].split,funds:summary.results.map(({fund,brier,hits,ties,testUp,pass,controls})=>
      ({fund,brier,hits,ties,testUp,pass,controls})),aggregate:summary.aggregate};
}
const unlock=await acquirePublicationLock(root,"private-fifteen-study");
let failure;
try{console.log(JSON.stringify(await run()));}
catch(error){failure={error};throw error;}
finally{await finishPublicationLock(unlock,failure);}
