import { createHash } from "node:crypto";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { originalReportUrl, studyReportDates, STUDY_ETFS } from "./cftc-release-clocks.ts";
import { extendedResearchSession, extendedResearchSessions } from "./extended-research-calendar.ts";
import { accountWeeks, comparePrintedHistory, comparePrintedWeeks, futuresPanelURL,
  type FuturesWeek } from "./futures-accounts.ts";
import { digest } from "./history.ts";
import { originalInstant } from "./public-original-receipt.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { newYorkDate, newYorkTimestamp } from "./time.ts";

export const futuresDirectory=".consensus/private-tff-accounts";
const from="2021-12-07", through="2026-10-27";
const rawHash="2c1def4a731764e73fdfc2564d42956ac4e238d069a2cddc0cad08f1db250ca9";
const hash=(data:Buffer|string)=>createHash("sha256").update(data).digest("hex");
type Print={source:string;sha256:string;retrievedAt:string;lastModifiedAt:string|null;gzip:string};
type File={url:string;text:string;retrievedAt:string;sha256:string};
const sessionDays=extendedResearchSessions("2022-01-03","2026-11-02").map(day=>({
  ...extendedResearchSession(day)!,at:newYorkTimestamp(day.replaceAll("-","")+"T080000")!,
}));
const late=(report:FuturesWeek)=>Date.parse(newYorkDate(report.createdAt))-Date.parse(report.date)>8*86_400_000;

/** Use the first possible 8am, even when that session or vintage is ineligible.
 * Never roll a revision or a half-day forward to the next qualifying target. */
export function futuresCalendar(weeks:FuturesWeek[]){
  const excluded={warmup:0,batch:0,latePrior:0,unavailable:0,revised:0,earlyClose:0};
  const rows=[];
  for(const [i,week] of weeks.entries()){
    const prior=weeks[i-1];
    if(!prior||week.date<"2021-12-28"){excluded.warmup++; continue;}
    if(late(week)){excluded.batch++; continue;}
    if(late(prior)){excluded.latePrior++; continue;}
    const session=sessionDays.find(s=>s.at>week.createdAt);
    if(!session||prior.createdAt>=week.createdAt||Date.parse(session.session)-Date.parse(week.date)>11*86_400_000){
      excluded.unavailable++; continue;
    }
    if(week.updatedAt>=session.at||prior.updatedAt>=session.at){excluded.revised++; continue;}
    if(Date.parse(session.closeAt)-Date.parse(session.openAt)!==390*60_000){excluded.earlyClose++;continue;}
    if(rows.length && rows.at(-1)!.day>=session.session)throw Error("Overlapping or out-of-order futures targets");
    const values=STUDY_ETFS.map((fund,k)=>{
      const a=week.accounts[k],b=prior.accounts[k];
      if(a.fund!==fund||b.fund!==fund||a.createdAt>week.createdAt||b.createdAt>prior.createdAt||
         a.updatedAt>week.updatedAt||b.updatedAt>prior.updatedAt)throw Error("Misaligned position observations");
      return [1,2,4].map(index=>a.net[index]/a.interest-b.net[index]/b.interest);
    });
    rows.push({prior:prior.date,report:week.date,published:week.createdAt,vintage:week.updatedAt,
      day:session.session,at:session.at,values});
  }
  return {excluded,rows};
}

async function checkOriginals(root:string,weeks:FuturesWeek[]){
  const byDay=new Map(weeks.map(w=>[w.date,w]));
  let last:{day:string;positions:ReturnType<typeof comparePrintedHistory>}|undefined;
  const receipts=[];
  for (const day of studyReportDates()){
    const file=await readResearchReceipt<Print>(join(root,".consensus/private-cftc-release-clocks/week-"+day+".json"));
    const week=byDay.get(day);
    if(!week||!file||file.source!==originalReportUrl(day)||!originalInstant(file.retrievedAt)||
       file.retrievedAt>new Date().toISOString()||file.retrievedAt<week.updatedAt||
       (file.lastModifiedAt!==null&&(!originalInstant(file.lastModifiedAt)||file.lastModifiedAt>file.retrievedAt)))
      throw Error("Missing or invalid dated CFTC report for "+day);
    const bytes=gunzipSync(Buffer.from(file.gzip,"base64"),{maxOutputLength:2_000_000});
    if(hash(bytes)!==file.sha256)throw Error("Changed original dated report for "+day);
    const positions=comparePrintedHistory(bytes.toString("utf8"),week);
    if(last)for(const [i,row] of positions.entries())comparePrintedWeeks(row,last.positions[i],last.day);
    last={day,positions};
    receipts.push([day,file.sha256]);
  }
  return {count:receipts.length,sha256:digest(receipts)};
}

export async function prepareFutures(root:string) {
  const s=await readResearchReceipt<File>(join(root,futuresDirectory,"prelaunch.json"));
  if(!s || s.url!==futuresPanelURL(from,through)||s.sha256!==rawHash||hash(s.text)!==s.sha256||
      !originalInstant(s.retrievedAt)||s.retrievedAt>new Date().toISOString())throw Error("Changed CFTC table or receipt");
  const weeks=accountWeeks(JSON.parse(s.text),s.retrievedAt);
  if(weeks.length!==256||weeks[0].date!==from||weeks.at(-1)!.date!==through)throw Error("Incomplete futures history");
  const prints=await checkOriginals(root,weeks);
  const {rows,excluded}=futuresCalendar(weeks);
  const dates=rows.map(row=>row.day);
  return {manifest:{method:"prelaunch-tff-nonreportable-v1",funds:STUDY_ETFS,rawHash,prints,excluded,
    count:rows.length,first:dates[0],validation:dates[Math.floor(.6*rows.length)],test:dates[Math.floor(.8*rows.length)],
    last:dates.at(-1)!,dates:digest(dates),inputs:digest(rows)},rows};
}
export type PreparedFutures=Awaited<ReturnType<typeof prepareFutures>>;
