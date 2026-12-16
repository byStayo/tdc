import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { PROJECT_ROOT, saveEditorialEvidence, type EditorialEvidence } from "./collect-editorial-evidence.ts";
import { attachReviewedReleases } from "../lib/reviewed-releases-editorial.ts";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";

const [input,...ids] = process.argv.slice(2);
if (!input || !ids.length) throw Error("Usage: editorial:attach-releases -- ORIGINAL_EVIDENCE_PATH RELEASE_ID ...");
const release = await acquirePublicationLock(PROJECT_ROOT,"attach-reviewed-releases");
try {
  const folder = join(PROJECT_ROOT,".editorial");
  const { editorial } = JSON.parse(await readFile(join(folder,"latest-preparation.json"),"utf8"));
  if (resolve(input) !== editorial.output || dirname(editorial.output) !== folder)
    throw Error("Use the evidence path from the latest preparation");
  const original: EditorialEvidence = JSON.parse(await readFile(editorial.output,"utf8"));
  if (original.collectedAt !== editorial.collectedAt || original.schemaVersion !== 1 || original.scope !== "market")
    throw Error("Evidence and preparation differ");
  const enriched = await attachReviewedReleases(PROJECT_ROOT,original,ids);
  const output = await saveEditorialEvidence(enriched,PROJECT_ROOT);
  console.log(JSON.stringify({ output, collectedAt:original.collectedAt,
    added:enriched.sources.slice(original.sources.length).map(({id,title,url,observationDates})=>({id,title,url,observationDates})) }));
} finally { await finishPublicationLock(release); }
