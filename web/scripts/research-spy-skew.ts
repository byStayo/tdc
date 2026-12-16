import {fileURLToPath} from "node:url";
import {spySkewStudy} from "../lib/consensus/spy-skew-study.ts";

const args = process.argv.slice(2);
if (args.length > 1 || (args.length && !["--capture","--seal"].includes(args[0])))
  throw Error("Expected [--capture | --seal]");
const root = fileURLToPath(new URL("../",import.meta.url));
const mode = args[0] === "--capture" ? "capture" : args[0] === "--seal" ? "seal" : "replay";
try {
  console.log(JSON.stringify(await spySkewStudy(root,mode)));
} catch (error) {
  // JSON parser excerpts and embedded transport errors can contain source data.
  console.error(error instanceof Error && !(error instanceof SyntaxError) ? error.message : "Invalid SPY skew receipt");
  process.exitCode = 1;
}
