/** On-demand private data check. Nothing is added to the forecast or archive. */
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { verifyPublicationTree, digest } from "../lib/consensus/history.ts";
import { checkInputDelivery, deliveryTable, publishedInputs } from "../lib/consensus/input-delivery.ts";
import { fixedSampleStatus, type SavedFixedSample } from "../lib/consensus/stocktwits-reader.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";

const requireAll=process.argv[2]==="--require-inputs";
if (process.argv.length!==(requireAll?3:2))
  throw Error("Usage: npm run consensus:inputs [-- --require-inputs]");
const root=fileURLToPath(new URL("../",import.meta.url));
const {current}=await verifyPublicationTree(root);
const monitor=publishedInputs(current);
const release=await acquirePublicationLock(root,"connection-readout","following-digest.lock");
let failure;
try {
  const sample=await readResearchReceipt<SavedFixedSample>(resolve(root,".editorial/stocktwits-sample.json"));
  const latest=JSON.parse(await readFile(resolve(root,"lib/consensus/current.json"),"utf8"));
  if (digest(current)!==digest(latest)) throw Error("A newer issue arrived during the check");
  const now=new Date().toISOString();
  const delivery=checkInputDelivery(monitor,fixedSampleStatus(sample,now),now);
  const report=deliveryTable(delivery);
  if (delivery.expiresAt && delivery.expiresAt<=new Date().toISOString())
    throw Error("The private comparison expired during the check");
  console.log(report);
  if (requireAll && !delivery.allBeforeOpen) process.exitCode=2;
} catch(error) {
  failure={error};
  throw Error("Could not verify the current delivery against the issue and private receipt");
} finally {
  await finishPublicationLock(release,failure);
}
