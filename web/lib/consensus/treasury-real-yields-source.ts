import { createHash } from "node:crypto";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { publicDate } from "../public-normalization.ts";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { publicText, safeURL, type Fetcher } from "./public-source.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { newYorkDate, newYorkTimestamp } from "./time.ts";
import {
  REAL_YIELDS_ID, isCurveDate, realYieldDates, realYieldSignal, validateRealYields,
  type CurveLevels,
} from "./treasury-real-yields.ts";
import type { Signal } from "./types.ts";

const h15 = "https://www.federalreserve.gov/releases/h15/";
const nominalPackage = "https://www.federalreserve.gov/datadownload/Output.aspx?rel=H15&series=bf17364827e38702b42a58cf8eaa3f78&lastobs=260&from=&to=&filetype=csv&label=include&layout=seriescolumn&type=package";
const endpoint = "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml";
const curves = [
  {key:"daily_treasury_yield_curve",title:"DailyTreasuryYieldCurveRateData",prefix:"BC"},
  {key:"daily_treasury_real_yield_curve",title:"DailyTreasuryRealYieldCurveRateData",prefix:"TC"},
] as const;
type Curve = typeof curves[number];
type Original = Awaited<ReturnType<typeof publicText>> & {url:string};
type Packet = {version:1; dates:string[]; documents:Original[]};
type Receipt = {sha256:string;packet:Packet};
const directory = (root:string) => join(root, ".consensus/private-treasury-real-yields/v1");
const fingerprint = (s:string) => createHash("sha256").update(s).digest("hex");
const months = (dates:string[]) => [...new Set(dates.map(d => d.slice(0,7)))];
const sources = (dates:string[]) => [
  ...months(dates).flatMap(m => curves.map(c =>
    endpoint + "?data=" + c.key + "&field_tdr_date_value_month=" + m.replace("-",""))),
  nominalPackage, h15,
];

function requireMatch(ok:unknown, field:string): asserts ok {
  if (!ok) throw Error("Unverified Treasury comparison · " + field);
}

function basisPoints(s:string) {
  const match = /^(-?)(0|[1-9]\d?)\.(\d{2})$/.exec(s);
  if (!match) throw Error("Invalid Treasury yield precision");
  const bp = Number(match[2]) * 100 + Number(match[3]);
  return match[1] && bp ? -bp : bp;
}

// Monthly files are small. Require the whole dated month through the selected
// session so a gap on either curve cannot silently move one endpoint.
function treasuryRows(doc: Original, curve:Curve, month:string, through:string) {
  const xml = doc.text;
  const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)];
  const header = xml.slice(0,entries[0]?.index);
  requireMatch(header.includes('xmlns:d="http://schemas.microsoft.com/ado/2007/08/dataservices"') &&
    header.includes('<title type="text">'+curve.title+'</title>') &&
    header.includes('<id>'+endpoint+'-item?data='+curve.key+'</id>') &&
    !/<!/.test(xml) && xml.trimEnd().endsWith("</feed>") &&
    entries.length === xml.match(/<entry\b/g)?.length &&
    entries.length === xml.match(/<m:properties\b/g)?.length, curve.key);
  const dates = Array.from({length:31},(_,i) => month+"-"+String(i+1).padStart(2,"0"))
    .filter(d => d <= through && publicDate(d) === d && isCurveDate(d));
  requireMatch(dates.length && dates.length === entries.length, "Treasury date coverage");
  const result = new Map<string,[number,number]>();
  for (const [i, [,entry]] of entries.entries()) {
    const props = /<m:properties>([\s\S]*?)<\/m:properties>/.exec(entry)?.[1];
    requireMatch(props && entry.match(/<d:NEW_DATE\b/g)?.length === 1 &&
      props.includes('<d:NEW_DATE m:type="Edm.DateTime">'+dates[i]+'T00:00:00</d:NEW_DATE>'),
      "Treasury observation date");
    const stamps = [...entry.matchAll(/<updated>([^<]+)<\/updated>/g)];
    const stamp = stamps[0]?.[1];
    requireMatch(stamps.length === 1 && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(stamp) &&
      rangeInstant(stamp.replace("Z",".000Z")) && newYorkDate(stamp) >= dates[i] &&
      Date.parse(stamp) <= Date.parse(doc.retrievedAt), "Treasury update time");
    const rate = (years:number) => {
      const field = "d:" + curve.prefix + "_" + years + "YEAR";
      const tag = new RegExp("<"+field+' m:type="Edm.Double">([^<]+)</'+field+">");
      const value = tag.exec(props)?.[1];
      requireMatch(value && entry.match(new RegExp("<"+field+"\\b","g"))?.length === 1,field);
      return basisPoints(value);
    };
    result.set(dates[i],[rate(20),rate(30)]);
  }
  return result;
}

// Board DDP's constant-maturity package is nominal only. Its quoted series
// descriptions contain commas, so read metadata by the short, exact codes.
function checkNominal(csv:string, dates:string[], rows:CurveLevels[]) {
  const lines = csv.trim().split(/\r?\n/);
  const metadata = (name:string) => {
    const found = lines.filter(l => l.startsWith('"'+name+'",'));
    requireMatch(found.length === 1, "H.15 " + name);
    return found[0].slice(1,-1).split('","');
  };
  const names=metadata("Time Period"), units=metadata("Unit:"), scale=metadata("Multiplier:");
  const ids=metadata("Unique Identifier: ");
  const indexes=[20,30].map(years => {
    const code="RIFLGFCY"+years+"_N.B";
    const i=names.indexOf(code);
    requireMatch(i>0 && i === names.lastIndexOf(code) && scale[i]==="1" &&
      units[i]==="Percent:_Per_Year" && ids[i]==="H15/H15/"+code,code);
    return i;
  });
  const data=lines.slice(lines.findIndex(l => l.startsWith('"Time Period",'))+1);
  let previous="";
  const seen=new Set<string>();
  for (const line of data) {
    const cells=line.split(","), date=cells[0];
    requireMatch(cells.length===names.length && publicDate(date)===date &&
      date>previous && date<=dates[5],"H.15 nominal dates");
    previous=date;
    const i=dates.indexOf(date);
    if (i<0) continue;
    requireMatch(basisPoints(cells[indexes[0]])===rows[i][0] &&
      basisPoints(cells[indexes[1]])===rows[i][2],"H.15 nominal values");
    seen.add(date);
  }
  requireMatch(dates.slice(0,5).every(date => seen.has(date)),"H.15 nominal coverage");
}

const monthNames = ["January","February","March","April","May","June",
  "July","August","September","October","November","December"];
function usDate(year:string,month:string,day:string) {
  const i=monthNames.findIndex(m => m===month || m.slice(0,3)===month);
  const iso=year+"-"+String(i+1).padStart(2,"0")+"-"+day.padStart(2,"0");
  requireMatch(i>=0 && publicDate(iso)===iso,"H.15 calendar date");
  return iso;
}

// H.15 normally covers the five earlier business days. Match row ancestry as
// well as labels because 20-year and 30-year each appear twice in this table.
function checkBoard(doc:Original, dates:string[], rows:CurveLevels[]) {
  const html=doc.text;
  const stamp=[...html.matchAll(/class="dates">Release date: (\w+) (\d{1,2}), (\d{4})<\/div>/g)];
  requireMatch(stamp.length===1 && html.includes('class="tableunit">Yields in percent per annum</span>'),
    "H.15 date or units");
  const release=usDate(stamp[0][3],stamp[0][1],stamp[0][2]);
  const at=newYorkTimestamp(release.replaceAll("-","")+"T161500");
  requireMatch(at && at<=doc.retrievedAt && release>=dates[5] &&
    new Date(release).getUTCDay()%6!==0,"H.15 publication window");
  const columns=[...html.matchAll(/<th id="col(\d+)" class="colhead">(\d{4})<br>([A-Z][a-z]{2})<br>(\d{1,2})<\/th>/g)];
  requireMatch(columns.length===5,"H.15 columns");
  const days=columns.map(m => usDate(m[2],m[3],m[4]));
  requireMatch(days.every((d,i) => +columns[i][1]===i+1 && d<release && new Date(d).getUTCDay()%6!==0 &&
    d>=dates[0] && d<=dates[5] && (!i || d>days[i-1])),"H.15 sequence");
  const valid=days.filter(isCurveDate);
  const end=dates.indexOf(valid.at(-1) ?? "");
  requireMatch(valid.length>=4 && end>=4 && valid.at(-1)===dates.filter(d=>d<release).at(-1) &&
    isDeepStrictEqual(valid,dates.slice(end+1-valid.length,end+1)),"H.15 overlap");
  const sections=[...html.matchAll(/<th\b([^>]*)>([\s\S]*?)<\/th>([\s\S]*?)<\/tr>/g)];
  const column = (title:string, parent?:string) => {
    const records=sections.filter(([,attrs,label]) =>
      label.split("<a")[0].trim()===title &&
      (!parent || attrs.includes(" "+parent+'"')));
    requireMatch(records.length===1,"H.15 "+title);
    const [,attrs,,body]=records[0];
    const id=/\bid="(\w+)"/.exec(attrs)?.[1];
    requireMatch(id,"H.15 header");
    return {id,body};
  };
  const root=column("Treasury constant maturities");
  const groups=[column("Nominal",root.id),column("Inflation indexed",root.id)];
  for (const [j,group] of groups.entries()) {
    for (const [k,years] of [20,30].entries()) {
      const row=column(years+"-year",group.id);
      const values=[...row.body.matchAll(/<td\b([^>]*)>([^<]*)<\/td>/g)];
      requireMatch(values.length===5,"H.15 yield count");
      for (const [i,[,attrs,value]] of values.entries()) {
        const data=value.replaceAll("&nbsp;","").trim();
        const pos=dates.indexOf(days[i]);
        requireMatch(attrs.includes(" "+root.id+" "+group.id+" "+row.id+" col"+(i+1)+'"') &&
          (pos<0 ? !isCurveDate(days[i]) && /^(?:ND|n\.a\.|)$/.test(data)
            : basisPoints(data)===rows[pos][2*k+j]), "H.15 real or nominal value");
      }
    }
  }
  return valid.length;
}

function replay(receipt:Receipt, cutoff:string) {
  const {packet,sha256}=receipt, dates=realYieldDates(cutoff);
  const urls=sources(dates), docs=packet.documents;
  requireMatch(packet.version===1 && sha256===fingerprint(JSON.stringify(packet)) &&
    isDeepStrictEqual(packet.dates,dates) && Array.isArray(docs) && docs.length===urls.length &&
    docs.every((d,i) => d.url===safeURL(urls[i]) && d.sha256===fingerprint(d.text) &&
      rangeInstant(d.retrievedAt) && d.retrievedAt<=cutoff &&
      realYieldDates(d.retrievedAt)[5]===dates[5]),"original documents or chronology");
  const rates=months(dates).flatMap((month,i) => {
    const nominal=treasuryRows(docs[2*i],curves[0],month,dates[5]);
    const real=treasuryRows(docs[2*i+1],curves[1],month,dates[5]);
    return dates.filter(d => d.startsWith(month)).map(d => {
      const n=nominal.get(d),r=real.get(d);
      requireMatch(n && r,"aligned Treasury yields");
      return [n[0],r[0],n[1],r[1]] as CurveLevels;
    });
  });
  checkNominal(docs.at(-2)!.text,dates,rates);
  const count=checkBoard(docs.at(-1)!,dates,rates);
  const latest=docs.map(d => d.retrievedAt).sort().at(-1)!;
  const signal=realYieldSignal(rates[0],rates[5],rates.map(r=>r[3]),count,latest,sha256,cutoff);
  return {signal,dates,rates,latest,count,sha256,realFile:docs.at(-3)!.url};
}

// The brief may use the six verified rows without copying any of the source files.
export async function readRealYieldComparison(root:string,cutoff:string) {
  const path=join(directory(root),realYieldDates(cutoff)[5]+".json");
  const receipt=await readResearchReceipt<Receipt>(path);
  return receipt ? replay(receipt,cutoff) : null;
}

export async function loadRealYields(root:string, cutoff:string):Promise<Signal|null> {
  return (await readRealYieldComparison(root,cutoff))?.signal ?? null;
}

export async function collectRealYields(root:string, fetcher:Fetcher=fetch):Promise<Signal> {
  const now=new Date().toISOString();
  const prior=await loadRealYields(root,now);
  if (prior) return prior;
  const dates=realYieldDates(now);
  const documents=await Promise.all(sources(dates).map(async url => ({url,...await publicText(url,fetcher)})));
  const packet:Packet={version:1,dates,documents};
  const receipt={packet,sha256:fingerprint(JSON.stringify(packet))};
  requireMatch(Buffer.byteLength(JSON.stringify(receipt,null,2)) < 4_000_000,"receipt size");
  const {signal}=replay(receipt,new Date().toISOString());
  const dir=directory(root);
  await durableDirectory(dir,0o700);
  await durableJSON(join(dir,dates[5]+".json"),receipt,true);
  requireMatch(isDeepStrictEqual(signal,await loadRealYields(root,new Date().toISOString())), "saved curves");
  return signal;
}

export async function verifyRealYieldOriginals(root:string, signals:Signal[], cutoff:string) {
  validateRealYields(signals,cutoff);
  const s=signals.find(s=>s.id===REAL_YIELDS_ID);
  if (s && !isDeepStrictEqual(s,await loadRealYields(root,cutoff)))
    throw Error("Long Treasury yields differ from original observations");
}
