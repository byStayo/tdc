import {join} from "node:path";
import type {evaluateOptionMove} from "./option-move-test.ts";
import {privateStudyPacket} from "./private-study-packet.ts";

// The owner view reads only the independently reproduced packet. Never
// import raw observations or the evaluators in a public component.
export const optionMovePin = "8aee30f4e4f1618e70b42860c770b998e90808bd881835a7ad7bcea31e454460";
type Packet = Awaited<ReturnType<typeof evaluateOptionMove>>;
export type OptionMoveReview = Pick<Packet["results"][number],"fund"|"test">[] | "review" | null;
export async function privateOptionMove(root:string):Promise<OptionMoveReview> {
  const status = await privateStudyPacket<Packet>(join(root,".consensus/private-research/option-move-v1"),
    {"comparison.json":optionMovePin});
  if (!status || status==="review") return status;
  return status.results.map(({fund,test})=>({fund,test}));
}
const pct = (x:number|null) => x===null?"—":((x>0?"+":"")+(x*100).toFixed(1)+"%");
export function renderOptionMove(rows?:OptionMoveReview) {
  if (!rows) return "";
  const heading='<h2 id="option-move">Did changes in options exposure predict the next session?</h2>';
  if (rows==="review") return heading+"<p>Check the private comparison against the independent reconstruction.</p>";
  const total=(field:"calls"|"correct"|"abstentions")=>rows.reduce((s,r)=>s+r.test[field],0);
  const correct=(i:number)=>rows.reduce((s,r)=>s+r.test.controls[i].hits,0);
  const names = ["Always up","Chance","Futures"];
  return `<section aria-labelledby="option-move" class="confluence futures-test">
    ${heading}
    <p>We compared leveraged funds’ exposure to options on futures with their positions in the underlying contracts.
      This historical test reuses 195 mornings per fund. The last 39 ran from February 9 through November 2, 2026.</p>
    <div class="cf-top"><div>Correct calls<b>${total("correct")} / ${total("calls")}</b></div>
      <div>Abstentions<b>${total("abstentions")}</b></div><div>Passed<b>${rows.filter(r=>r.test.pass).length} / ${rows.length}</b></div></div>
    <p>On the same calls, the futures comparison scored ${correct(2)} correct and always predicting a rise scored ${correct(0)}.
      Each bar shows the difference in accuracy against futures, in percentage points over all 39 mornings.
      Blank calls add no advantage to either side. Open a row for all three comparisons.</p>
    ${rows.map(({fund,test:t})=>{
      const difference=t.controls[2].gain;
      const width=Math.min(50,Math.abs(difference)*200);
      return `<details class="cf-control futures-row"><summary>
        <span>${fund}</span><span aria-hidden="true" class="weekly-track"><i class="${difference<0?"loss":"gain"}"
          style="left:${difference<0?50-width:50}%;width:${width}%"></i></span>
        <span>${pct(difference)}</span><span>${t.correct} / ${t.calls} correct</span></summary>
        <p>${t.abstentions} abstentions. ${t.pass?"Passed the historical screen.":"Did not pass the historical screen."}</p>
        <table class="delta" aria-label="${fund} direction comparisons"><thead><tr><th scope="col">Reference</th>
          <th scope="col">Right</th><th scope="col">Gain</th><th scope="col">Lower<br>bound</th></tr></thead>
          <tbody>${t.controls.map((c,i)=>`<tr><th scope="row">${names[i]}</th><td>${c.hits}</td><td>${pct(c.gain)}</td><td>${pct(c.lower)}</td></tr>`).join("")}</tbody>
        </table></details>`;
    }).join("")}
    <p>The center line means no advantage. A screen requires more than one percentage point of improvement and
      a lower bound above zero against each reference. Chance earns half credit per call. This replay cannot qualify a live vote.</p>
  </section>`;
}
