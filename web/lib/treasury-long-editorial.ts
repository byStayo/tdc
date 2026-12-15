import {isDeepStrictEqual} from "node:util";
import type {EditorialEvidence,EditorialSource} from "../scripts/collect-editorial-evidence.ts";
import {realYieldDates,REAL_YIELDS_URL} from "./consensus/treasury-real-yields.ts";
import {readRealYieldComparison} from "./consensus/treasury-real-yields-source.ts";
import {TREASURY_CURVE_ID,validateTreasuryCurveSource,type TreasuryCurveData} from "./treasury-curve-editorial.ts";

export const LONG_RATES_ID="TREASURY_LONG_YIELDS";
const title="U.S. Treasury · Inflation-indexed yields at 20 and 30 years";
const file=(month:string)=>"https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml?data=daily_treasury_real_yield_curve&field_tdr_date_value_month="+month;
const table=(year:string)=>{
  const url=new URL(REAL_YIELDS_URL);
  url.searchParams.set("field_tdr_date_value",year);
  url.searchParams.sort();
  return url.href;
};

export function isLongRateURL(value:string){
  const params=new URL(value).searchParams;
  const y=params.get("field_tdr_date_value"),m=params.get("field_tdr_date_value_month");
  return !!((y && /^\d{4}$/.test(y) && value===table(y)) ||
    (m && /^\d{4}(0[1-9]|1[012])$/.test(m) && value===file(m)));
}

type Review=NonNullable<Awaited<ReturnType<typeof readRealYieldComparison>>>;
type Row={date:string;nominal20:number;real20:number;nominal30:number;real30:number};
type Data={unit:"basis points";datesMatchedToH15:number;rows:Row[];sha256:string};
const error=()=>new Error("Long Treasury observations do not match the verified dates, yields or source");

function sourceOf(result:Review):EditorialSource {
  const {rates,dates,latest,count,sha256,realFile}=result;
  const rows=rates.map(([nominal20,real20,nominal30,real30],i)=>({date:dates[i],nominal20,real20,nominal30,real30}));
  return {id:LONG_RATES_ID,kind:"treasury_real_curve",status:"ok",title,
    url:table(dates[5].slice(0,4)),retrievalUrl:realFile,retrievedAt:latest,observationDates:[...dates].reverse(),
    data:{unit:"basis points",datesMatchedToH15:count,rows,sha256} satisfies Data};
}

// Validate the portable evidence independently of access to the publisher.
// Never compare a carried nominal day with a more recent real yield.
export function validateLongRates(sources:EditorialSource[]) {
  const selected=sources.filter(s=>s.kind==="treasury_real_curve" || s.id===LONG_RATES_ID ||
    isLongRateURL(s.url) || isLongRateURL(s.retrievalUrl));
  if(!selected.length)return null;
  const source=selected[0],nominals=sources.filter(s=>s.id===TREASURY_CURVE_ID);
  if(selected.length!==1 || nominals.length!==1 || nominals[0].status!=="ok")throw error();
  validateTreasuryCurveSource(nominals[0]);
  const nominal=nominals[0].data as TreasuryCurveData;
  const dates=realYieldDates(source.retrievedAt);
  const data=source.data as Data;
  if(source.id!==LONG_RATES_ID || source.kind!=="treasury_real_curve" || source.status!=="ok" ||
     source.title!==title || source.error!==undefined || source.url!==table(dates[5].slice(0,4)) ||
     source.retrievalUrl!==file(dates[5].slice(0,7).replace("-","")) ||
     !isDeepStrictEqual(source.observationDates,[...dates].reverse()) ||
     data?.unit!=="basis points" || ![4,5].includes(data.datesMatchedToH15) ||
     typeof data.sha256!=="string" || !/^[a-f0-9]{64}$/.test(data.sha256) ||
     Object.keys(data).length!==4 || !Array.isArray(data.rows) || data.rows.length!==6 ||
     !data.rows.every((r,i)=>r?.date===dates[i] && Object.keys(r).length===5 &&
       [r.nominal20,r.nominal30,r.real20,r.real30].every(bp=>Number.isSafeInteger(bp) && Math.abs(bp)<=10000)) ||
     ![nominal.previous,nominal.latest].every((r,i)=>r.date===dates[i+4] &&
       r.thirtyYearPercent===data.rows[i+4].nominal30/100))throw error();
  return source;
}

export async function includeLongRates(root:string,packet:EditorialEvidence,assembledAt:string) {
  const review=await readRealYieldComparison(root,assembledAt);
  if(!review || !packet.sources.some(s=>s.id===TREASURY_CURVE_ID && s.status==="ok"))return packet;
  if(assembledAt<packet.collectedAt || packet.sources.length>=30 || packet.limitations.length>=20)throw error();
  const sources=[...packet.sources,sourceOf(review)];
  validateLongRates(sources);
  return {...packet,sources,collectedAt:assembledAt,limitations:[...packet.limitations,
    "Treasury nominal and inflation-indexed par yields are in basis points in the six-date comparison. The Federal Reserve’s H.15 check can lag the latest Treasury observation. The yield difference includes risk and liquidity premiums."]};
}

export async function verifyLongRates(root:string,packet:EditorialEvidence) {
  const source=validateLongRates(packet.sources);
  if(!source)return;
  const review=await readRealYieldComparison(root,source.retrievedAt);
  if(!review || !isDeepStrictEqual(source,sourceOf(review)))throw error();
}
