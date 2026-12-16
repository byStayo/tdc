import { fileURLToPath } from "node:url";
import { compareBankCloses } from "../lib/consensus/sec-contract-closes.ts";

if (process.argv.length !== 2) throw Error("Usage: npm run consensus:sec-contract-closes");
const dates = await compareBankCloses(fileURLToPath(new URL("../", import.meta.url)));
if (!dates) throw Error("No retained SEC contract history on this publisher");
console.log(JSON.stringify({ privateOnly:true, fund:"TLT", dateBasis:"strike", dates }));
if (!dates.every(row => row.executionAgrees && row.regularWithin15bp)) process.exitCode = 2;
