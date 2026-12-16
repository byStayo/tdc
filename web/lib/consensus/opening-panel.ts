/** Only for private comparisons of pre-open editions with completed sessions.
 * The regular chart expires at the open. Its TLT conversion describes the
 * previous two closes and must already be in the witnessed edition.
 * Keep the original panel for prior dates, public displays and live rules. */
import {directionalPanel} from "./directional-panel.ts";
import {effectiveStatus} from "./engines/v2.ts";
import {exchangeSession} from "./exchange-calendar.ts";
import {chartInputs} from "./tlt-chart-currency.ts";
import {newYorkDate} from "./time.ts";
import type {Instrument,Snapshot} from "./types.ts";

const starts="2026-12-16";
export const openingPanelVersion=(day:string)=>day>=starts?"daily-evidence-opening-v21":"daily-evidence-balance-v20";

export function openingPanel(snapshot:Snapshot,instrument:Instrument,openAt:string){
  const rows=directionalPanel(snapshot,instrument,openAt);
  const source=snapshot.tltChartCurrency;
  if(instrument!=="TLT"||!source||newYorkDate(snapshot.cutoff)<starts||
     rows.find(row=>row.id==="fx")?.kind!=="pending")return rows;
  const entry=exchangeSession(newYorkDate(snapshot.cutoff));
  if(!entry||entry.openAt!==openAt||snapshot.issuedAt>=openAt||
     Date.parse(entry.closeAt)-Date.parse(openAt)!==390*60_000)return rows;
  const [chart,...currencies]=chartInputs(snapshot);
  const prior=exchangeSession(source.through);
  const last=Date.parse(openAt)-1;
  if(!prior||chart.source.observedAt!==prior.closeAt||
     chart.staleAfterDays!==(last-Date.parse(prior.closeAt))/86_400_000||
     effectiveStatus(chart,openAt)!=="stale"||
     currencies.some(s=>effectiveStatus(s,openAt)!=="available"))return rows;
  // The engine stores freshness as fractional days. Across Friday to Monday
  // its last valid integer millisecond can be 09:29:59.998. Never round up.
  const until=Date.parse(prior.closeAt)+Math.floor(chart.staleAfterDays*86_400_000);
  if(until<last-1||until>last)return rows;
  const asOf=new Date(until).toISOString();
  if(effectiveStatus(chart,asOf)!=="available")return rows;
  // Re-run the complete validation at the final valid instant. Only use
  // the identical result that was actually available at the original cutoff.
  const original=directionalPanel(snapshot,instrument).find(row=>row.id==="fx");
  const checked=directionalPanel(snapshot,instrument,asOf).find(row=>row.id==="fx");
  if(!original||original.kind!=="observed"||original.rule!=="tlt-chart-currency"||
     original.sources.length!==9||JSON.stringify(original)!==JSON.stringify(checked))return rows;
  return rows.map(row=>row.id==="fx"?original:row);
}
