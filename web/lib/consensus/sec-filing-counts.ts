/** Original EDGAR dissemination indexes. No issuer names or filing text leave this parser. */
import { publicDate } from "../public-normalization.ts";

export type ReportCounts = { source:string; standalone:number; periodic:number };
export type FilingContrast = {
  source:string; standalone:number; periodic:number; standaloneMedian:number; periodicMedian:number;
  standaloneChange:number; periodicChange:number;
};

function weekday(day:string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || publicDate(day)!==day) throw Error("Invalid SEC index date");
  const d=new Date(day).getUTCDay();
  if (d<1 || d>5) throw Error("Expected a weekday SEC index");
  return d;
}
export function filingUrl(day:string) {
  weekday(day);
  return "https://www.sec.gov/Archives/edgar/daily-index/"+day.slice(0,4)+
    "/QTR"+Math.ceil(Number(day.slice(5,7))/3)+"/master."+day.replaceAll("-","")+".idx";
}
const row=/^(\d{1,10})\|.+\|([^|]+)\|(\d{8})\|edgar\/data\/\d+\/(\d{10}-\d{2}-\d{6})\.txt$/;
export function countReports(source:string, data:Buffer) {
  weekday(source);
  if (!data.length || data.length>4_000_000 || data.includes(0)) throw Error("Invalid SEC index size or content");
  const text=data.toString("latin1");
  const header=/^Last Data Received:[ \t]*([A-Z][a-z]{2} +\d{1,2}, \d{4})[ \t]*\r?$/m.exec(text.slice(0,1000));
  const sections=text.split(/(?:^|\n)CIK\|Company Name\|Form Type\|Date Filed\|File Name\r?\n-{10,}\r?\n/);
  if (sections.length!==2 || sections[0].length>1000 ||
      !header || Date.parse(header[1]+" 12:00:00 GMT")!==Date.parse(source)+43_200_000)
    throw Error("Unexpected SEC daily header");
  const iso=source.replaceAll("-","");
  const reports=new Set<string>(), scheduled=new Set<string>(), filings=new Set<string>();
  let otherDates=0;
  for (const line of sections[1].split(/\r?\n/)) {
    if (!line.trim()) continue;
    const fields=row.exec(line);
    if (!fields) throw Error("Invalid SEC filing row");
    const [,cik,form,day,accession]=fields;
    if (day!==iso) { otherDates++; continue; }
    filings.add(accession);
    if (form==="8-K") reports.add(cik);
    if (form==="10-K" || form==="10-Q") scheduled.add(cik);
  }
  if (!filings.size) throw Error("Empty SEC daily index");
  for (const issuer of scheduled) reports.delete(issuer);
  return {source,standalone:reports.size,periodic:scheduled.size,otherDates,filings:filings.size};
}

function median8(values:number[]) {
  if (values.length!==8) throw Error("Need eight prior matching weekdays");
  const sorted=[...values].sort((a,b)=>a-b);
  return (sorted[3]+sorted[4])/2;
}
export function filingContrasts(counts:ReportCounts[]) {
  const byWeekday=new Map<number,ReportCounts[]>(), series:FilingContrast[]=[];
  let previous="";
  for (const {source,standalone,periodic} of counts) {
    const key=weekday(source);
    if (source<=previous || ![standalone,periodic].every(n=>Number.isSafeInteger(n) && n>=0 && n<1_000_000))
      throw Error("Invalid or out-of-order filing counts");
    const prior=byWeekday.get(key)??[];
    if (prior.length===8) {
      const standaloneMedian=median8(prior.map(r=>r.standalone));
      const periodicMedian=median8(prior.map(r=>r.periodic));
      series.push({source,standalone,periodic,standaloneMedian,periodicMedian,
        standaloneChange:Math.log((standalone+1)/(standaloneMedian+1)),
        periodicChange:Math.log((periodic+1)/(periodicMedian+1))});
      prior.shift();
    }
    prior.push({source,standalone,periodic});
    byWeekday.set(key,prior);
    previous=source;
  }
  return series;
}
