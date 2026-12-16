import {checkIssuerSchedules} from "../lib/consensus/issuer-calendar-review.ts";

if(process.argv.length!==2)throw Error("No arguments expected for the read-only issuer check");
const result=await checkIssuerSchedules();
console.log(JSON.stringify(result));
if(result.matched!==result.rows.length)process.exitCode=2;
