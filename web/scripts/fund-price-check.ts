import {fileURLToPath} from "node:url";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {replaceSeries,refitSeries,compareScores} from "../lib/consensus/fund-price-sensitivity.ts";
import {priceInputs,seal} from "../lib/consensus/fund-price-inputs.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const [mode,...args]=process.argv.slice(2);
if(args.length||(mode&&!["--free-only","--verify","--compare","--refit"].includes(mode)))
  throw Error("Expected --free-only, --verify, --compare, --refit or no flag to replay offline");
async function run(){
  const {inputs,sources}=await priceInputs(root,mode==="--free-only");
  if(sources!=="bda889deee6d70226c5965e4edb461628fd4b194b0af65812c12ed5d61784d35")
    throw Error("Second price packet differs from the original capture");
  if(mode==="--free-only"||mode==="--verify")
    return {sources,verified:inputs.map(({g,bars,days})=>({fund:g.fund,rows:bars.length,forecasts:days.length}))};
  const rows=inputs.map(replaceSeries);
  const measurements=rows.map(r=>r.evidence);
  const comparison=await seal(root,"measurements",{sources,measurements},mode==="--compare");
  if(comparison!=="7cbc86b02aa23add51704785c22c4aacf45233a8321090b0a71a8be8b2491ac8")
    throw Error("Provider comparison no longer matches the measured sessions");
  if(mode==="--compare")return {comparison,rows:measurements.map(({fund,all,model,test,initial,changedTechnicals})=>
      ({fund,all,model,test,initial,changedTechnicals}))};
  const results=[];
  for(const [i,{replacement}] of rows.entries()){
    const retrained=refitSeries(replacement);
    const identity=await seal(root,"forecast-"+replacement.fund,{comparison,retrained},mode==="--refit");
    results.push({identity,...compareScores(inputs[i],replacement,retrained)});
    console.error(replacement.fund,"checked");
  }
  const report=await seal(root,"scores",{comparison,results},mode==="--refit");
  return {report,results:results.map(({fund,n,firstUp,secondUp,fits})=>({fund,n,firstUp,secondUp,joint:fits[0]}))};
}
const release=await acquirePublicationLock(root,"historical-fund-price-check");
let failure:{error:unknown}|undefined;
try {console.log(JSON.stringify(await run()));}
catch(error){failure={error};throw error;}
finally {await finishPublicationLock(release,failure);}
