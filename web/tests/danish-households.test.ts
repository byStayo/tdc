import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DANISH_METADATA, DANISH_URL, danishCSV, danishSourceURL, danishWindow, validateDanishHouseholds,
} from "../lib/consensus/danish-households.ts";
import {
  collectDanishHouseholds, loadDanishHouseholds, verifyDanishHouseholdOriginals,
} from "../lib/consensus/danish-household-source.ts";
import { safeURL, type Fetcher } from "../lib/consensus/public-source.ts";
import { validateSourceCitation } from "../lib/consensus/source-citation.ts";
import type { Signal } from "../lib/consensus/types.ts";

const now = "2026-11-27T07:00:01.000Z";
const previous = "2026-11-27T07:00:00.000Z";
const current = "2026M10";
const csvURL = danishCSV(current);
const labels = [
  ["300","3.0: Portfolio investments"],["310","3.1: Shares"],["310N","3.1.1: Listed"],
  ["310U","3.1.2: Unlisted"],["320","3.2: Investment fund shares  "],["330","3.3: Bonds"],
];
const variable = (id: string, pairs: string[][]) => ({ id, values:pairs.map(([id,text]) => ({ id,text })) });
const period = (index: number) => 2005+Math.floor(index/12)+"M"+String(index%12+1).padStart(2,"0");
const metadata = JSON.stringify({
  id:"DNPI", active:true, unit:"m DKK", suppressedDataValue:"0", updated:"2026-11-27T08:00:00",
  variables:[
    variable("DATA",[["1","Stock"],["2","Transactions"]]), variable("INSTRUMENT",labels),
    variable("INDSEK",[["1400","1400: Households, etc."]]), variable("VALUTA",[["Z01","All currencies"]]),
    variable("LAND",[["US","United States of America"]]),
    variable("Tid",Array.from({ length:262 },(_,i) => [period(i),period(i)])),
  ],
});

// Synthetic holdings decline even as listed purchases turn positive. Neither
// monthly transactions nor the wider portfolio can be derived from this change.
const csv = (delta = 0) => {
  const lines = ["DATA;INSTRUMENT;INDSEK;VALUTA;LAND;TID;INDHOLD"];
  for (const [i,m] of ["2026M08","2026M09","2026M10"].entries()) {
    const v = [-17,-21,15+delta][i];
    for (const kind of ["Stock","Transactions"]) {
      const amounts = kind === "Stock"
        ? [2102-i,1501-i,1450-i,50,302,300] : [v-6,v+2,v,2,-11,3];
      labels.forEach(([,label],j) => lines.push([kind,label,"1400: Households, etc.","All currencies",
        "United States of America",m,amounts[j]].join(";")));
    }
  }
  return "\uFEFF"+lines.join("\r\n")+"\r\n";
};

function source(body = csv(), before = metadata, after = before) {
  const requests: string[] = [];
  const fetcher:Fetcher = async (url,init) => {
    assert.equal(init?.redirect,"error");
    requests.push(url);
    return new Response(url === DANISH_METADATA ? (requests.length === 1 ? before : after) : body);
  };
  return { fetcher, requests };
}

async function isolated(fn: (root: string, folder: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(),"danish-household-fixture-"));
  try { await fn(root,join(root,".consensus/private-danish-households-v1")); }
  finally { await rm(root,{ recursive:true,force:true }); }
}

test("StatBank requests pin the household sector, US, all currencies and three consecutive months",() => {
  assert.deepEqual(danishWindow("2024M02"),["2023-12-31","2024-01-31","2024-02-29"]);
  assert.throws(() => danishWindow("2015M02"));
  for (const url of [DANISH_METADATA,csvURL]) assert.equal(safeURL(url),url);
  for (const url of [csvURL+"&limit=1",csvURL.replace("1400","1000"),csvURL.replace("US","DK"),
      csvURL.replace("Z01","DKK"),csvURL.replace("2026M09","2026M08"),csvURL.replace("M10","M13"),
      DANISH_METADATA.replace("/DNPI","/OTHER")]) {
    assert.equal(danishSourceURL(url),false);
    assert.throws(() => safeURL(url));
  }
  validateSourceCitation(DANISH_URL);
  assert.throws(() => validateSourceCitation(DANISH_URL+"X"));
});

test("A private capture separates holdings and purchases, retains its first clock and cannot vote",async t => {
  t.mock.timers.enable({ apis:["Date"],now:new Date(now) });
  await isolated(async (root,folder) => {
    const initial = source(), signal = await collectDanishHouseholds(root,initial.fetcher);
    assert.deepEqual(initial.requests,[DANISH_METADATA,csvURL,DANISH_METADATA]);
    assert.equal(signal.source.observedAt,"2026-10-31");
    assert.equal(signal.source.vintageAt,previous);
    assert.equal(signal.source.releasedAt,null);
    assert.equal(signal.source.retrievedAt,now);
    assert.deepEqual(signal.instruments,["MARKET"]);
    assert.deepEqual(signal.directionalInstruments,[]);
    assert.deepEqual(Object.values(signal.scores),[null,null,null]);
    assert.deepEqual(signal.series.map(p => p.value),[-17,-21,15]);
    assert.deepEqual(signal.metrics.map(m => m.value),[15,1448,1449,302,300,2100,9]);
    assert.match(signal.summary,/net buyer/);
    assert.equal(await loadDanishHouseholds(root,previous),null);
    assert.deepEqual(await loadDanishHouseholds(root,now),signal);
    assert.equal(await loadDanishHouseholds(root,"2027-01-06T00:00:00.000Z"),null);
    await verifyDanishHouseholdOriginals(root,[signal],now);
    const [file] = await readdir(folder);
    assert.equal((await stat(folder)).mode & 0o777,0o700);
    assert.equal((await stat(join(folder,file))).mode & 0o777,0o600);
    t.mock.timers.setTime(Date.parse(now)+86_400_000);
    const repeat = source();
    assert.deepEqual(await collectDanishHouseholds(root,repeat.fetcher),signal);
    assert.deepEqual(repeat.requests,[DANISH_METADATA]);
    assert.equal((await readdir(folder)).length,1);
    validateDanishHouseholds([],now);
    assert.throws(() => validateDanishHouseholds([signal,signal],now));
    assert.throws(() => validateDanishHouseholds([signal],previous));
    for (const mutate of [
      (s: Signal) => { s.directionalInstruments = ["MARKET"]; },
      (s: Signal) => { s.instruments.push("SPY"); },
      (s: Signal) => { s.scores.daily = 1; },
      (s: Signal) => { s.source.releasedAt = previous; },
      (s: Signal) => { s.metrics[0].value++; },
      (s: Signal) => { s.series[0].date = "2026-08-30"; },
      (s: Signal) => { s.series[0].value = 0; },
    ]) {
      const draft = structuredClone(signal);
      mutate(draft);
      assert.throws(() => validateDanishHouseholds([draft],now));
    }
    const revised = structuredClone(signal);
    revised.series[0].value++;
    await assert.rejects(verifyDanishHouseholdOriginals(root,[revised],now),/originals/);
    const path = join(folder,file);
    await chmod(folder,0o750);
    await assert.rejects(loadDanishHouseholds(root,now),/owner-only/);
    await chmod(folder,0o700);
    await chmod(path,0o640);
    await assert.rejects(loadDanishHouseholds(root,now),/owner-only/);
    await chmod(path,0o600);
    const changed = JSON.parse(await readFile(path,"utf8"));
    changed.packet.data.text = csv(4);
    await writeFile(path,JSON.stringify(changed));
    await assert.rejects(loadDanishHouseholds(root,now),/changed/);
  });
});

test("A later vintage remains separate and cannot replace the original retroactively",async t => {
  t.mock.timers.enable({ apis:["Date"],now:new Date(now) });
  await isolated(async (root,folder) => {
    const old = await collectDanishHouseholds(root,source().fetcher);
    const cutoff = "2026-12-01T08:05:00.000Z";
    t.mock.timers.setTime(Date.parse(cutoff));
    const next = metadata.replace("2026-11-27","2026-12-01");
    const revision = await collectDanishHouseholds(root,source(csv(-33),next).fetcher);
    assert.match(revision.summary,/net seller/);
    assert.notEqual(revision.source.sha256,old.source.sha256);
    assert.equal((await readdir(folder)).length,2);
    assert.deepEqual(await loadDanishHouseholds(root,now),old);
    assert.deepEqual(await loadDanishHouseholds(root,cutoff),revision);
    await verifyDanishHouseholdOriginals(root,[old],now);
    await assert.rejects(verifyDanishHouseholdOriginals(root,[old],cutoff));
    await assert.rejects(collectDanishHouseholds(root,source(csv(),next+" ").fetcher),/same vintage/);
  });
});

test("Summer clocks use the Danish update hour and a missing latest month never falls back inside a file",async t => {
  t.mock.timers.enable({ apis:["Date"],now:new Date("2026-07-28T06:00:01.000Z") });
  await isolated(async root => {
    const meta = JSON.parse(metadata);
    meta.updated = "2026-07-28T08:00:00";
    meta.variables.at(-1).values.length = 258;
    const info = JSON.stringify(meta);
    await assert.rejects(collectDanishHouseholds(root,source(csv(),info).fetcher),/StatBank/);
    const data = csv().replaceAll("M08","M04").replaceAll("M09","M05").replaceAll("M10","M06");
    const signal = await collectDanishHouseholds(root,source(data,info).fetcher);
    assert.equal(signal.source.vintageAt,"2026-07-28T06:00:00.000Z");
    assert.equal(signal.source.observedAt,"2026-06-30");
  });
});

test("Mixed vintages, omitted cells, altered classifications and inconsistent rounded totals fail closed",async t => {
  t.mock.timers.enable({ apis:["Date"],now:new Date(now) });
  await isolated(async root => {
    const raw = csv();
    const rows = raw.split("\r\n");
    for (const changed of [rows.slice(0,-2).join("\n"),raw.replace(rows[1],rows[2]),
      raw.replace("2026M10","2026M07"),raw.replace("United States of America","Denmark"),
      raw.replace("1400: Households, etc.","1000: All domestic sectors"),
      raw.replace("All currencies","Danish krone"),raw.replace(";1450",";0"),raw.replace(";1450",";.."),
      raw.replace(";1450",";-1450"),raw.replace(";1450",";1450.0"),raw.replace(";1450",";1411"),
      raw.replace(";302",";308"),raw.replace(";-11",";-18")]) {
      await assert.rejects(collectDanishHouseholds(root,source(changed).fetcher),/StatBank|components/);
    }
    for (const changed of [metadata.replace("m DKK","USD"),metadata.replace("310N","310U"),
      metadata.replace("2026M10","2026M11"),metadata.replace("2026-11-27","2026-11-28"),
      metadata.replace("2026-11-27T08","2026-10-25T02"),metadata.replace("2026-11-27","2026-10-29")]) {
      await assert.rejects(collectDanishHouseholds(root,source(raw,changed).fetcher),/StatBank/);
    }
    await assert.rejects(collectDanishHouseholds(root,source(raw,metadata,metadata+" ").fetcher),/changed/);
    assert.equal(await loadDanishHouseholds(root,now),null);
  });
});
