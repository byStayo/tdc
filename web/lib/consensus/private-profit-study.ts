/** Owner-only verification. The two seals were recorded after an offline replay
 * of the forecast, its benchmark and the first release in qualify_spf_profits.py.
 * Rebind the inputs without a second workbook/XML/PDF job during publication. */
import {createHash} from "node:crypto";
import {lstat,readFile} from "node:fs/promises";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";

const witness="fc6aacf1c01ae8de78ffcf84d84e9dd5505b1c2b4c301b712748134fdcb9ccb1";
const report="fac06bc6a8473773bf3fcab2d84508319382542bf86b05ca0a45df651da042bd";
const hash=(data:Buffer)=>createHash("sha256").update(data).digest("hex");
const invalid=()=>{throw Error("Unverified corporate profits comparison");};
const clock=(raw:string)=>{
  const n=Date.parse(raw);
  return Number.isFinite(n) && /(?:Z|\+00:00)$/.test(raw) ? n : invalid();
};

type Document = {receivedAt:string; bytes:number; sha256:string; url:string; servedUrl:string};
type Forecast = {quarter:string; survey:{usdBillions:string;forecasters:number;released:string};
  priorQuarterControlUsdBillions:string; controlVintage:string};
type Outcome = {target:string;status:string;actualAvailableOnHostAt:string;publicAt:string;
  actualUsdBillions:string;surveyMissUsdBillions:string;priorQuarterMissUsdBillions:string;
  reductionInAbsoluteErrorUsdBillions:string};
type Witness = {policySHA256:string;witnessedAt:string;sourceReceipts:Record<string,Document>;baselines:{prospective:Forecast}};
type Result = {witnessSHA256:string;sources:Record<string,Document>;prospective:Outcome};
type Figures = {respondents:number;surveyMiss:number;controlMiss:number;change:number};
export type ProfitCheck = (Figures & {forecast:string;vintage:string;witnessed:string;released:string;verified:string}) | "review" | null;

async function protectedEntry(file:string,dir=false){
  const st=await lstat(file);
  if (st.uid!==process.getuid?.() || st.mode & 0o077 || (dir ? !st.isDirectory() :
      !st.isFile() || st.nlink!==1 || !st.size || st.size>8_000_000)) invalid();
}

async function bound<T>(file:string,sha:string):Promise<T>{
  await protectedEntry(file);
  const data=await readFile(file);
  if (hash(data)!==sha) invalid();
  return JSON.parse(data.toString("utf8"));
}

async function originals(root:string,records:Record<string,Document>,earliest:number,latest:number){
  const dir=join(root,"originals");
  await protectedEntry(dir,true);
  let last=-Infinity;
  for(const [name,record] of Object.entries(records)){
    const received=clock(record.receivedAt);
    if(!/^[a-z0-9-]+$/.test(name) || received<earliest || received>latest || record.servedUrl!==record.url) invalid();
    const body=join(dir,name+".body"), meta=join(dir,name+".json");
    await protectedEntry(body);
    await protectedEntry(meta);
    const raw=await readFile(body);
    if (raw.length!==record.bytes || hash(raw)!==record.sha256 ||
      !isDeepStrictEqual(record,JSON.parse(await readFile(meta,"utf8")))) invalid();
    last=Math.max(last,received);
  }
  return last;
}

// Work in tenths of a million dollars. No rounding until display.
function units(value:string) {
  if (!/^-?\d+(?:\.\d{1,4})?$/.test(value)) return invalid();
  const [d,f=""]=value.replace(/^-/,"").split(".");
  const n=Number(d+f.padEnd(4,"0"))*(value.startsWith("-")?-1:1);
  return Number.isSafeInteger(n) && Math.abs(n)<1e11 ? n : invalid();
}

export function checkProfitErrors(forecast:Forecast,release:Outcome):Figures {
  const respondents=forecast.survey.forecasters;
  if (forecast.quarter!=="2026Q3" || release.target!==forecast.quarter || release.status!=="first_release_reconciled" ||
      !Number.isSafeInteger(respondents) || respondents<2) invalid();
  const actual=units(release.actualUsdBillions);
  const s=actual-units(forecast.survey.usdBillions), c=actual-units(forecast.priorQuarterControlUsdBillions);
  const change=Math.abs(c)-Math.abs(s);
  if (units(release.surveyMissUsdBillions)!==s || units(release.priorQuarterMissUsdBillions)!==c ||
      units(release.reductionInAbsoluteErrorUsdBillions)!==change) invalid();
  return {respondents,surveyMiss:s/10000,controlMiss:c/10000,change:change/10000};
}

export async function profitCheck(root:string,asOf:string):Promise<ProfitCheck>{
  const dir=join(root,".consensus/private-spf-profit-witness");
  try {await protectedEntry(dir,true);}
  catch(error){return (error as NodeJS.ErrnoException).code==="ENOENT"?null:"review";}
  try {
    const asAt=clock(asOf);
    const w=await bound<Witness>(join(dir,"prerelease.json"),witness);
    if(asAt<clock(w.witnessedAt)) return null;
    if(hash(await readFile(join(root,"scripts/spf-profit-witness-policy.json")))!==w.policySHA256) invalid();
    const sealed=clock(w.witnessedAt), f=w.baselines.prospective;
    if (!(f.survey.released<f.controlVintage && f.controlVintage<w.witnessedAt) ||
        Object.keys(w.sourceReceipts).length!==14) invalid();
    await originals(dir,w.sourceReceipts,0,sealed);
    const r=await bound<Result>(join(dir,"first-release.json"),report);
    const result=r.prospective, released=clock(result.publicAt), checked=clock(result.actualAvailableOnHostAt);
    if (r.witnessSHA256!==witness || sealed>=released || checked<released || Object.keys(r.sources).length!==4) invalid();
    if (asAt<checked) return null;
    const packet=join(dir,"first-release-sources");
    await protectedEntry(packet,true);
    if(await originals(packet,r.sources,released,checked)!==checked) invalid();
    return {...checkProfitErrors(f,result), forecast:f.survey.released, vintage:f.controlVintage, witnessed:w.witnessedAt,
      released:result.publicAt,verified:result.actualAvailableOnHostAt};
  } catch {return "review";}
}

const when=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
function gap(value:number){
  const amount="$"+Math.abs(value).toFixed(2)+" billion";
  return value===0?"Exact match":amount+(value>0?" too low":" too high");
}
export function renderProfitCheck(result:ProfitCheck){
  if (!result) return "";
  const title='<h2 id="profit-comparison">US corporate profits</h2>';
  if (result==="review") return title+"<p>Check the saved survey, release and original files. The comparison is withheld.</p>";
  const comparison=result.change>0?"The survey was closer.":result.change<0?"The prior quarter was closer.":"Both estimates were equally close.";
  return title+`<p><strong>Q3 2026 · ${comparison}</strong> We compared the first government estimate of after-tax profits with
    the survey median and a forecast that profits would hold steady. Values include inventory and capital consumption adjustments at annual rates.</p>
    <div class="checks"><section><small>${result.respondents} forecasters · ${result.forecast}</small>
      <h3>${gap(result.surveyMiss)}</h3><p>Median forecast</p></section>
    <section><small>Prior quarter · ${result.vintage}</small><h3>${gap(result.controlMiss)}</h3>
      <p>No change forecast</p></section></div>
    <p>Forecasts locked ${when.format(clock(result.witnessed))}. BEA released its estimate ${when.format(clock(result.released))}.
    Both copies matched by ${when.format(clock(result.verified))}. Times are Eastern.</p>
    <p>One private test of the level of profits. It adds no ETF outcomes or votes.</p>`;
}
