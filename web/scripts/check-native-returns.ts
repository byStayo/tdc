import {fileURLToPath} from "node:url";
import {readMonth,returnCredit} from "../lib/consensus/etfiq-return-source.ts";
import {nativeMonth} from "../lib/consensus/native-return-review.ts";
const root=fileURLToPath(new URL("../",import.meta.url));
const [day,...rest]=process.argv.slice(2);
if(!/^\d{4}-\d\d-\d\d$/.test(day)||rest.length)
  throw Error("Usage: consensus:compare-native-returns -- YYYY-MM-DD");
const at=new Date().toISOString();
const ref=await readMonth(root,day,at);
if(!ref)throw Error("Missing ETFIQ return file");
const result=await nativeMonth(root,day,ref.sha256,at);
console.log(JSON.stringify({provider:returnCredit,scope:"private-price-check-only",through:day,
  order:["benchmark","+2 daily","-2 daily"],...result}));
if(result.missing.length||result.checks.some(row=>"conflicts" in row||!row.matched.every(Boolean)))process.exitCode=2;
