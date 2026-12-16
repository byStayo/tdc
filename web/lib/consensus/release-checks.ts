import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import type { HistoryEntry } from "./types.ts";

export const team = "bystayos-projects";
export const project = "v0-the-daily-consensus";
export const host = "thedailyconsensus.com";
const projectHash = "3e94d6baa3c8733109405afadfdfd9e1d4e90be57a34a1eaf36b633ddec47cb4";
const shaPattern = /^[a-f0-9]{40}$/;
const issuePattern = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/;

function validIssue(value:string) {
  if(!issuePattern.test(value))return false;
  const timestamp=value.slice(0,11)+value.slice(11,19).replaceAll("-",":")+"."+value.slice(20);
  return Number.isFinite(Date.parse(timestamp)) && new Date(timestamp).toISOString()===timestamp;
}

export function releaseArgs(args:string[]) {
  const [mode,commit,edition]=args;
  if (args.length===1 && mode==="--preflight") return {mode} as const;
  if (args.length!==3 || !["--check","--deploy","--verify"].includes(mode) ||
      !shaPattern.test(commit) || !validIssue(edition))
    throw Error("Use --preflight or one of --check, --deploy, --verify with the full commit and edition");
  return {mode:mode as "--check"|"--deploy"|"--verify",commit,edition};
}

export function checkBinding(config:string, org?:string, projectId?:string) {
  const p=JSON.parse(config);
  if (typeof p.orgId!=="string" || typeof p.projectId!=="string" || p.projectName!==project || p.settings?.rootDirectory ||
      (org!==undefined && org!==p.orgId) || (projectId!==undefined && projectId!==p.projectId) ||
      createHash("sha256").update(p.orgId+"/"+p.projectId).digest("hex")!==projectHash)
    throw Error("Expected the existing Vercel web-root project and team");
  return {projectName:project,orgId:p.orgId as string,projectId:p.projectId as string};
}

/** Determine intent from process start. Checkout, locks and public history
 * checks may themselves consume the last seconds before the opening. */
export function releaseWitness(mode:ReturnType<typeof releaseArgs>["mode"],startedAt:string,
  opening:string|null|undefined,at:string) {
  if(mode!=="--deploy"||!opening)return "none";
  if([startedAt,opening,at].some(d=>!Number.isFinite(Date.parse(d))||new Date(d).toISOString()!==d)||at<startedAt)
    throw Error("Invalid release clock");
  if(startedAt>=opening)return "after_open";
  return at<opening?"check":"missed";
}

export function deploymentUrl(output:string) {
  const value=output.trim();
  const prefix="https://"+project+"-", suffix="-"+team+".vercel.app";
  if (!value.startsWith(prefix) || !value.endsWith(suffix) ||
      !/^[a-z0-9-]+$/.test(value.slice(prefix.length,-suffix.length)))
    throw Error("Expected a single deployment URL for the existing project");
  return value;
}

/** The installed CLI 50 emits URLs to stdout and the empty result to stderr. */
export function listedDeployments(stdout:string,stderr:string) {
  const empty=stderr.split(/\r?\n/).some(line=>line.trim()==="> No deployments found.");
  if (!stdout.trim() && empty) return [];
  if (!stdout.trim() || empty || !stderr.includes("> Deployments for "+team+"/"+project+" "))
    throw Error("Unknown Vercel listing response. Reconcile in Vercel before release");
  return stdout.trim().split(/\r?\n/).map(deploymentUrl);
}

// After a staged deployment is promoted, CLI 50 can omit the aliases
// property entirely. Require an exact independent team listing in that
// case. Never override an explicit negative or conflicting inspection.
export function canonicalDeployment(output:string, listing?:{stdout:string;stderr:string}) {
  const p=JSON.parse(output);
  let confirmed=Array.isArray(p.aliases) && p.aliases.includes(host);
  if (!Object.hasOwn(p,"aliases") && listing) {
    const matches=listing.stdout.trim().split(/\r?\n/).map(line=>line.trim().split(/\s+/))
      .filter(fields=>fields[1]===host);
    confirmed=listing.stderr.split(/\r?\n/).some(line=>line.startsWith("> aliases found under "+team+" [")) &&
      matches.length===1 && matches[0].length===3 && matches[0][0]===p.url;
  }
  if (p.contextName!==team || p.name!==project || p.target!=="production" ||
      typeof p.id!=="string" || !/^dpl_[A-Za-z0-9]+$/.test(p.id) ||
      !confirmed || p.readyState!=="READY")
    throw Error("The public alias is not ready on the existing Vercel project");
  return {id:p.id as string,url:deploymentUrl("https://"+p.url)};
}

export function deliveryState(ours:HistoryEntry[], live:HistoryEntry[], current:string) {
  if (!Array.isArray(live) || !live.length || ours.length<2 || ours.at(-1)?.id!==current ||
      new Set(ours.map(row=>row.id)).size!==ours.length)
    throw Error("Missing or inconsistent edition history");
  if (isDeepStrictEqual(ours,live)) return "already_live";
  if (!isDeepStrictEqual(ours.slice(0,-1),live))
    throw Error("Public history differs from the preceding editions. Preserve the competing release");
  return "one_new_issue";
}

/** From web/, git archive still applies the current prefix to a :web subtree.
 * Enter the repository root explicitly or Git can return a successful empty tar. */
export function archiveArguments(commit:string) {
  if (!shaPattern.test(commit)) throw Error("Require a full Git revision");
  return ["-C","..","archive","--format=tar",commit+":web"];
}

export function archivePaths(tree:string) {
  if (!tree.endsWith("\0")) throw Error("Truncated Git tree");
  const files=new Set<string>();
  for (const item of tree.split("\0").filter(Boolean)) {
    const match=/^100(?:644|755) blob [a-f0-9]{40}\t([^\0\r\n\t]+)$/.exec(item);
    if (!match) throw Error("Only ordinary tracked files may enter the production bundle");
    const path=match[1], parts=path.split("/");
    if (files.has(path) || parts.some(p=>!p || p==="." || p===".." || p.includes("\\") ||
        [".consensus",".editorial",".git",".next",".vercel","node_modules"].includes(p.toLowerCase()) ||
        (p.toLowerCase().startsWith(".env") && path!==".env.example")))
      throw Error("Unexpected private or duplicate file in Git release");
    files.add(path);
  }
  for (const path of ["package.json","package-lock.json",".vercelignore","lib/consensus/current.json",
    "lib/consensus/evaluation-state.json","lib/community-current.json","public/consensus/index.json"]) {
    if (!files.has(path)) throw Error("Release tree is missing "+path);
  }
  return files;
}

/** A second submission is never needed to investigate an existing deployment. */
export function verifyAction(mode:"--deploy"|"--verify"|"--check", state:ReturnType<typeof deliveryState>,
  prior:string[], currentAlias:string) {
  if (mode==="--check") return;
  if (mode==="--verify") {
    if (state!=="already_live" || !prior.includes(currentAlias)) throw Error("Live edition and commit attribution do not match");
    return;
  }
  if (state!=="one_new_issue") throw Error("No new public issue. Leave the live edition alone");
  if (prior.length) throw Error("This commit has a deployment. Inspect it before any further release");
}

// If the provider accepts a request but the client loses the response,
// a second attempt could create a second production build. Pin the issue
// before the first network write. Keep this across errors and restarts.
export async function markSubmission(directory:string, edition:string, commit:string, baseDeployment:string) {
  if (!validIssue(edition) || !shaPattern.test(commit)) throw Error("Invalid submission pin");
  await durableDirectory(directory,0o700);
  try {
    await durableJSON(join(directory,edition+".submission.json"),
      {edition,commit,baseDeployment,startedAt:new Date().toISOString()},true);
  } catch(error) {
    if ((error as NodeJS.ErrnoException).code==="EEXIST")
      throw Error("A production submission for this issue was already started. Reconcile it in Vercel");
    throw error;
  }
}
