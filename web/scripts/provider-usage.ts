import { fileURLToPath } from "node:url";
import { readSentiSenseUsage } from "../lib/consensus/sentisense-usage.ts";

if (process.argv.length !== 2) throw Error("Use npm run consensus:provider-usage without additional arguments");
const root = fileURLToPath(new URL("../", import.meta.url));
const report = await readSentiSenseUsage(root);
console.log(JSON.stringify({
  scope: "Local SentiSense request counts from this publisher. Account-wide usage and the actual balance are unknown.",
  scenarioBasis: "One warm run on each trading morning, all social channels active. The provider reports only per-minute capacity.",
  ...report,
}, null, 2));
