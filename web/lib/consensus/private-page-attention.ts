import {join} from "node:path";
import {digest} from "./history.ts";
import {readResearchReceipt} from "./research-price-capture.ts";

type Row={fund:string;test:number;correct:number;priceCorrect:number;brier:number;controls:{brier:number}[]};
export type AttentionCheck=Row[]|null|"review";

// Pin the precise owner originals and result verified with verify-page-attention.py.
// A later capture must be independently checked before this card can display it.
const pins=["ea2ea88c373d3d299eb1762518116b5b7f25b976eb06f7881e0caaaca9c7df7f",
  "e198bd5c8b129f9fb85900aa97850f2210eae6d773713ad787d16fc50cd307f6",
  "7ce1e8793b5fd09b42ce3f178e8b5fbcf908031f3e7407f5bb76bde8264d894d"];
export async function attentionCheck(root:string):Promise<AttentionCheck>{
  const files=await Promise.all(["originals","panel","result"].map(name=>readResearchReceipt<{results:Row[]}>(
    join(root,".consensus/private-research/page-attention-v1",name+".json"))));
  if(files.every(v=>v===null))return null;
  if(files.some((v,i)=>!v || digest(v)!==pins[i]))return "review";
  return files[2]!.results;
}

export function renderAttentionCheck(data:AttentionCheck){
  if(!data)return "";
  const title='<h2 id="page-attention">Interest in market crashes</h2>';
  if(data==="review")return title+"<p>Check the original Wikimedia counts, dates and historical results.</p>";
  const sum=(key:"correct"|"priceCorrect")=>data.reduce((n,row)=>n+row[key],0);
  return title+`<section class="page-attention" aria-labelledby="page-attention">
    <p>Adding page views raised the number of correct calls from ${sum("priceCorrect")} to ${sum("correct")} out of 1,200.
    The probability estimates got worse for every fund. No vote changed.</p>
    <details><summary>Compare errors on 240 dates per ETF</summary>
      <p>Lower Brier scores mean smaller probability errors. The last column adds the change in weekly views of
      “Stock market crash” on English Wikipedia to the same price history.</p>
      <table aria-label="Probability error with and without Wikipedia views">
        <thead><tr><th scope="col">Fund</th><th scope="col">Prices</th><th scope="col">With views</th></tr></thead>
        <tbody>${data.map(r=>`<tr><th scope="row">${r.fund}</th><td>${r.controls[0].brier.toFixed(5)}</td><td>${r.brier.toFixed(5)}</td></tr>`).join("")}</tbody>
      </table>
      <p>Each model used 719 earlier sessions to train and 240 to choose settings.
      The final comparison ran from November 14, 2025 to November 2, 2026. The five funds share the same dates and attention series.</p>
      <p>Source · <a rel="noreferrer" href="https://doc.wikimedia.org/generated-data-platform/aqs/analytics-api/concepts/page-views.html">Wikimedia Analytics</a>
      (CC0). Page views count visits. They cannot identify traders or their opinions. These historical dates earn no forward credit.</p>
    </details></section>`;
}
