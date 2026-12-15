/** Descriptive follow-up only. Reuse the original forecast probabilities and count
 * how many are higher than the observed historical frequency in each prior window. */
import type {WalkPanel} from "./fifteen-walk.ts";

export const liftDefinition="6eb043c0396ac6f1e515dc348569dcd1fef010497d0704aa848ed246441b197f";
const sum=(x:number[])=>x.reduce((a,b)=>a+b,0);
const avg=(x:number[])=>sum(x)/x.length;
const length=150;
const models=["majority","history","relative"] as const;
type Model=typeof models[number];

export function compareBase(p:number[],prior:number){
  if(!Number.isFinite(prior)||prior<=0||prior>=1||p.length!==15||
      !Array.from(p).every(x=>Number.isFinite(x)&&x>=0&&x<=1))throw Error("Invalid prior or estimates");
  const yes=p.filter(x=>x>prior).length,tie=p.filter(x=>x===prior).length;
  return {yes,tie,no:15-yes-tie,relative:yes>=8,history:prior>.5,majority:p.filter(x=>x>.5).length>=8};
}

function series(panel:WalkPanel){
  const {days,up,folds}=panel;
  if(days.length!==length||up.length!==length||folds.length!==6||days.some((d,i)=>i&&d<=days[i-1]))
    throw Error("Invalid test calendar");
  return folds.flatMap((f,k)=>{
    const singles=f.fits.filter(r=>r.id.startsWith("only-"));
    if(f.start!==125+k*25||f.votes.length!==25||singles.length!==15||new Set(singles.map(s=>s.id)).size!==15||
       f.first.slice(0,10)!==days[k*25]||f.last.slice(0,10)!==days[k*25+24]||f.selectEnds>=f.first)
      throw Error("Wrong retrospective origin");
    return f.votes.map((votes,i)=>{
      const j=k*25+i;
      const p=singles.map(s=>s.forecasts[i]);
      if(![0,1].includes(up[j])||votes!==p.filter(x=>x>.5).length)throw Error("Invalid forecast or label");
      return {date:days[j],up:up[j]===1,...compareBase(p,f.prevalence)};
    });
  });
}
type Day=ReturnType<typeof series>[number];

function paired(difference:number[]){
  const blocks=difference.map((_,i)=>sum(Array.from({length:10},(_,k)=>difference[(i+k)%length])));
  let state=20261215;
  const gains=new Float64Array(50_000);
  for(let i=0;i<gains.length;i++){
    let result=0;
    for(let j=0;j<15;j++){
      state=(Math.imul(1664525,state)+1013904223)>>>0;
      result+=blocks[Math.floor(state*length/0x100000000)];
    }
    gains[i]=result/length;
  }
  gains.sort();
  return {gain:avg(difference),lower:gains[1250],upper:gains[48749]};
}

function summarize(fund:string,panel:Day[][]){
  const all=panel.flat(),rises=all.filter(r=>r.up).length,n=all.length;
  if(!rises||rises===n)throw Error("Need both outcome classes");
  function basic(name:Model){
    const hit=all.filter(r=>r[name]===r.up);
    const riseHit=hit.filter(r=>r.up).length,otherHit=hit.length-riseHit;
    const sensitivity=riseHit/rises,specificity=otherHit/(n-rises);
    return {name,up:all.filter(r=>r[name]).length,hits:hit.length,sensitivity,specificity,
      balanced:(sensitivity+specificity)/2};
  }
  function contrast(name:"majority"|"history"){
    const changed=all.filter(r=>r.relative!==r[name]);
    const delta=panel[0].map((_,i)=>avg(panel.map(s=>{
      const row=s[i];
      return Number(row.relative===row.up)-Number(row[name]===row.up);
    })));
    const fixed=changed.filter(r=>r.relative===r.up).length;
    return {name,changed:changed.length,fixed,spoiled:changed.length-fixed,...paired(delta)};
  }
  return {fund,n,rises,shared:all.filter(row=>row.majority===row.history).length,
    ties:sum(all.map(row=>row.tie)),metrics:models.map(basic),
    differences:[contrast("majority"),contrast("history")]};
}

export function signalLift(panel:WalkPanel[]){
  if(panel.map(r=>r.fund).join()!=="SPY,QQQ,IWM,DIA,TLT" ||
     panel.some(x=>x.days.join()!==panel[0].days.join()))throw Error("Missing or shifted fund dates");
  const data=panel.map(series);
  return [...data.map((rows,i)=>summarize(panel[i].fund,[rows])),summarize("ALL",data)];
}
