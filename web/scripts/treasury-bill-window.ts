import { weeklyChange } from "../lib/consensus/weekly-bill-change.ts";
import { extendedResearchSession, extendedResearchSessions } from "../lib/consensus/extended-research-calendar.ts";
import { isFullKibotSession } from "../lib/consensus/kibot.ts";
import { newYorkTimestamp } from "../lib/consensus/time.ts";
import { digest, method, policy, requireBill as check, sourceHash, terms, verifySource,
  type Fiscal, type Delivery } from "./treasury-bill-sources.ts";

type Bill = {
  date:string; term:string; cusip:string; offered:number; issued:number; retail:number;
  publication:string|null; sha:string;
};
const day = 86400000;
const valid = (s:string) => /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0,10) === s;
const mean = (v:number[]) => v.reduce((x,y) => x + y, 0) / v.length;

function field(xml:string, name:string, optional=false) {
  const open = xml.match(new RegExp("<" + name + "(?:[\\s/>])", "g")) ?? [];
  if (!open.length && optional) return "";
  const tags = [...xml.matchAll(new RegExp("<" + name + ">([^<>]+)</" + name + ">","g"))];
  check(open.length === 1 && tags.length === 1 && tags[0][1].trim() === tags[0][1], "XML field " + name);
  return tags[0][1];
}

function local(date:string, hm:string) {
  check(/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(hm), "release minute");
  const stamp = newYorkTimestamp(date.replaceAll("-", "") + "T" + hm.replace(":", "") + "00");
  check(stamp, "New York release");
  return stamp;
}

function par(value:string) {
  check(/^(?:0|[1-9]\d{0,13})$/.test(value), "award amount");
  return Number(value);
}

export function verifyWeeklySale(row: Fiscal, result: Delivery): Bill {
  verifySource(row, result);
  const date = row.auction_date, term = row.security_term;
  const distance = (Date.parse(row.maturity_date) - Date.parse(row.issue_date)) / day;
  check(row.security_type === "Bill" && terms.includes(term) && row.cash_management_bill_cmb === "No" &&
    row.record_date === row.issue_date && [date,row.issue_date,row.maturity_date].every(valid) &&
    row.issue_date > date && Math.abs(distance - parseInt(term,10) * 7) <= 1 &&
    row.treas_retail_tenders_accepted === "Yes" && row.noncomp_tenders_accepted === "Yes" &&
    row.soma_included === "No" && /^[0-9A-Z]{9}$/.test(row.cusip), "sales register " + date);
  const xml = result.body.replace(/^\uFEFF?<\?xml [^<>]*\?>\s*/, "").trim();
  const match = /^<td:AuctionData\b([^<>]+)>\s*<AuctionAnnouncement>([\s\S]*?)<\/AuctionAnnouncement>\s*<AuctionResults>([\s\S]*?)<\/AuctionResults>\s*<\/td:AuctionData>$/.exec(xml);
  check(match && /\bxmlns:td="http:\/\/www\.treasurydirect\.gov\/"/.test(match[1]) &&
    !/<\/?(?:AuctionAnnouncement|AuctionResults|td:AuctionData)\b|<\?/.test(match[2]+match[3]), "legacy document " + date);
  const [, , offer, award] = match;
  const amount = field(offer,"OfferingAmount");
  check(/^\d+(?:\.\d{1,9})?$/.test(amount), "offering unit");
  const [whole, fraction = ""] = amount.split(".");
  const offered = par(row.offering_amt);
  check(field(offer,"SecurityType") === "BILL" && field(offer,"SecurityTermWeekYear") === term.toUpperCase() &&
    field(offer,"CUSIP") === row.cusip && field(offer,"AuctionDate") === date &&
    field(offer,"IssueDate") === row.issue_date && field(offer,"MaturityDate") === row.maturity_date &&
    field(offer,"SOMAIncluded") === "N" && field(award,"ResultsPDFName") === row.xml_filenm_comp_results.replace(".xml",".pdf") &&
    offered > 0 && Number(whole + fraction.padEnd(9,"0")) === offered, "identity or supply " + date);
  const closeHM = field(offer, "CompetitiveClosingTime");
  const close = local(date,closeHM);
  const hour = Number(closeHM.slice(0,2));
  check(row.closing_time_comp === String(hour%12 || 12).padStart(2,"0") + closeHM.slice(2) + (hour<12?" AM":" PM"), "deadline");
  const old = field(offer,"TreasuryDirectTenderAccepted",true), current = field(offer,"TreasuryRetailTenderAccepted",true);
  check([old,current].sort().join() === ",Y" && field(offer,"NonCompetitiveTenderAccepted") === "Y" &&
    field(offer,"CompetitiveTenderAccepted") === "Y", "channel");
  const amounts = [
    ["PrimaryDealerAccepted","primary_dealer_accepted"], ["DirectBidderAccepted","direct_bidder_accepted"],
    ["IndirectBidderAccepted","indirect_bidder_accepted"], ["CompetitiveAccepted","comp_accepted"],
    ["NonCompetitiveAccepted","noncomp_accepted"], ["FIMAAccepted","fima_noncomp_accepted"], ["SOMAAccepted","soma_accepted"],
    ["TotalAccepted","total_accepted"], [old?"TreasuryDirectAccepted":"TreasuryRetailAccepted","treas_retail_accepted"]
  ] as const;
  for (const [tag,k] of amounts) check(field(award,tag) === row[k], "mismatch in " + tag + " on " + date);
  check(!field(award,old?"TreasuryRetailAccepted":"TreasuryDirectAccepted",true), "repeated channel");
  const [dealer,direct,indirect,competitive,other,foreign,soma,total,retail] = amounts.map(([, key]) => par(row[key]));
  const issued = total - soma;
  check(dealer + direct + indirect === competitive && competitive > 0 && retail > 0 && retail <= other &&
    issued === competitive + other + foreign && Math.abs(issued - offered) * 1000 <= offered, "unbalanced awards " + date);
  const hhmm = field(award,"ReleaseTime",true);
  let publication = null;
  if (hhmm && !/<(?:Amended|Revised|Reissued|Correction|Amendment)\w*\b/i.test(xml)) {
    const start = local(date, hhmm);
    check(start >= close && start <= date + "T22:00:00.000Z", "release ordering " + date);
    publication = new Date(Date.parse(start) + 60000).toISOString();
  }
  return { date, term, cusip:row.cusip, offered, issued, retail, publication, sha:result.sha };
}

const fullSession = (date:string) => {
  const clock = extendedResearchSession(date);
  return !!clock && isFullKibotSession(clock.openAt, clock.closeAt);
};
export const full = extendedResearchSessions("2022-01-03", "2026-11-02").filter(fullSession);
const dates = extendedResearchSessions("2022-01-03", "2026-10-01");

export function billPanel(data:{row:Fiscal; result:Delivery}[]) {
  const sales = data.map(({row,result}) => verifyWeeklySale(row,result));
  check(sales.length === 1318 && new Set(sales.map(r=>r.date+"/"+r.term)).size===sales.length &&
    sales.every((r,i)=>!i || sales[i-1].date <= r.date), "catalogue order");
  const groups = new Map<string,Bill[]>();
  for (const b of sales) groups.set(b.date,[...groups.get(b.date)??[], b]);
  const reasons = { calendar:0, lookback:0, timing:0 };
  const rows: { date:string; target:string; at:string; terms:string[]; evidence:string; supply:number; participation:number }[] = [];
  for (const [date, set] of groups) {
    if (date < dates[0]) continue;
    const index = dates.indexOf(date);
    const target = dates[index+1];
    if (index < 0 || !target || !fullSession(date) || !fullSession(target) || full.indexOf(target)<5) {
      reasons.calendar++;
      continue;
    }
    const at = local(target,"08:00");
    const arrays = set.map(r => sales.filter(b => b.term === r.term && b.date <= date).slice(-5));
    if (arrays.some(x=>x.length!==5)) { reasons.lookback++; continue; }
    if (arrays.some(x=>x.some(r=>!r.publication || r.publication >= at))) { reasons.timing++; continue; }
    const parts = arrays.map(weeklyChange);
    const ordered = arrays.flat().map(r=>r.sha);
    rows.push({ date, target, at, terms:set.map(r=>r.term), evidence:digest(ordered),
      supply:mean(parts.map(p=>p.supply)), participation:mean(parts.map(p=>p.participation)) });
  }
  check(rows.length >= 500 && rows.every((r,i)=> !i || rows[i-1].target < r.target), "target panel");
  return { method, policy, sourceHash, xml:digest(sales.map(s => s.sha)), reasons, rows };
}
