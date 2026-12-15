import { renderReceipt, type InputReceipts } from "./input-receipts.ts";
import { FAMILIES } from "./registry.ts";
import { INSTRUMENTS, type Family, type Snapshot } from "./types.ts";
import { scopeOf, type FamilyMonitor } from "./family-monitor.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { newYorkDate } from "./time.ts";
import { MINIMUM_PARTICIPANTS } from "./bluesky.ts";
import { fresh, instant, type fixedSampleStatus } from "./stocktwits-reader.ts";
import { comparisonSize } from "./stocktwits-discussion.ts";

type Monitor = Pick<FamilyMonitor,"cutoff"|"issuedAt"|"edition"> & {
  rows:{family:Family; cells:Pick<FamilyMonitor["rows"][number]["cells"][number],"instrument"|"stage">[]}[];
};
export function publishedInputs(snapshot:Snapshot):Monitor {
  const scopes=INSTRUMENTS.map(instrument=>scopeOf(snapshot,instrument));
  return {
    edition:snapshot.id,issuedAt:snapshot.issuedAt,cutoff:snapshot.cutoff,
    rows:FAMILIES.map(({id},i)=>({family:id,cells:scopes.map(scope=>{
      const cell=scope.cells[i];
      if (!cell || cell.family!==id) throw Error("Missing published family");
      return cell;
    })})),
  };
}

type Fixed = ReturnType<typeof fixedSampleStatus>;
type Status = "vote"|"comparison"|"language"|"missing";
const funds=INSTRUMENTS.filter(t=>t!=="MARKET");
const count=(text:string)=>{
  const n=Number(text);
  return Number.isSafeInteger(n) && String(n)===text && n>=MINIMUM_PARTICIPANTS && n<=comparisonSize ? n : 0;
};

/** Test the delivery of 15 separate data inputs on each ETF. One public issue
 * supplies 14 families. The expiring, private comparison can only certify that
 * language was measured in time. Never return its direction or participant counts. */
export function checkInputDelivery(monitor:Monitor,fixed:Fixed,asOf:string) {
  if (!instant(asOf) || !instant(monitor.issuedAt) || !instant(monitor.cutoff) || monitor.issuedAt>asOf ||
      monitor.issuedAt<monitor.cutoff || monitor.edition!==monitor.issuedAt.replace(/[:.]/g,"-") ||
      FAMILIES.length!==15 || monitor.rows.length!==FAMILIES.length)
    throw Error("Check requires a dated edition and all 15 families");
  const seen=new Set<Family>();
  for(const r of monitor.rows) {
    if(seen.has(r.family) || !FAMILIES.some(f=>f.id===r.family) || r.cells.length!==INSTRUMENTS.length ||
      INSTRUMENTS.some(t=>r.cells.filter(c=>c.instrument===t).length!==1) ||
      r.cells.some(c=>r.family==="social" ? c.stage!=="current-only" :
        !["vote","comparison","input","absent"].includes(c.stage)))
      throw Error("Repeated, missing or invalid family input");
    seen.add(r.family);
  }
  // The latest currently available sample can never be backdated. This
  // comparison does not preserve earlier private samples when they expire.
  const session=exchangeSession(newYorkDate(monitor.issuedAt));
  const morning=!!session && monitor.issuedAt<session.openAt;
  const today=!!session && session.session===newYorkDate(asOf);
  const active=fixed && fresh(fixed,asOf) && fixed.rows.length===funds.length &&
    funds.every((t,i)=>fixed.rows[i].fund===t) ? fixed : null;
  const checked=active?.verifiedAt;
  const timing:"none"|"later-window"|"unverified"|"later"|"ready"=!active ? "none" : active.cutoff>monitor.cutoff ? "later-window" :
    !checked || !instant(checked) || checked<active.cutoff || checked>asOf ? "unverified" :
    checked>monitor.cutoff ? "later" : "ready";
  const rows=funds.map((fund,i)=>{
    const sample=active?.rows[i];
    const classified=sample ? count(sample.financial) : 0;
    const language=!!sample && !!classified && classified<=count(sample.sample);
    const cells=FAMILIES.map(({id,label})=>{
      const status=monitor.rows.find(r=>r.family===id)!.cells.find(c=>c.instrument===fund)!.stage;
      const delivery:Status=id==="social" ? language && timing==="ready" ? "language" : "missing" :
        status==="vote" || status==="comparison" ? status : "missing";
      return {id,label,delivery};
    });
    const votes=cells.filter(c=>c.delivery==="vote").length;
    const published=votes+cells.filter(c=>c.delivery==="comparison").length;
    return {fund,votes,published,language,cells,
      received:published + Number(cells.some(c=>c.delivery==="language"))};
  });
  const total=FAMILIES.length*funds.length;
  const available=rows.reduce((s,r)=>s+r.received,0);
  const publicCells=rows.reduce((s,r)=>s+r.published,0);
  const privateFunds=rows.filter(r=>r.language).length;
  const votes=rows.reduce((s,r)=>s+r.votes,0);
  const completeFamilies=FAMILIES.filter(({id})=>rows.every(r=>r.cells.find(c=>c.id===id)!.delivery!=="missing")).length;
  return {edition:monitor.edition,cutoff:monitor.cutoff,issuedAt:monitor.issuedAt,asOf,morning,rows,
    available,total,publicCells,privateFunds,votes,completeFamilies,timing,
    privateCutoff:active?.cutoff??null,verifiedAt:active && checked && instant(checked) && checked>=active.cutoff && checked<=asOf ? checked : null,
    expiresAt:active?.expiresAt??null,today,allBeforeOpen:morning && today && available===total};
}

export type InputDelivery=ReturnType<typeof checkInputDelivery>;
const when=(v:string)=>new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",month:"short",day:"numeric",
  hour:"numeric",minute:"2-digit",second:"2-digit"}).format(new Date(v))+" ET";

function socialStatus(r:InputDelivery) {
  if(r.timing==="none")return "No current private comparison. An expired or incomplete sample supplies no input.";
  const label=r.timing==="later-window" ? "The sample window ended after this edition’s cutoff." :
    r.timing==="unverified" ? "The sample has no verified completion time." :
    r.timing==="later" ? "The check finished after this edition’s cutoff." : "The check finished by this edition’s cutoff.";
  return `Stocktwits · ${r.privateFunds}/5 funds with ten or more distinct authors whose wording could be classified. ${label} ` +
    `Sample through ${when(r.privateCutoff!)}. ${r.verifiedAt ? "Checked "+when(r.verifiedAt)+". " : ""}Expires ${when(r.expiresAt!)}.`;
}

export function deliveryTable(r:InputDelivery) {
  const lines=[
    "PRIVATE   ·   ETF input delivery   ·   "+when(r.asOf),
    "Public issue "+when(r.issuedAt)+"   ·   Cutoff "+when(r.cutoff),
    `${r.available}/${r.total} inputs by cutoff   ·   ${r.completeFamilies}/15 across all five   ·   ${r.votes}/${r.total} votes`,
    "Only votes enter the score. Stocktwits stays private and expires.","",
    "Family".padEnd(27)+r.rows.map(row=>row.fund.padStart(7)).join(""),
    ...FAMILIES.map(({label},i)=>label.padEnd(27)+r.rows.map(row=>
      ({vote:"vote",comparison:"data",language:"text",missing:"—"}[row.cells[i].delivery]).padStart(7)).join("")),
    "Inputs by cutoff".padEnd(27)+r.rows.map(row=>String(row.received).padStart(7)).join(""),
    "Votes".padEnd(27)+r.rows.map(row=>String(row.votes).padStart(7)).join(""),
    "",socialStatus(r),"Data = published comparison. Text = private language check.",
  ];
  if(!r.morning)lines.push("This issue was released outside the pre-open window. The morning check stays pending.");
  if(r.morning && !r.today)lines.push("This pre-open issue belongs to an earlier New York day.");
  return lines.join("\n");
}

const markers={vote:"V",comparison:"·",language:"T",missing:"–"};
const names={vote:"Published vote",comparison:"Research comparison",language:"Private language check",missing:"Pending"};

export function renderInputDelivery(r:InputDelivery,book?:InputReceipts) {
  // Only the public readings have detailed sources. The offline board
  // may outlive the current private sample and carries no social readings.
  const tick=(s:string)=>s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
  return `<section id="input-delivery" aria-labelledby="input-delivery-title">
    <h2 id="input-delivery-title">ETF inputs by publication cutoff</h2>
    <p>Checked ${when(r.asOf)} against the ${when(r.cutoff)} cutoff. ${r.morning ? "This issue preceded the opening bell." : "This issue fell outside the pre-open window."}</p>
    <div class="input-totals"><div><small>Data delivered</small><b>${r.available} / ${r.total}</b></div>
      <div><small>Across all five ETFs</small><b>${r.completeFamilies} / 15 <em>families</em></b></div>
      <div><small>Votes in the score</small><b>${r.votes} / ${r.total}</b></div></div>
    <div class="input-key">${(Object.keys(names) as Status[]).map(k=>
      `<span><i aria-hidden="true" class="id-${k}">${markers[k]}</i>${names[k]}</span>`).join("")}</div>
    ${book?"<p>Open a fund, then a family to see the calculation, source dates and next study step. Positive and negative describe the reading. Only published votes affect the score.</p>":""}
    ${r.rows.map(row=>`<details class="input-fund">
      <summary><b>${row.fund}</b><span aria-hidden="true">${row.cells.map(c=>
        `<i title="${tick(c.label)} · ${names[c.delivery]}" class="id-${c.delivery}">${markers[c.delivery]}</i>`).join("")}</span>
        <span>${row.received}/15</span></summary>
      <ul${book?' class="proof-list"':""}>${row.cells.map(c=>book?
        renderReceipt(row.fund,c.id,c.label,names[c.delivery],r,book):
        `<li><b>${tick(c.label)}</b> ${names[c.delivery]}</li>`).join("")}</ul>
      </details>`).join("")}
    <p>${socialStatus(r)} This is a record of delivery at review time. Private text never enters the public score. Each ETF contributes one check per family.
    Open a fund for details, or see <a href="#family-grid">all source counts</a>.</p>
  </section>`;
}

export const deliveryStyles=`
#input-delivery{font-variant-numeric:tabular-nums;overflow-wrap:anywhere;margin-top:32px}
#input-delivery p{max-width:78ch}
.input-totals{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));margin:20px 0;gap:12px}
.input-totals b{display:block;font-size:clamp(19px,3vw,26px);font-weight:600}
.input-totals b em{font-size:14px;font-weight:400;color:#becac9;font-style:normal}
.input-key{display:flex;flex-wrap:wrap;gap:10px 18px;font-size:13px;margin-bottom:8px}
.input-key span{display:flex;align-items:center;gap:6px}
#input-delivery i{display:grid;place-items:center;border-radius:3px;font-size:12px;line-height:1;height:21px;font-weight:680;font-style:normal}
.input-key i{width:21px}
#input-delivery .id-vote{color:#10281f;background:#99d9b5}
#input-delivery .id-comparison{color:#aecff3;background:#203d59;font-size:20px}
#input-delivery .id-language{color:#322910;background:#e7cb83}
#input-delivery .id-missing{color:#e0c6b1;box-shadow:inset 0 0 0 1px #715749}
.input-fund>summary{display:grid;gap:12px;grid-template-columns:56px minmax(0,1fr) 56px;align-items:center;padding:13px 0;cursor:pointer}
.input-fund>summary::-webkit-details-marker{display:none}
.input-fund>summary b:before{content:"+";display:inline-block;width:14px;color:#9bc0db}
.input-fund[open]>summary b:before{content:"−"}
.input-fund>summary:focus-visible{outline:2px solid #aecff3;outline-offset:2px}
.input-fund>summary span:first-of-type{display:grid;grid-template-columns:repeat(15,minmax(0,1fr));gap:4px}
.input-fund>summary span:last-child{text-align:right}
.input-fund ul{padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(190px,100%),1fr));gap:8px 16px;list-style:none;margin:4px 0 16px}
.input-fund li{color:#becac9;font-size:13px}.input-fund li b{display:block;color:#ecf2f3;font-weight:500}
.input-fund .proof-list{display:block;padding:0 0 0 14px}
.input-proof{border-top:1px solid #293a40}
.input-proof>summary{display:grid;grid-template-columns:minmax(120px,1.1fr) minmax(100px,1.2fr) minmax(125px,1fr) 9ch;align-items:center;gap:10px;padding:13px 0;cursor:pointer;font-weight:400;color:#bdcccf;letter-spacing:0;font-size:13px;line-height:1.5}
.input-proof>summary:focus-visible{outline:2px solid #aecff3;outline-offset:2px}
.input-proof>summary::-webkit-details-marker{display:none}
.input-proof>summary b{padding-left:16px;position:relative}
.input-proof>summary b:before{content:"+";position:absolute;left:0;color:#9bc0db}
.input-proof[open]>summary b:before{content:"−"}
.proof-direction{text-align:right;color:#f0e3c8;font-weight:500}
.proof-body{padding:0 6px 18px 16px;max-width:85ch;line-height:1.6}
#input-delivery .proof-body p{margin:0 0 9px;font-size:14px;color:#e4eeee}
.source-entry{margin:12px 0 0;padding-left:12px;border-left:2px solid #425862}
.source-entry :is(span,small){display:block;color:#c2d1d6}
.source-entry small{font-size:12px;color:#a8babf}
.trial-step{margin:12px 0 0;padding-top:9px;color:#f0e3c8}
.trial-step div{color:#c9dae2;font-weight:600}
.trial-step span{display:block;color:#b9c9ce;font-weight:400;margin:4px 0 8px}
.trial-step strong{font-weight:500;color:#f0e3c8}
@media(max-width:760px){
  .input-fund .proof-list{padding-left:0}
  .input-proof>summary{grid-template-columns:1fr auto;gap:3px 8px;align-items:start}
  .proof-direction{grid-area:1/2}
  .proof-source{grid-area:2/1;padding-left:16px}
  .input-proof>summary span:nth-child(3){grid-area:2/2;text-align:right}
  .input-proof>summary span:not(.proof-direction){font-size:12px;color:#9fb3bd}
}
@media(max-width:580px){
  .input-totals{grid-template-columns:1fr;gap:6px}
  .input-totals div{display:flex;align-items:baseline;justify-content:space-between}
  .input-totals em{display:none}
  .input-fund>summary{font-size:13px;gap:6px;grid-template-columns:44px minmax(0,1fr) 42px}
  .input-fund>summary span:first-of-type{gap:2px}
  #input-delivery .input-fund i{font-size:10px;height:19px}
  #input-delivery .input-fund .id-comparison{font-size:16px}
}
@media(max-width:380px){
  .input-fund>summary{grid-template-columns:1fr auto;gap:5px}
  .input-fund>summary span:first-of-type{grid-column:1/-1;grid-row:2}
}
`;
