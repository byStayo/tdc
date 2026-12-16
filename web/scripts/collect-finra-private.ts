import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { loadFinraCredentials } from "./finra-credentials.ts";
import { finraAvailability, refreshFinra } from "./finra-weekly.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
async function main() {
  const args=process.argv.slice(2);
  if (args.length===1 && args[0]==="--availability") {
    try {
      console.log(JSON.stringify({status:"catalog-only",...await finraAvailability(),queried:false,published:false}));
    } catch {
      console.error("FINRA weekly catalog is missing, delayed or changed. No account or weekly query was used.");
      process.exitCode=2;
    }
    return;
  }
  if (args.length) {
    console.error("Usage: npm run consensus:finra-private [-- --availability]");
    process.exitCode=2;
    return;
  }
  const credentials=await loadFinraCredentials();
  if (!credentials) {
    console.error("FINRA setup required. Open scripts/connect-finra.command in Terminal with an activated free Public credential. No request was sent. Keep account details out of chat and Git.");
    process.exitCode=2;
    return;
  }
  const unlock=await acquirePublicationLock(root,"finra-private");
  let failure;
  try {
    console.log(JSON.stringify(await refreshFinra(root,credentials)));
  } catch {
    // Never include provider bodies, URLs with query values, or credentials.
    failure={error:new Error("Private FINRA verification incomplete")};
    console.error("FINRA could not verify a current weekly pair for all five funds. Check the account and --availability. The prior display was not republished.");
    process.exitCode=1;
  } finally {await finishPublicationLock(unlock,failure);}
}
try {await main();}
catch {
  console.error("Check private FINRA setup and the publisher lock. No credential values were logged.");
  process.exitCode=2;
}
