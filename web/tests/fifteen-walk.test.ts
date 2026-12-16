import test from "node:test";
import assert from "node:assert/strict";
import { RANGE_FUNDS } from "../lib/consensus/regular-session-range.ts";
import { forecastBlock, origins, projections, validateWalk, width, withoutLabels,
  type WalkCohort, type WalkPanel } from "../lib/consensus/fifteen-walk.ts";
import { pairedWalkGain, passedGains, scoreWalk, walkDays } from "../lib/consensus/fifteen-walk-score.ts";

function fixture():WalkCohort[] {
  return RANGE_FUNDS.map((fund,k)=>({
    fund,ties:[],data:Array.from({length:275},(_,i)=>{
      const day=new Date(Date.UTC(2024,0,1+i)).toISOString().slice(0,10);
      return { id:fund+":"+day,engineVersion:"fixture",
        issuedAt:day+"T13:00:00.000Z",labelKnownAt:day+"T20:00:00.000Z",
        features:Array.from({length:15},(_,j)=>(i+k+j)%(3+j)),up: i%2===0 ? 1 : 0 };
    })
  }));
}
function predicted({fund,data,ties}:WalkCohort):WalkPanel {
  const rows=data.slice(origins[0]),days=rows.map(r=>r.issuedAt.slice(0,10));
  return {fund,days,up:rows.map(r=>r.up),ties:ties.filter(t=>days.includes(t)),
    folds:origins.map(start=>{
      const make=(p:number)=>Array<number>(width).fill(p);
      return { start,first:data[start].issuedAt,last:data[start+width-1].issuedAt,
        fitEnds:data[start-width-1].labelKnownAt,selectStarts:data[start-width].issuedAt,
        selectEnds:data[start-1].labelKnownAt,prevalence:Math.ceil(start/2)/start,
        fits:projections.map(({id},j)=>({id,penalty:.01,losses:[.2,.2,.3,.4],
          forecasts:make(j<4 ? .25 : j<12 ? .75 : .5)})),
        equal:make((8*.75+7*.5)/15),votes:make(8)};
    })};
}

test("the 34 models include 15 distinct single predictors and their exact complements",()=>{
  const indexes=Array.from({length:15},(_,i)=>i);
  assert.equal(projections.length,34);
  assert.deepEqual(projections[3].columns,indexes.filter(i=>i!==5&&i!==6));
  indexes.forEach(i=>{
    const single=projections[4+i],omit=projections[19+i];
    assert.equal(single.id.replace("only-","omit-"),omit.id);
    assert.deepEqual(single.columns,[i]);
    assert.deepEqual(omit.columns,indexes.filter(j=>j!==i));
  });
  assert.deepEqual(origins.flatMap(s=>Array.from({length:width},(_,i)=>i+s)),
    Array.from({length:150},(_,i)=>125+i));
});
test("every clock, feature and realized label must match the five-fund calendar",()=>{
  validateWalk(fixture());
  const bad:((group:WalkCohort[])=>void)[]=[
    a=>a.pop(),a=>a.reverse(),a=>a[2].data.pop(),
    a=>a[1].data[140]=a[1].data[139],a=>a[4].data[200].features.pop(),
    a=>a[4].data[112].features[4]=NaN,a=>a[0].data.forEach(r=>r.features[9]=2),
    a=>a[2].data[0].engineVersion="changed",a=>a[3].data.forEach(r=>r.up=0),
    a=>a[1].data[124].labelKnownAt=a[1].data[125].issuedAt,
    a=>a[2].data[90].issuedAt=a[2].data[90].issuedAt.replace("T13","T14"),
    a=>a.forEach(x=>x.data[111].labelKnownAt=x.data[111].issuedAt),
    a=>a[2].ties.push(a[2].data[200].issuedAt.slice(0,10)),
    a=>a.forEach(({data:d,fund})=>Object.assign(d[274],{id:fund+":2030-01-02",
      issuedAt:"2030-01-02T13:00:00.000Z",labelKnownAt:"2030-01-02T20:00:00.000Z"})),
  ];
  for(const change of bad){
    const group=fixture(); change(group);
    assert.throws(()=>validateWalk(group),Error,String(change));
  }
});
test("future outcomes are absent at fit time and labels must resolve before issue",()=>{
  const rows=fixture()[0].data;
  const past=rows.slice(0,125),next=rows.slice(125,150);
  const clean=withoutLabels(next);
  assert.deepEqual(Object.keys(clean[0]).sort(),["engineVersion","features","id","issuedAt"]);
  next.forEach(r=>r.up=r.up ? 0:1);
  assert.deepEqual(withoutLabels(next),clean);
  assert.throws(()=>forecastBlock(past,next,125),/overlap/);
  assert.throws(()=>forecastBlock(past,clean.slice(1),125),/overlap/);
  past[124].labelKnownAt=next[0].issuedAt;
  assert.throws(()=>forecastBlock(past,clean,125),/overlap/);
});
test("saved decisions reproduce dates, outcomes, tuning and all fifteen inputs",()=>{
  const group=fixture(),source=group[1];
  source.ties.push(source.data[125].issuedAt.slice(0,10));
  const ok=predicted(source);
  validateWalk(group);
  const series=walkDays(ok,source);
  assert.equal(series.length,150);
  assert.deepEqual(series.map(r=>r.votes),Array(150).fill(8));
  assert.equal(series[0].up,0);
  assert.equal(series[0].tie,true);
  assert.equal(series[0].p["only-social"],.5);
  const bad:((p:WalkPanel)=>void)[]=[
    p=>p.fund="SPY",p=>p.days.reverse(),p=>p.up[0]=1,p=>p.ties.pop(),
    p=>p.folds.pop(),p=>p.folds[1].fitEnds=p.folds[1].selectStarts,
    p=>p.folds[0].selectEnds=p.folds[0].first,p=>p.folds[4].prevalence=.31,
    p=>p.folds[2].fits.pop(),p=>p.folds[1].fits.reverse(),
    p=>p.folds[4].fits[8].losses[2]=.1,p=>p.folds[0].fits[0].penalty=.1,
    p=>p.folds[3].fits[21].forecasts[2]=1.01,p=>p.folds[0].fits[18].forecasts[1]=.51,
    p=>p.folds[4].votes[4]=7,p=>p.folds[2].equal[1]=.5,
    p=>p.folds[0].fits[0].forecasts.pop(),
  ];
  for(const change of bad){
    const panel=structuredClone(ok); change(panel);
    assert.throws(()=>walkDays(panel,source),Error,String(change));
  }
  assert.throws(()=>scoreWalk(group.map(predicted).slice(1),group),/fund list/);
});
test("paired bounds use 150 shared dates, not 750 funds, and enforce strict cutoffs",()=>{
  for(const n of [60,276] as const){
    assert.deepEqual(pairedWalkGain(Array(150).fill(.125),n),{gain:.125,lower:.125});
    assert.throws(()=>pairedWalkGain(Array(750).fill(.1),n));
    assert.throws(()=>pairedWalkGain([...Array(149).fill(.1),NaN],n));
  }
  const series=Array.from({length:150},(_,i)=>i%12/12-.25);
  const family=pairedWalkGain(series,276),recipe=pairedWalkGain(series,60);
  assert.equal(family.gain,recipe.gain);
  assert.ok(family.lower<recipe.lower);
  for(const n of [3,5] as const){
    const good={gain:.0101,lower:.0001},rest=Array(n-1).fill(good);
    assert.ok(passedGains([...rest,good],n));
    assert.ok(!passedGains(rest,n));
    assert.ok(!passedGains([...rest,{...good,lower:0}],n));
    assert.ok(!passedGains([...rest,{...good,gain:.01}],n));
    assert.ok(!passedGains([...rest,{...good,lower:Infinity}],n));
  }
});

test("report tests only, never the historical training rows, features or raw prices",async()=>{
  const {walkDisplay,walkMarkup}=await import("../lib/consensus/private-fifteen-walk.ts");
  const {readFile}=await import("node:fs/promises");
  const group=fixture(),panel=group.map(predicted),summary=scoreWalk(panel,group);
  assert.deepEqual(summary.rows.map(r=>r.n),[150,150,150,150,150,750]);
  assert.ok(summary.rows.every(r=>r.majority.hits===r.n/2 && r.majority.disagreed===r.n));
  assert.ok(summary.rows.every(r=>r.families.length===15 && r.families.every(f=>!f.pass)));
  assert.ok(summary.rows.every(r=>r.measures.every(m=>!m.pass&&m.bins.reduce((sum,b)=>sum+b.n,0)===r.n)));
  const data={panel,summary};
  const clean=walkDisplay(data);
  assert.equal(clean.funds[0].days.length,150);
  assert.equal(clean.funds[0].days[0].day,group[0].data[125].issuedAt.slice(0,10));
  assert.equal(clean.funds[4].days[149].probabilities.length,15);
  const template=await readFile("lib/consensus/walk-report.html","utf8");
  const html=walkMarkup(template,data);
  assert.match(html,/default-src 'none'/);
  assert.match(html,/script-src 'sha256-[\w+/]+=*'/);
  assert.doesNotMatch(html,/%%(?:DATA|HASH)%%|<script\s+src|https?:\/\/|"features"|"losses"|"penalty"|"raw"|authorId|"price"/);
  assert.throws(()=>walkMarkup(template+"<script>alert(1)</script>",data));
  summary.rows[0].fund="</script><script>alert(1)</script>";
  assert.doesNotMatch(walkMarkup(template,data),/\/script><script>alert/);
});
test("incomplete or substituted research can never provide a link from the owner board",async()=>{
  const {privateWalkStatus,renderWalkReport,renderWalkSummary,walkFolder}=await import("../lib/consensus/private-fifteen-walk.ts");
  const {mkdtemp,mkdir,rm,writeFile,readFile}=await import("node:fs/promises");
  const {tmpdir}=await import("node:os");
  const {join}=await import("node:path");
  const root=await mkdtemp(join(tmpdir(),"dc-walk-"));
  try{
    assert.equal(await privateWalkStatus(root),null);
    const folder=join(root,walkFolder);
    await mkdir(folder,{recursive:true,mode:0o700});
    await writeFile(join(folder,"report.html"),"sentinel",{mode:0o600});
    await writeFile(join(folder,"comparison.json"),JSON.stringify({summary:{}}),{mode:0o600});
    await writeFile(join(folder,"predictions.json"),"{}",{mode:0o600});
    const status=await privateWalkStatus(root);
    assert.equal(status,"review");
    assert.doesNotMatch(renderWalkSummary(status),/href/);
    await assert.rejects(renderWalkReport(root,false),/independently verified/);
    assert.equal(await readFile(join(folder,"report.html"),"utf8"),"sentinel");
  }finally{await rm(root,{recursive:true,force:true});}
});

test("the prior-rate diagnostic makes no assumption that higher than 50 percent means higher than history",async()=>{
  const {compareBase,signalLift}=await import("../lib/consensus/fifteen-lift.ts");
  const p=[...Array(8).fill(.55),...Array(6).fill(.65),.6];
  assert.deepEqual(compareBase(p,.6),{yes:6,tie:1,no:8,relative:false,history:true,majority:true});
  assert.deepEqual(compareBase(p,.5),{yes:15,tie:0,no:0,relative:true,history:false,majority:true});
  assert.equal(compareBase(Array(15).fill(.45),.4).relative,true);
  assert.throws(()=>compareBase(Array(14).fill(.6),.5));
  assert.throws(()=>compareBase(p,1));
  assert.throws(()=>compareBase(p,0));
  const panel=fixture().map(predicted);
  const all=signalLift(panel).at(-1)!;
  assert.equal(all.n,750);
  assert.equal(all.shared,375);
  assert.equal(all.metrics[0].balanced,.5);
  assert.deepEqual(all.differences[0],{name:"majority",changed:0,fixed:0,spoiled:0,gain:0,lower:0,upper:0});
  panel[0].days.shift();
  assert.throws(()=>signalLift(panel),/shifted/);
});
