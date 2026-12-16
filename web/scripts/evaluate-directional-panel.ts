import { fileURLToPath } from "node:url";
import { auditDirectionalPanel } from "../lib/consensus/directional-panel-evaluation.ts";

import { refreshStudyBoard } from "../lib/consensus/private-study-board.ts";

const board = process.argv.length === 3 && process.argv[2] === "--board";
if (process.argv.length !== 2 && !board) throw Error("Usage: evaluate-directional-panel.ts [--board]");
const root = fileURLToPath(new URL("../", import.meta.url));
const report = board ? await refreshStudyBoard(root) : await auditDirectionalPanel(root);
if ("needsReview" in report && (report.needsReview || report.intakeFailures)) process.exitCode = 2;
console.log(JSON.stringify(report, null, 2));
