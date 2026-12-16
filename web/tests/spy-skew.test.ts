import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {chmod,mkdir,mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {checkSpyAllowance,checkSpyCatalog,checkSpyIndex,spyIndexUrl,spySkewFolder,spySkewSessions,
  spySkewSources,type SpyIndex,type SpyIndexReceipt} from "../lib/consensus/spy-skew-source.ts";
import {spySkewInputs,spySkewPolicyHash} from "../lib/consensus/spy-skew-study.ts";

const time = "2026-12-13T08:00:00.000Z";
const hash = (s:string) => createHash("sha256").update(s).digest("hex");
const name = {SKEW:"Skew Index (S&P 500)",VIX:"Volatility Index (S&P 500, 30-day)"};

function fixture(symbol:SpyIndex):SpyIndexReceipt {
  const catalog = JSON.stringify({ticker:symbol,dataset:"volatility/us",revised_at:null,
    contract:{asset_class:"volatility",exchange:"Cboe",country:"US",currency:"USD",status:"active",name:name[symbol]},
    bars:{timeframes:[{timeframe:"1d",first:"1990-01-02T00:00:00Z",last:"2026-12-11T00:00:00Z",
      rows:9200,updated:"2026-12-12T14:00:00Z"}]}});
  const dates = symbol === "SKEW" ? spySkewSessions.filter(d => d !== "2024-11-29") :
    [...spySkewSessions,"2026-09-07"].sort();
  const text = dates.map(date => {
    const n = symbol === "SKEW" ? 120 : 20;
    const close = date === "2026-09-07" ? 900 : date === "2022-01-03" ? n+1 : n;
    return JSON.stringify({symbol,symbol_id:symbol === "SKEW" ? 4 : 5,timestamp:date+"T00:00:00Z",
      volume:0,trade_count:0,is_gap:false,gap_fill_method:0,open:close,high:close,low:close,close});
  }).join("\n");
  return {source:spyIndexUrl(symbol),text,sha256:hash(text),receivedAt:time,
    catalog:{source:"https://getmarkethistory.com/api/v1/volatility/us/"+symbol,receivedAt:time,
      text:catalog,sha256:hash(catalog)},
    headers:{"content-type":"application/x-ndjson","x-row-count":String(dates.length),"x-format":"jsonl",
      "x-session":"UTC 00:00","x-data-through":"2026-12-11T00:00:00Z",date:new Date(time).toUTCString(),
      "x-bars-charged":"1300","x-bars-remaining":"11300","x-bars-paid-remaining":"0"}};
}

test("the frozen policy and the 1,184 timings agree with the full-session calendar",async () => {
  const policy = await readFile(new URL("../docs/SPY_SKEW_STUDY.md",import.meta.url),"utf8");
  assert.equal(hash(policy),spySkewPolicyHash);
  const s = checkSpyIndex("SKEW",fixture("SKEW"),time);
  const v = checkSpyIndex("VIX",fixture("VIX"),time);
  assert.deepEqual([s.size,v.size],[1212,1213]);
  assert.equal(v.has("2026-09-07"),false);
  const inputs = spySkewInputs(s,v);
  assert.equal(inputs.length,1184);
  assert.deepEqual(inputs[0],{index:2,observation:"2022-01-03",target:"2022-01-05",
    issuedAt:"2022-01-05T12:48:00.000Z",control:Math.log(21),candidate:-2.1});
  assert.deepEqual([709,710,946,947,1183].map(i => inputs[i].target),
    ["2024-11-18","2024-11-19","2025-11-12","2025-11-13","2026-11-02"]);
  assert.equal(inputs.at(-1)?.observation,"2026-10-29");
  assert.equal(inputs.find(row => row.target === "2026-09-08")?.issuedAt,"2026-09-08T11:48:00.000Z");
  for (const d of ["2024-11-29","2024-12-02","2024-12-03"]) assert.ok(!inputs.some(row => row.target === d));
  assert.equal(inputs.find(row => row.target === "2024-12-04")?.observation,"2024-12-02");
  s.delete("2022-01-03");
  assert.throws(() => spySkewInputs(s,v),/Missing lagged/);
});

test("reject a methodology replacement, revision or wrong contract before using bars",() => {
  const {catalog} = fixture("SKEW");
  for (const text of [catalog.text.replace("1990-01-02","2013-01-22"),
      catalog.text.replace("null",'"2026-11-01T10:00:00Z"'),catalog.text.replace("S&P 500","other")])
    assert.throws(() => checkSpyCatalog("SKEW",{...catalog,text,sha256:hash(text)},time),/methodology/);
});

test("a matching digest cannot admit wrong dates, filled bars, a different index or an incomplete window",() => {
  const s = fixture("SKEW");
  const lines = s.text.split("\n");
  for (const text of [s.text.replace('"symbol_id":4','"symbol_id":5'),s.text.replace('"is_gap":false','"is_gap":true'),
      s.text.replace("2022-01-03","2022-01-04"),s.text.replace("T00:00:00Z","T01:00:00Z"),
      s.text.replace('"close":121','"close":122'),lines.slice(1).join("\n"),
      [...lines,lines.at(-1)!.replace("2026-11-02","2026-11-03")].join("\n")]) {
    const headers = {...s.headers,"x-row-count":String(text.split("\n").length)};
    assert.throws(() => checkSpyIndex("SKEW",{...s,text,headers,sha256:hash(text)},time));
  }
  assert.throws(() => checkSpyIndex("SKEW",{...s,text:s.text+"\n"},time),/digest/);
  for (const [header,value] of [["x-next-cursor","1"],["x-session","exchange America/New_York 00:00"],
      ["x-bars-paid-remaining","1"],["x-bars-remaining","9999"],["x-bars-charged","1400"]])
    assert.throws(() => checkSpyIndex("SKEW",{...s,headers:{...s.headers,[header]:value}},time));
});

test("preflight reserves the complete free-only spend and honors the stricter key cap",() => {
  const headers = new Headers({"x-bars-remaining":"12600","x-bars-paid-remaining":"0","x-cap-remaining":"12600"});
  checkSpyAllowance(headers,2);
  headers.set("x-cap-remaining","12599");
  assert.throws(() => checkSpyAllowance(headers,2));
  checkSpyAllowance(headers,1);
  headers.set("x-bars-paid-remaining","1");
  assert.throws(() => checkSpyAllowance(headers,1));
  headers.delete("x-bars-paid-remaining");
  assert.throws(() => checkSpyAllowance(headers,1));
});

test("offline source replay requires both owner-only receipts and never repairs corrupted files",async () => {
  const root = await mkdtemp(join(tmpdir(),"spy-skew-synthetic-"));
  try {
    const folder = spySkewFolder(root);
    await mkdir(folder,{recursive:true,mode:0o700});
    const file = join(folder,"SKEW.json");
    await writeFile(file,JSON.stringify(fixture("SKEW")),{mode:0o600});
    await assert.rejects(spySkewSources(root,false),/Missing frozen/);
    await writeFile(join(folder,"VIX.json"),JSON.stringify(fixture("VIX")),{mode:0o600});
    assert.equal((await spySkewSources(root,false)).SKEW.values.size,1212);
    await chmod(file,0o644);
    await assert.rejects(spySkewSources(root,false),/owner-only/);
    await chmod(file,0o600);
    await writeFile(file,"null");
    await assert.rejects(spySkewSources(root,false),/Invalid private/);
  } finally { await rm(root,{recursive:true,force:true}); }
});
