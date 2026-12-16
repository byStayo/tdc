import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { collectSessionMonitor, stageSessionMonitor } from "../lib/consensus/session-monitor.ts";

const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== "--stage"))
  throw Error("Usage: collect-session-monitor.ts [--stage]");
const root = fileURLToPath(new URL("../", import.meta.url));
const release = await acquirePublicationLock(root, "session-monitor");
let failure: { error: unknown } | undefined;
try {
  const result = args.length ? await stageSessionMonitor(root) : { monitor: await collectSessionMonitor(root), staged: false };
  console.log(JSON.stringify(result));
  if (result.monitor.funds.some(row => !row.regular || !row.premarket)) process.exitCode = 2;
} catch (error) {
  failure = { error };
  throw error;
} finally {
  await finishPublicationLock(release, failure);
}
