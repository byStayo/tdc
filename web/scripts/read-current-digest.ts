/** Interactive, owner-only output. Do not pipe this report to a durable log. */
import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { currentDigestTable } from "../lib/consensus/current-digest-table.ts";
import { currentDigest } from "../lib/consensus/current-digest.ts";

const table = process.argv.length === 3 && process.argv[2] === "--table";
if (!table && process.argv.length !== 2) throw Error("Usage: npm run editorial:digest [-- --table]");
const root = fileURLToPath(new URL("../", import.meta.url));
const release = await acquirePublicationLock(root, "current-social-digest", "following-digest.lock").catch(error => {
  if (error instanceof Error && error.message === "Publication lock is busy") {
    console.error("A collection or release is using the digest. Retry once that run finishes.");
    process.exit(2);
  }
  throw Error("Could not reserve the local digest for reading.");
});
let failure;
try {
  const now = () => new Date().toISOString();
  const digest = await currentDigest(root, now());
  if (!digest.firstExpiry || digest.firstExpiry <= now()) {
    console.log("No current private sample. The weekday feeds can refresh free sources.");
    process.exitCode = 2;
  } else {
    console.log(table ? currentDigestTable(digest, now()) : JSON.stringify(digest, null, 2));
  }
} catch (error) {
  failure = { error };
  throw Error("Current discussion could not be checked. No private reading was issued.");
} finally {
  await finishPublicationLock(release, failure);
}
