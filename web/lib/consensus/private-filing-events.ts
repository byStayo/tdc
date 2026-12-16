import {dateLabel,timestampWithYear} from "../date-format.ts";
import {disclosureBundle} from "./fund-current-report-source.ts";
import {type DisclosureFund} from "./fund-current-reports.ts";
import {readFilingEvents} from "./filing-event-source.ts";
import {filingSummary,filingUrl,itemNames,type FilingDetails} from "./filing-events.ts";

export type PrivateFilings={panel:FilingDetails;funds:DisclosureFund[];days:string[];late:boolean}|"review"|null;
export async function privateFilings(root:string,cutoff:string,at:string):Promise<PrivateFilings>{
  try{
    const bundle=await disclosureBundle(root,cutoff,false);
    if(!bundle?.signals.length)return null;
    const panel=await readFilingEvents(root,bundle,at);
    return {panel,funds:bundle.signals.map(s=>s.instruments[0] as DisclosureFund),
      days:bundle.checked.map(day=>day.day),late:panel.verifiedAt>cutoff};
  }catch{return "review";}
}

const html=(s:string)=>s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
export function renderFilingEvents(data:PrivateFilings){
  if(!data)return "";
  const title='<h2 id="filing-events">Company news by fund</h2>';
  if(data==="review")return title+"<p>Check the issuer list and the original SEC filing pages before using the topic counts.</p>";
  const {panel,funds,days,late}=data;
  const links=funds.map(fund=>{
    const {older,recent}=filingSummary(panel.reports,fund,days[4]);
    function section(period:typeof older,from:string,to:string){
      return `<h4>${dateLabel(from,true)} – ${dateLabel(to)} · ${period.issuers} ${period.issuers===1?"company":"companies"} · ${period.period.length} ${period.period.length===1?"report":"reports"}</h4>
      ${[...period.period].sort((a,b)=>b.acceptedAt.localeCompare(a.acceptedAt)).map(r=>`<div class="sec-event">
        <div><a href="${filingUrl(r.cik,r.accession)}" target="_blank" rel="noreferrer noopener">${html(r.name)}</a>
        <div>Filed ${dateLabel(r.filed,true)} · Event ${dateLabel(r.event,true)}</div></div>
        <div>${r.items.map(code=>`<div><b>${code}</b> ${itemNames[code]}</div>`).join("")}</div>
        </div>`).join("")}`;
    }
    return `<details data-issuer="${fund}"><summary>${fund} · ${recent.period.length} recent, ${older.period.length} earlier</summary>
      ${section(recent,days[5],days[9])}${section(older,days[0],days[4])}</details>`;
  }).join("");
  return `<section class="filing-events">${title}
    <p><strong>${panel.reports.length} reports from ${new Set(panel.reports.map(r=>r.cik)).size} companies</strong> through ${dateLabel(days[9])}.
    An issuer held by several funds counts once in this total. The SEC topics describe events and carry no forecast weight.</p>
    <p>Details checked ${timestampWithYear(panel.verifiedAt)}. ${late?"This check followed the edition cutoff. It cannot be added to that edition.":""}</p>
    ${links}</section>`;
}

export const filingEventStyles=`.filing-events{overflow-wrap:anywhere}.filing-events h4{margin:18px 0 8px}
.sec-event{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.4fr);gap:14px;border-top:1px solid #2b3a3f;padding:12px 0;font-size:14px;color:#becac9}
.sec-event b{font-weight:500;margin-right:6px}.sec-event a{display:flex;align-items:center;min-height:44px}
@media(max-width:640px){.sec-event{grid-template-columns:minmax(0,1fr);gap:6px}.filing-events summary{font-size:16px}}`;
