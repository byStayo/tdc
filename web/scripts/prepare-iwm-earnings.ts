import { fileURLToPath } from "node:url";
import { prepareIwmStatements } from "../lib/consensus/iwm-statement-source.ts";
import { prepareIwmEarnings } from "../lib/consensus/iwm-earnings-source.ts";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";

if (process.argv.length !== 2) throw Error("This collector admits only the next scheduled opening");
const root = fileURLToPath(new URL("../", import.meta.url));
const release = await acquirePublicationLock(root, "iwm-filing-earnings");
let failure;
try {
  const earnings = await prepareIwmEarnings(root);
  const statements = await prepareIwmStatements(root);
  console.log(JSON.stringify({ earnings, statements }));
} catch (error) {
  // Python errors may contain filing content. Keep the public status bounded.
  const message = error instanceof Error && /^(IWM earnings: |Source HTTP )/.test(error.message)
    ? error.message : "SEC retrieval or original-document verification failed";
  failure = {error: new Error(message)};
  throw failure.error;
} finally {
  await finishPublicationLock(release, failure);
}
