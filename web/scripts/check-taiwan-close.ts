import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { prepareTaiwanClose, resolveTaiwanDated, verifyTaiwanClose } from "../lib/consensus/taiwan-close-source.ts";
import { collectTaiwan } from "../lib/consensus/taiwan.ts";
import { publicText } from "../lib/consensus/public-source.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
if (args.length > 1 || args.length && args[0] !== "--compare-live") throw Error("Expected [--compare-live]");
const release = await acquirePublicationLock(root, "taiwan-close");
let failure;
try {
  const report = await prepareTaiwanClose(root);
  if (args.length && report.status === "confirmed") {
    const cache = new Map<string, ReturnType<typeof publicText>>();
    const once = (url: string) => {
      if (!cache.has(url)) cache.set(url, publicText(url));
      return cache.get(url)!;
    };
    const api = await collectTaiwan(once);
    const comparison = await verifyTaiwanClose(root, api, new Date().toISOString());
    const resolved = await resolveTaiwanDated(root, api, once, new Date().toISOString());
    const publication = resolved === api ? comparison : await verifyTaiwanClose(root, resolved, new Date().toISOString());
    console.log(JSON.stringify({
      report, comparison, publication,
      transport: resolved === api ? "api" : "dated",
      api: api.map(s => ({ id: s.id, status: s.status, date: s.source.observedAt, received: s.source.retrievedAt }))
    }));
    if (publication.status !== "matched") process.exitCode = 2;
  } else console.log(JSON.stringify(report));
} catch (error) { failure = { error }; throw error; }
finally { await finishPublicationLock(release, failure); }
