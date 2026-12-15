import {execFile} from "node:child_process";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual, promisify} from "node:util";
import {EPS_ID, issuerEps} from "./issuer-eps.ts";
import {issuerMargin, validateIssuerMargin, MARGIN_ID} from "./issuer-margin.ts";
import {ADJUSTED_FUNDS, isAdjusted, issuerAdjusted, type AdjustedFund} from "./issuer-adjusted.ts";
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

const verifyEps = fileURLToPath(new URL("../../scripts/verify-tesla-eps.py",import.meta.url));

export async function loadIssuerEps(root:string, cutoff:string) {
  const row=issuerEps(cutoff);
  if (!row) return null;
  const {stdout}=await promisify(execFile)("python3",["-B",verifyEps,"--root",root,"--cutoff",cutoff],
    {timeout:30_000, maxBuffer:16_384, encoding:"utf8"});
  if (!isDeepStrictEqual(JSON.parse(stdout),row.issuerEps))
    throw Error("EPS survey, filings or positions differ from review");
  return row;
}

const verifyAdjusted = fileURLToPath(new URL("../../scripts/verify-issuer-adjusted.py",import.meta.url));

export async function loadAdjusted(root:string, fund:AdjustedFund, cutoff:string) {
  const row=issuerAdjusted(fund,cutoff);
  if (!row) return null;
  const {stdout}=await promisify(execFile)("python3",["-B",verifyAdjusted,"--root",root,"--cutoff",cutoff,"--fund",fund],
    {timeout:30_000, maxBuffer:16_384, encoding:"utf8"});
  if (!isDeepStrictEqual(JSON.parse(stdout),row.issuerAdjusted))
    throw Error("EPS or SEC data differ from review for "+fund);
  return row;
}

export async function loadAdjustedPanel(root:string,cutoff:string,report:(fund:AdjustedFund)=>void) {
  const panel:Signal[]=[];
  for (const fund of ADJUSTED_FUNDS) {
    const row=await loadAdjusted(root,fund,cutoff).catch(()=>{report(fund); return null;});
    if (row) panel.push(row);
  }
  return panel;
}

export async function verifyIssuerMargin(root:string,signals:Signal[],cutoff:string) {
  validateIssuerMargin(signals,cutoff);
  const row=signals.find(s=>s.id===MARGIN_ID);
  if (row && !isDeepStrictEqual(row,await loadIssuerMargin(root,cutoff)))
    throw Error("Could not reproduce the issuer margin for this edition");
  const eps=signals.find(s=>s.id===EPS_ID);
  if (eps && !isDeepStrictEqual(eps,await loadIssuerEps(root,cutoff)))
    throw Error("Could not reproduce the two EPS comparisons for this edition");
  for (const s of signals.filter(isAdjusted)) {
    if (!isDeepStrictEqual(s,await loadAdjusted(root,s.issuerAdjusted!.fund,cutoff)))
      throw Error("Could not reproduce the adjusted issuer results for this edition");
  }
}
