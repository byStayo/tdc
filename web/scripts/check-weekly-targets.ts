import { fileURLToPath } from "node:url";
import { weeklyTargetSamples, verifyWeeklyTargetSources } from "../lib/consensus/weekly-target-source.ts";
import { targetGroups, weeklyTargetWindow } from "../lib/consensus/weekly-targets.ts";
import type { Snapshot } from "../lib/consensus/types.ts";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { TARGET_ID } from "../lib/consensus/issuer-analyst.ts";
import { sampleFund } from "../lib/consensus/analyst-holdings.ts";

if (process.argv.length !== 2) throw Error("Usage: npm run consensus:check-weekly-targets");
const root = fileURLToPath(new URL("../",import.meta.url));
const at = new Date().toISOString();
const window = weeklyTargetWindow(at);
try {
  const samples = await weeklyTargetSamples(root,at);
  if (samples.length) {
    const current:Snapshot = JSON.parse(await readFile(join(root,"lib/consensus/current.json"),"utf8"));
    // Exercise native verification in memory with the ordinary readings absent.
    const signals = current.signals.filter(s => s.id !== TARGET_ID && !sampleFund(s.id) && !s.id.startsWith("etf-analyst-range-"));
    await verifyWeeklyTargetSources(root,{...current,cutoff:at,issuedAt:at,signals,weeklyTargets:samples});
  }
  console.log(JSON.stringify({asOf:at,window,groups:samples.map(({group,higher,lower,unchanged,uncertain,copies}) =>
    ({group,higher,lower,unchanged,uncertain,issues:copies.map(c=>c.edition)}))}));
  if (samples.length !== targetGroups.length) process.exitCode = 2;
} catch {
  console.error("Verify the two opening archives, their analyst histories, ETF holdings and original clocks.");
  process.exitCode = 2;
}
