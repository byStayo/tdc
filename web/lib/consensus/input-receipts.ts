import {previousCitation} from "./previous-morning.ts";
import {weeklyGroup,weeklyTargetCitation} from "./weekly-targets.ts";
import { localDateLabel, timestampWithYear } from "../date-format.ts";
import { latestFlow } from "./etf-flow-window.ts";
import { asIssuedSignals } from "./as-issued.ts";
import {cashCheck,issuerCitation} from "./tlt-chart-currency.ts";
import { directionalPanel } from "./directional-panel.ts";
import type { DailyRuleBoard } from "./daily-rule-board.ts";
import type { InputDelivery } from "./input-delivery.ts";
import { INSTRUMENTS, type Family, type Snapshot } from "./types.ts";

type Source = {name:string; title:string; observed:string; released:string|null; retrieved:string};
const escape=(s:string)=>s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const date=(s:string)=>s.length===10 ? localDateLabel(s) : timestampWithYear(s);
const time=(s:string)=>`<time datetime="${escape(s)}">${escape(date(s))}</time>`;

// Use the issued calculation's exact source set. Other available signals
// in the same family need not have contributed to this particular reading.
export function inputReceipts(snapshot:Snapshot, rules?:DailyRuleBoard) {
  const {id:edition,cutoff,issuedAt}=snapshot;
  if (rules && (rules.edition!==edition || rules.asOf<issuedAt)) throw Error("Trial evidence belongs to another issue");
  const rows=INSTRUMENTS.filter(f=>f!=="MARKET").map(fund=>{
    const signals=new Map(asIssuedSignals(snapshot,fund,"daily").map(s=>[s.id,s]));
    const cells=directionalPanel(snapshot,fund).filter(cell=>cell.id!=="social").map(cell=>{
      const sources=cell.sources.map((ref):Source=>{
        // Flow comparisons may use a dated update. Composite readings
        // such as unhedged TLT returns also cite other input families.
        const held=signals.get(ref.id);
        const row=held?.etfFlowUpdate && cell.id==="capital" ? latestFlow(held) : held;
        const source=row?.source;
        if (row && source && source.observedAt===ref.observed && source.url===ref.url &&
            source.retrievedAt<=cutoff && row.instruments.includes(fund))
          return {name:source.name,title:ref.title,observed:ref.observed,released:source.releasedAt??null,retrieved:source.retrievedAt};
        const previous=snapshot.previousMorning;
        const capture=previous?.hours.find(h=>h.fund===fund);
        if(cell.rule==="previous-morning-hours"&&previous&&capture&&previous.confirmedAt<=cutoff){
          const citation=previousCitation(previous,fund);
          if(citation.id===ref.id&&citation.url===ref.url&&citation.observed===ref.observed)
            return {name:"SentiSense · earlier issue",title:ref.title,observed:ref.observed,
              released:previous.issuedAt,retrieved:capture.retrievedAt};
        }
        const weekly=snapshot.weeklyTargets?.find(w=>w.group===weeklyGroup(fund));
        if (cell.rule==="weekly-target-breadth" && weekly && ref.id===weeklyTargetCitation(weekly).id &&
            ref.observed===weekly.observedAt && ref.url===weeklyTargetCitation(weekly).url &&
            weekly.copies[1].confirmedAt<=cutoff)
          return {name:"SentiSense",title:ref.title,observed:ref.observed,released:null,retrieved:weekly.copies[1].retrievedAt};
        const chart=snapshot.tltChartCurrency;
        if (cell.rule==="tlt-chart-currency" && fund==="TLT" && chart && ref.id===cashCheck &&
            ref.url===issuerCitation(chart).url && ref.observed===chart.through && chart.issuerAt<=cutoff)
          return {name:"iShares",title:ref.title,observed:ref.observed,released:null,retrieved:chart.issuerAt};
        // Matched OPRA pairs are retained in the verified issue separately.
        const sample=snapshot.optionActivity;
        const pair=sample?.rows.find(p=>p.symbol===fund);
        if (cell.id==="options" && cell.rule==="matched-options-volume" && ref.id==="opra-"+fund &&
            sample?.session===ref.observed && sample?.source===ref.url && pair?.status==="observed" && pair.capturedAt<=cutoff)
          return {name:"Market History · OPRA",title:ref.title,observed:ref.observed,released:null,retrieved:pair.capturedAt};
        throw Error("Cannot match the issued source for "+fund+" / "+cell.id);
      });
      if ((cell.score===null)!==(!sources.length)) throw Error("Missing source for a measured input");
      const trials=rules?.groups.filter(g=>g.scope===fund && g.family===cell.id).flatMap(g=>
        g.checks.filter(c=>c.instrument===fund).map(c=>({method:g.method,detail:c.detail,provider:g.provider,observed:g.sourceDate})))??[];
      return {id:cell.id,kind:cell.kind,reason:cell.reason,sources,trials,
        fallback:cell.rule==="matched-target-distance" || cell.rule==="previous-morning-hours" || cell.rule==="weekly-target-breadth" || cell.rule==="chart-prior-regular" || cell.rule==="chart-prior-premarket" || cell.rule==="tlt-chart-currency" || cell.rule==="tlt-usd-translation",
        direction:cell.score===null ? null : cell.score<0?"Negative":cell.score>0?"Positive":"Neutral"};
    });
    return {fund,cells};
  });
  return {edition,cutoff,issuedAt,asOf:rules?.asOf,rows};
}

export type InputReceipts=ReturnType<typeof inputReceipts>;

export function renderReceipt(fund:string, family:Family, label:string, status:string,
  delivery:InputDelivery, book:InputReceipts) {
  if (book.edition!==delivery.edition || book.issuedAt!==delivery.issuedAt || book.cutoff!==delivery.cutoff ||
      (book.asOf && book.asOf!==delivery.asOf)) throw Error("Source evidence differs from the delivery check");
  const current=delivery.rows.find(r=>r.fund===fund)?.cells.find(c=>c.id===family);
  const receipt=book.rows.find(r=>r.fund===fund)?.cells.find(c=>c.id===family);
  if (!current || (family!=="social" && (!receipt ||
      current.delivery!==({issued:"vote",observed:"comparison",pending:"missing"} as const)[receipt.kind])))
    throw Error("Source evidence differs from the delivered stage");
  const social=family==="social";
  const name=social?"Stocktwits":receipt?.fallback && family!=="analysts"?"Chart fallback":
    [...new Set(receipt?.sources.map(s=>s.name.split(" · ")[0]))].join(" + ") || "Pending";
  const comment=social ? (current.delivery==="language"?
    "The author and timing checks passed. This snapshot keeps no text, participant counts or sentiment.":
    "The sample must cover ten distinct authors with interpretable financial posts before cutoff and remain unexpired.") :
    receipt!.reason;
  const direction=social ? "Private" : receipt!.direction??"Pending";
  const refs=social ? "" : receipt!.sources.map(s=>`<div class="source-entry">
    <strong>${escape(s.name)}</strong>${s.title===s.name?"":"<span>"+escape(s.title)+"</span>"}
    <small>Observed ${time(s.observed)}${s.released?" · Released "+time(s.released):""} · Retrieved ${time(s.retrieved)}</small>
  </div>`).join("");
  const trial=social?"":receipt!.trials.map(r=>`<div class="trial-step">
    <div>Daily study · ${escape(r.provider)} · ${r.observed?time(r.observed):"Date pending"}</div>
    <span>${escape(r.method)}</span><strong>${escape(r.detail)}</strong></div>`).join("");
  return `<li><details class="input-proof" id="proof-${escape(fund)}-${escape(family)}">
    <summary><b>${escape(label)}</b><span class="proof-source">${escape(name)}</span><span>${escape(status)}</span>
    <span class="proof-direction">${escape(direction)}</span></summary>
    <div class="proof-body"><p>${escape(comment)}</p>${refs}${trial}</div>
  </details></li>`;
}
