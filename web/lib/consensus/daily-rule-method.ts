import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {dirname,join} from "node:path";
import {fileURLToPath} from "node:url";

// Pin the signed transforms, control, intake, forecast and review code in
// every registration. HTTP transports, the append-only release book and
// calendar extensions have separate identity / evidence checks.
const modules=[
  "daily-bond-point", "daily-crowd-point", "daily-editorial-point", "daily-option-point",
  "daily-rule-book", "daily-rule-breadth", "daily-rule-features", "daily-rule-trials", "daily-rule-window",
  "daily-rule-review", "engines/v2", "engines/v3", "foreign-duration-point", "iwm-earnings-point", "iwm-statement-point",
  "learning", "learning-audit", "listed-income-point", "model", "repo-use",
  "secondary-study", "secondary-study-model", "study-readiness", "taiwan-month-turn", "treasury-savings-point", "tw-institution-point",
] as const;
function native(name:string){
  return readFile(join(dirname(fileURLToPath(import.meta.url)),name+".ts"));
}
export async function methodDigest(load:(name:string)=>Promise<Buffer>=native){
  const files=await Promise.all(modules.map(async name=>[name,createHash("sha256").update(await load(name)).digest("hex")]));
  return createHash("sha256").update(JSON.stringify(files)).digest("hex");
}
let thisProcess:Promise<string>|undefined;
export async function assertMethod(expected:string){
  // These modules are imported once by each short-lived publisher command.
  if(await (thisProcess??=methodDigest())!==expected)
    throw Error("The daily trial implementation differs from its preregistered digest");
}
