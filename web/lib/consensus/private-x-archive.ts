import { join } from "node:path";
import { lstat } from "node:fs/promises";
import { lockedBytes } from "./confluence-inputs.ts";
import { digest } from "./history.ts";
import { RANGE_FUNDS, type RangeFund } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";

type Summary = {eligibleDays:number; withAllQueries:number; fundMentions:Record<RangeFund,number>;
  summedMentions:number; uniquePosts:number; originals:number; multipleFundPosts:number; excessMentions:number};
export type ArchiveCoverage = Summary | "review" | null;
const plan="bc6848f1097e2614868d9c17f87957a0891a6dceeec98f4e975607c9381b4981";
const database="83700a9ea921559b518896899b1e631299bf6b2c6e2f141cb18b5c8bd9f5f419";
const results="77b16c2fe671ab505d72618113561614a11b66fdfe18e9222e186b43625ab4f1";
const day="2026-11-16T00:00:00.000Z";

// April is a historical source audit. Do not join these totals to the live
// streams, the current language sample or any price, enrollment or outcome.
export async function readXArchive(root:string, asOf:string):Promise<ArchiveCoverage>{
  const dir=join(root,".consensus/private-research/x-overlap-v1");
  try{
    const folder=await lstat(dir);
    if(!folder.isDirectory() || folder.mode & 0o077)return "review";
  }catch(error){return (error as NodeJS.ErrnoException).code==="ENOENT" ? null : "review";}
  try{
    const record=await readResearchReceipt<{plan:string;database:string;checkedAt:string;report:Summary}>(
      join(dir,"verification.json"));
    if(!record || record.plan!==plan || record.database!==database || digest(record.report)!==results ||
        !Number.isFinite(Date.parse(asOf)) || !(Date.parse(record.checkedAt)>=Date.parse(day)) ||
        Date.parse(record.checkedAt)>Date.parse(asOf))return "review";
    await lockedBytes(join(dir,"x-coverage.sqlite"),database);
    return record.report;
  }catch{return "review";}
}

const count=(n:number)=>n.toLocaleString("en-US");
export function renderXArchive(input:ArchiveCoverage){
  if(!input)return "";
  const h='<h3 id="x-overlap">How often did the same X post mention several ETFs?</h3>';
  if(input==="review")return h+"<p>Recheck the private April coverage database and its source receipt.</p>";
  const all=input.uniquePosts;
  const cross=input.multipleFundPosts;
  return `<section aria-labelledby="x-overlap" class="historical-x">${h}
    <p>April 2026 · ${input.eligibleDays} UTC days with at least ten distinct contributors for each fund.
    ${count(input.summedMentions)} fund mentions came from <strong>${count(all)} distinct posts</strong>.
    ${count(input.originals)} were originals. The rest were replies or quotes.</p>
    <div class="x-bar" aria-hidden="true"><i style="width:${(100*cross/all).toFixed(2)}%"></i></div>
    <p class="x-labels"><span>One fund <b>${count(all-cross)}</b></span>
    <span>Several funds <b>${count(cross)}</b></span></p>
    <details><summary>See the five counts and what they include</summary>
    <p>Adding the counts would overstate the number of posts by ${count(input.excessMentions)}.
    On ${input.withAllQueries} of the ${input.eligibleDays} days, all six source searches returned records.</p>
    <table aria-label="April X mentions by fund"><thead><tr><th scope="col">Fund</th><th scope="col">Mentions</th></tr></thead>
    <tbody>${RANGE_FUNDS.map(f=>`<tr><th scope="row">${f}</th><td>${count(input.fundMentions[f])}</td></tr>`).join("")}</tbody></table>
    <p>The archive carries ticker tags without the text. Tags can refer to other assets.
    These counts cannot identify sentiment, verify current access or cast a vote.</p>
    <p>Aggregated from <a rel="noreferrer" href="https://huggingface.co/datasets/twitterapi-io/x-cashtag-mentions-2024-2026">X (Twitter) Cashtag Mentions 2024–2026, TwitterAPI.io</a>
    under <a rel="noreferrer" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>.
    The private database keeps daily totals only.</p></details></section>`;
}

export const xArchiveStyles=`
.historical-x {margin:30px 0 18px;max-width:78ch;font-variant-numeric:tabular-nums}
.historical-x .x-bar {height:9px;overflow:hidden;border-radius:3px;background:#a6cabd}
.historical-x .x-bar i {display:block;height:100%;margin-left:auto;border-left:2px solid #15242c;background:#e5bc72}
.historical-x .x-labels {display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;margin:6px 0 16px}
.historical-x .x-labels b {display:block;color:#e9f2ef}
.historical-x .x-labels span:last-child {text-align:right}
.historical-x table {max-width:380px;margin-top:7px}
.historical-x a {color:#a2d5bb;overflow-wrap:anywhere}
.historical-x summary {cursor:pointer;overflow-wrap:anywhere}
`;
