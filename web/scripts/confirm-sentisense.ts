import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { sentisenseCredential } from "../lib/consensus/sentisense.ts";
import { verifyOwnerConfirmation } from "../lib/consensus/sentisense-discovery.ts";
import { measuredSentiSense } from "../lib/consensus/sentisense-usage.ts";

const args = process.argv.slice(2);
if (args.length > 1 || (args.length && args[0] !== "--owner-confirmed")) throw Error("Expected [--owner-confirmed]");
const root = fileURLToPath(new URL("../", import.meta.url));
const directory = join(root, ".consensus", "private-sentisense");
const release = await acquirePublicationLock(root, "verify-sentisense-account");
let failure: { error: unknown } | undefined;
try {
  const { access } = await sentisenseCredential(directory);
  if (!args.length) {
    console.log(JSON.stringify({ local: access, requests: 0 }));
  } else {
    const { receive } = measuredSentiSense(root);
    const result = await verifyOwnerConfirmation(directory, { receive });
    const current = (await sentisenseCredential(directory)).access;
    console.log(JSON.stringify({ ...result, local: current }));
    if (current !== "configured") process.exitCode = 2;
  }
} catch {
  const error = Error("SentiSense account verification failed. Check the local setup.");
  failure = { error };
  throw error;
} finally {
  await finishPublicationLock(release, failure);
}
