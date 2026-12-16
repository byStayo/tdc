import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual, promisify } from "node:util";
import { gunzipSync } from "node:zlib";
import { parsePayrollRelease } from "./bls-payroll-news.ts";
import { ECB_FIXES, ecbPoints } from "./ecb-fixes.ts";
import { digest } from "./history.ts";
import { internationalHistory, internationalDirectory } from "./international-equity-history.ts";
import { priorYieldPoints } from "./japan-bond-study.ts";
import { loadJapanHistory } from "./japan-long-bonds-source.ts";
import { parseNyFedStockOutlook } from "./nyfed-stock-outlook.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { parseTicRelease, type TicReleaseReading } from "./tic-release.ts";
import { newYorkDate } from "./time.ts";

export const studyDirectory = ".consensus/private-research/confluence-v1";
export const policyHash = "dbd5affdb55b2a9707c7b98af4e67fd6baeb811bb082181b8cdcac6add7c2052";
export const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const firstMonth = "2023-11";
const privateDir = (root: string, suffix: string) => join(root, ".consensus/private-" + suffix);
export const sourceHashes = {
  ecb: "8904e7aa8a8e799179312a440b5c22db51ddc77231f5b1b155a9a4bde0d53c06",
  ecbControl: "21b5d6569e144c20e1e0c5d82bab525d03ba5993e253c2e204449aca967d6ff1",
  japan: ["85710e5037db557a8e1a81455f477c0e07738e3b041c7dda6d7c8248eda15908",
    "d327abd86fe879f48775a7be025c1dc76e66c4968380e734932f6a2b59079ee4"],
  cftc: "54c6c9bae2f7036e31e3421211bea17ca049d3f442e6e383c85ee48b28df7813",
  sce: "3579bfee0d231c125f0f2fea3f0b74ae1f8b392fce050882d43758bd9af5525a",
  tic: "a3548b006287bb23a9369d6ba140829a8ada10cc2b202b78af07ccc78923fa43",
  payroll: "c515848fb40c480dfa978a43bff6da4b065edd41310a9cc9bd46888ce77dd9e6",
  exclusions: "ea37981051014d807c40f105caca35e89169ff831b6d20963a2354d3b5687bc8",
  sec: "e95a204b03ab7e9e39f5e6d63fba44aa12b84bc25a9f920c340575d50ab9bb09",
  international: "5b35c3b948c252c959b9fea8315b54cbf4043be7b4bdd8b69d5f9e779b3f07f1",
  fed: ["253fa4874184620f78f4a6f5174fc75f8995f1dc5eb2c77a4cced2366ed01fc6",
    "e5bb00d5bd84171fdda28bb5a8770d39c8feaae024eb5f134c1e38ef6e2a8220"],
} as const;

export async function lockedBytes(file: string, expected?: string) {
  const stat = await lstat(file);
  if (!stat.isFile() || (stat.mode & 0o077) || !stat.size || stat.size > 4_000_000)
    throw Error("Expected a bounded private original");
  const bytes = await readFile(file);
  if (expected && sha(bytes) !== expected) throw Error("Changed confluence original " + expected.slice(0, 12));
  return bytes;
}

const fullECB = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.xml";
export function currencyChanges(text: string, recent: string) {
  // Check all seven currencies before discarding post-launch dates. Restrict
  // XML parsing to the study window so the full 1999 archive stays bounded.
  const through = text.indexOf('<Cube time="2023-11-01"');
  if (through < 0 || !text.endsWith("</gesmes:Envelope>")) throw Error("Incomplete ECB delivery");
  const full = ecbPoints(text.slice(0, through)), control = ecbPoints(recent);
  for (const code of ["USD", "JPY", "GBP", "CHF", "CAD", "AUD", "CNY"]) {
    const rows = full.get(code);
    if (!rows || rows.length !== 794 || new Set(rows.map(x => x.date)).size !== rows.length ||
        !isDeepStrictEqual(rows.slice(-65), control.get(code)))
      throw Error("ECB original and separate control differ for " + code);
  }
  const usd = full.get("USD")!.filter(x => x.date < "2026-11-03");
  return usd.slice(1).map(({date, value}, i) => ({day: date, value: Math.log(value / usd[i].value)}));
}
async function currencyInput(root: string) {
  const original = await readResearchReceipt<{url:string;sha256:string;gzip:string}>(
    join(root, studyDirectory, "ecb.json"));
  const short = await readResearchReceipt<{url:string;sha256:string;text:string}>(
    join(privateDir(root, "ecb-fixes/v1"), sourceHashes.ecbControl + ".json"));
  if (!original || original.url !== fullECB || original.sha256 !== sourceHashes.ecb ||
      !short || short.url !== ECB_FIXES || short.sha256 !== sourceHashes.ecbControl || sha(short.text) !== short.sha256)
    throw Error("Missing original ECB history or separate control");
  const xml = gunzipSync(Buffer.from(original.gzip,"base64"), {maxOutputLength:9_000_000});
  if (sha(xml) !== original.sha256) throw Error("Different ECB history");
  return currencyChanges(xml.toString("utf8").trimEnd(), short.text);
}

interface Outlook {
  referenceMonthEnd: string;
  publicationDate: string;
  meanHigherStockPricesPercent: number;
  sha256: string;
}
async function outlook(root: string) {
  const { stdout } = await promisify(execFile)("python3", ["-B","scripts/collect-nyfed-outlook-releases.py","--cached-only"],
    {cwd: root,maxBuffer:2_000_000});
  const {rows,summary} = JSON.parse(stdout) as { rows:Outlook[];summary:{complete:boolean;pending:number} };
  if (digest(rows) !== sourceHashes.sce || !summary.complete || summary.pending) throw Error("Different SCE census");
  const result = [];
  for (const row of rows.filter(r => r.publicationDate >= firstMonth)) {
    const day = row.publicationDate;
    const file = join(privateDir(root,"nyfed-outlook/releases"),day.slice(0,4)+"-"+day.replaceAll("-","")+".html");
    const actual = parseNyFedStockOutlook((await lockedBytes(file,row.sha256)).toString(),day);
    if (actual.observedAt !== row.referenceMonthEnd || actual.value !== row.meanHigherStockPricesPercent)
      throw Error("Household expectation differs from NY Fed release");
    result.push({day,value:actual.value});
  }
  return result;
}

type Month = {day:string;value:number};
type Tic = {day:string;key:string;originalSHA256:string;reading:TicReleaseReading};
async function capitalInput(root: string) {
  const folder = privateDir(root,"tic-treasury-demand");
  const cohort = JSON.parse((await lockedBytes(join(folder,"source-cohort.json"),sourceHashes.tic)).toString()) as
    { targets:Tic[];excluded:{day:string}[] };
  const points: Month[] = [];
  for (const row of cohort.targets.filter(x => x.day >= firstMonth)) {
    const html = await lockedBytes(join(folder,"sources",row.key+".html"),row.originalSHA256);
    const actual = parseTicRelease(html.toString());
    if (!isDeepStrictEqual(actual,row.reading) || actual.releasedAt.slice(0,10) >= row.day)
      throw Error("Treasury original or publication day mismatch");
    points.push({day:actual.releasedAt.slice(0,10),value:actual.netTreasuryOfficial+actual.netTreasuryPrivate});
  }
  return {points, stop:cohort.excluded.map(x => x.day)};
}

type Employment = {period:string;releaseDay:string;releasedAt:string;url:string;sha256:string;
  combinedChecked:boolean;headlineJobs:number;revisionJobs:number};
async function payrollInput(root: string) {
  const folder = privateDir(root,"bls-payroll-news");
  const {targets} = JSON.parse((await lockedBytes(join(folder,"source-targets.json"),sourceHashes.payroll)).toString()) as {targets:Employment[]};
  const {excluded} = JSON.parse((await lockedBytes(join(folder,"source-qualified.json"),sourceHashes.exclusions)).toString()) as {excluded:{date:string}[]};
  const points: Month[] = [];
  for (const t of targets.filter(x => x.releaseDay >= firstMonth)) {
    const bytes = gunzipSync(await lockedBytes(join(folder,"originals",t.sha256+".gz")),{maxOutputLength:3*1024*1024});
    if (sha(bytes) !== t.sha256 || !t.combinedChecked || t.period.endsWith("-01"))
      throw Error("Wrong payroll original or annual benchmark");
    let html;
    try {html = new TextDecoder("utf8",{fatal:true}).decode(bytes);}
    catch {html = new TextDecoder("windows-1252").decode(bytes);}
    const actual = parsePayrollRelease(html,{period:t.period,day:t.releaseDay,url:t.url});
    if (Date.parse(actual.releasedAt) !== Date.parse(t.releasedAt) || actual.combined === null ||
        actual.combined !== t.revisionJobs || actual.headline !== t.headlineJobs)
      throw Error("BLS release changed");
    points.push({day:t.releaseDay,value:actual.combined/1000});
  }
  return {points,stop:excluded.map(({date}) => date.slice(4)+"-"+date.slice(0,2)+"-"+date.slice(2,4))};
}

/** A newer unusable release ends the earlier value. A same-day release cannot enter at 8 a.m. */
export function previousPoint(points: Month[], day:string, lifetime:number, stop:string[] = []) {
  const prior = points.findLast(x => x.day < day);
  if (!prior || Date.parse(day) - Date.parse(prior.day) > lifetime * 86400000 ||
      stop.some(d => prior.day < d && d < day)) return;
  if (!Number.isFinite(prior.value)) throw Error("Invalid prior value");
  return prior;
}

type Filing = {form:string;filed:string;accepted:string;items:string};
type Change = {issuer:number;target:string;report:Filing;release:Filing;level:number;comparison:number};
type Archive = {events:Change[];checks:{issuer:number}[];missing:unknown[]};
export function earningDays(events: Change[], covered: Set<number>) {
  const groups = new Map<string, Change[]>();
  for (const row of events) {
    if (!covered.has(row.issuer) || row.report.form !== "10-Q" || row.release.form !== "8-K" ||
        !row.release.items.split(",").map(s => s.trim()).includes("2.02") ||
        newYorkDate(row.report.accepted) !== newYorkDate(row.release.accepted) ||
        [row.report,row.release].some(f => f.filed >= row.target || newYorkDate(f.accepted) >= row.target) ||
        !Number.isFinite(row.level) || !Number.isFinite(row.comparison)) throw Error("Late or invalid earnings record");
    const key = row.target + ":" + row.issuer;
    groups.set(key,[...(groups.get(key) ?? []),row]);
  }
  const days = new Map<string,number>();
  for (const group of groups.values()) if (group.length === 1) {
    const row = group[0];
    days.set(row.target,(days.get(row.target) ?? 0)+Math.sign(row.level-row.comparison));
  }
  return days;
}
async function earningsInput(root:string) {
  const bytes = await lockedBytes(join(privateDir(root,"sec-earnings-breadth"),"source.json"),sourceHashes.sec);
  const {receipt,hash} = JSON.parse(bytes.toString()) as {receipt:Archive;hash:string};
  const covered = new Set(receipt.checks.map(x=>x.issuer));
  if (digest(receipt) !== hash || covered.size !== 93 || receipt.missing.length !== 7 || receipt.events.length !== 406)
    throw Error("Changed SEC panel or missing coverage disclosure");
  return earningDays(receipt.events,covered);
}

export async function economicInputs(root: string) {
  const {rows,files} = await loadJapanHistory(root,"2026-11-30",new Date().toISOString());
  if (!isDeepStrictEqual(files.map(x=>x.sha256),sourceHashes.japan)) throw Error("Different Japan rates vintage");
  const panel = await internationalHistory(root,{live:false});
  const {originals} = JSON.parse((await lockedBytes(join(internationalDirectory(root),"comparison.json"),
    sourceHashes.international)).toString());
  if (!isDeepStrictEqual(panel.map(({fund,digest,receivedAt})=>({fund,digest,receivedAt})),originals) ||
      panel[0].fund !== "VXUS") throw Error("International control drift");
  return {rates:priorYieldPoints(rows.filter(x=>x.date <= "2026-11-02")), international:panel[0].values,
    fx:await currencyInput(root), retail:await outlook(root), capital:await capitalInput(root),
    news:await payrollInput(root), earnings:await earningsInput(root)};
}
