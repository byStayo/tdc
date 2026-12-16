import { fileURLToPath } from "node:url";
import { studyReadiness } from "../lib/consensus/study-readiness.ts";

if (process.argv.length !== 2) throw Error("Usage: study-readiness.ts");
const root = fileURLToPath(new URL("../", import.meta.url));
const report = await studyReadiness(root);
console.log(JSON.stringify(report, null, 2));
if (report.rows.some(row => row.stage === "private_evidence_needs_review")) process.exitCode = 2;
