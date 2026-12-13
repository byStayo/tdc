import {fileURLToPath} from "node:url";
import {loadFundReports} from "../lib/consensus/fund-report-source.ts";
import {validateSourceCitation} from "../lib/consensus/source-citation.ts";

if(process.argv.length!==2)throw Error("The fund report check is read-only");
const root=fileURLToPath(new URL("../",import.meta.url));
const cutoff=new Date().toISOString();
const rows=await loadFundReports(root,cutoff);
for(const s of rows)validateSourceCitation(s.source.url);
console.log(JSON.stringify({cutoff,results:rows.map(s=>({id:s.id,summary:s.summary,period:s.source.observedAt,
  filed:s.source.releasedAt,holdingsKnown:s.source.vintageAt,verified:s.source.retrievedAt}))}));
if(rows.length!==3)process.exitCode=2;
