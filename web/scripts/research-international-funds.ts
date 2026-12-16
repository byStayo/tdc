import {fileURLToPath} from "node:url";
import {acquirePublicationLock, finishPublicationLock} from "../lib/publication-lock.ts";
import {screenInternational} from "../lib/consensus/international-equity-study.ts";

const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== "--free-only")) throw Error("Expected [--free-only]");
const root = fileURLToPath(new URL("../",import.meta.url));
const release = await acquirePublicationLock(root,"private-international-study");
let failure;
try {
  console.log(JSON.stringify(await screenInternational(root, args.length === 1)));
} catch (error) {
  failure = {error};
  throw error;
} finally {
  await finishPublicationLock(release,failure);
}
