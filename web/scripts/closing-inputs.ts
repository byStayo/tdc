import {fileURLToPath} from "node:url";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {closingInputs,PendingClosingInputs} from "../lib/consensus/closing-inputs.ts";

const root = fileURLToPath(new URL("../",import.meta.url));
const args = process.argv.slice(2);
const [session,action] = args;
if (!/^\d{4}-\d\d-\d\d$/.test(session) || !(args.length === 1 ||
    args.length === 2 && ["--capture","--resume"].includes(action)))
  throw Error("Usage: consensus:closing-inputs -- YYYY-MM-DD [--capture | --resume]");
const release = await acquirePublicationLock(root,"closing-inputs");
let failure;
try {
  if (action === "--resume") {
    const {resumeClosingStudy} = await import("../lib/consensus/closing-resume.ts");
    const result = await resumeClosingStudy(root,session);
    console.log(JSON.stringify(result));
    if (result.status !== "verified") process.exitCode = 2;
  } else {
    const {body,sha256} = await closingInputs(root,session,action === "--capture");
    console.log(JSON.stringify({session,edition:body.edition,preopenObservedAt:body.observedAt,checkedAt:body.checkedAt,
      check:"native_and_issuer_only",matched:body.funds.map(r=>r.fund),exDates:body.funds.filter(r=>r.cash).map(r=>r.fund),sha256}));
  }
} catch (error) {
  if (action === "--capture" && error instanceof PendingClosingInputs) {
    console.log(JSON.stringify({session,status:"pending_native_bars",matched:error.matched,
      pending:error.pending,staged:false}));
    process.exitCode = 2;
  } else {
    failure = {error};
    throw error;
  }
} finally {
  await finishPublicationLock(release,failure);
}
