import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkReviewSources, prepareReviewSources } from "../lib/consensus/review-sources.ts";
import { validateReview, type ReviewPacket } from "../lib/consensus/reviewed.ts";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const verify = process.argv.length === 3 && process.argv[2] === "--verify";
if (!verify && process.argv.length !== 2) throw Error("Usage: check-review-sources.ts [--verify]");
const release = await acquirePublicationLock(root, "review-primary-releases");
try {
  if (verify) {
    const packet: ReviewPacket = JSON.parse(await readFile(join(root, "lib/consensus/reviewed-developments.json"), "utf8"));
    validateReview(packet, new Date().toISOString());
    const checked = await checkReviewSources(root, packet.sources);
    console.log(JSON.stringify({ checked, reviewedAt:packet.reviewedAt }));
  } else {
    const result = await prepareReviewSources(root);
    console.log(JSON.stringify(result));
    if (result.issues.length) process.exitCode = 2;
  }
} finally { await finishPublicationLock(release); }
