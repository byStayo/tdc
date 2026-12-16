import {fileURLToPath} from "node:url";
import {closeScorecard} from "../lib/consensus/close-scorecard-report.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const flags=process.argv.slice(2);
if(!["--write","--verify"].includes(flags[0]) || flags.length>2 || (flags[1] && flags[1]!=="--require-complete"))
  throw Error("Use --write or --verify with optional --require-complete for the latest witnessed full day");
const {file,data}=await closeScorecard(root,flags[0]==="--verify");
console.log(JSON.stringify({method:data.method,panel:data.panel,asOf:data.asOf,verified:data.verified,
  days:data.dates.map(d=>({session:d.session,verified:d.verified,
    publiclySettled:data.settlements?.find(s=>s.session===d.session)?.settled.length,
    pairedOpenings:data.openingComparisons?.find(s=>s.session===d.session)?.rows.filter(r=>r.pair).length,
    pending:d.rows.filter(f=>f.actual===null).map(f=>f.fund),
    publishedCallsScored:d.rows.filter(f=>f.publishedMatch!==null).length})),file},null,2));
if(flags[1] && data.dates[0].verified!==5)process.exitCode=2;
