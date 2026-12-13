import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { fileURLToPath } from "node:url";
import { collectPriorPremarketEvidence } from "../lib/consensus/prior-premarket-evidence.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const release = await acquirePublicationLock(root, "prior-premarket");
try {
  const rows = await collectPriorPremarketEvidence(root);
  console.log(JSON.stringify(rows));
  if (rows.some(r => r.status !== "observed")) process.exitCode = 2;
} finally { await finishPublicationLock(release); }
