/** Interactive, owner-only output. Do not pipe this report to a durable log. */
import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { currentDigest } from "../lib/consensus/current-digest.ts";

if (process.argv.length !== 2) throw Error("Usage: npm run editorial:digest");
const root = fileURLToPath(new URL("../", import.meta.url));
const release = await acquirePublicationLock(root, "current-social-digest", "following-digest.lock");
let failure;
try {
  const now = () => new Date().toISOString();
  const digest = await currentDigest(root, now());
  if (!digest.firstExpiry || digest.firstExpiry <= now()) {
    console.log("No current private sample. The weekday feeds can refresh free sources.");
    process.exitCode = 2;
  } else {
    console.log(JSON.stringify(digest, null, 2));
  }
} catch (error) {
  failure = { error };
  throw Error("Current discussion could not be checked. No private reading was issued.");
} finally {
  await finishPublicationLock(release, failure);
}
