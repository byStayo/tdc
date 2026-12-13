// Only these isolated publisher fixtures build an empty pre-decision checkout.
// Tests of the current policy and every ordinary command load the actual book.
import {registerHooks} from "node:module";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
const fixtures=[
  "consensus.test.ts","consensus-as-issued.test.ts","consensus-publication-recovery.test.ts",
  "event-odds.test.ts","review-sources.test.ts","kibot-after-close.test.ts","marketparquet-aggregate.test.ts",
  "consensus-learning-audit.test.ts",
  "daily-rule-trials.test.ts","acceptance/daily-rule-rehearsal.ts","marketparquet-evaluator-ownership.test.ts",
];
if(process.argv.length===2 && fixtures.some(file=>resolve(process.argv[1])===fileURLToPath(new URL("../"+file,import.meta.url)))){
  const book=new URL("../../lib/consensus/daily-rule-releases.json",import.meta.url).href;
  registerHooks({load(url,context,next){
    return url===book ? {format:"json",source:"[]",shortCircuit:true} : next(url,context);
  }});
}
