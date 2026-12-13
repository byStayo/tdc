import {execFile} from "node:child_process";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual, promisify} from "node:util";
import {issuerMargin, validateIssuerMargin, MARGIN_ID} from "./issuer-margin.ts";
import type {Signal} from "./types.ts";

const verify = fileURLToPath(new URL("../../scripts/verify-issuer-margins.py",import.meta.url));

export async function loadIssuerMargin(root:string, cutoff:string) {
  const row=issuerMargin(cutoff);
  if (!row) return null;
  const {stdout}=await promisify(execFile)("python3",["-B",verify,"--root",root,"--cutoff",cutoff],
    {timeout:30_000, maxBuffer:16_384, encoding:"utf8"});
  if (!isDeepStrictEqual(JSON.parse(stdout),row.issuerMargin))
    throw Error("Issuer expectations, filings or fund weights differ from review");
  return row;
}

export async function verifyIssuerMargin(root:string,signals:Signal[],cutoff:string) {
  validateIssuerMargin(signals,cutoff);
  const row=signals.find(s=>s.id===MARGIN_ID);
  if (row && !isDeepStrictEqual(row,await loadIssuerMargin(root,cutoff)))
    throw Error("Could not reproduce the issuer margin for this edition");
}
