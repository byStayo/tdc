import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdtemp, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { readGermanYieldSeries, collectForeignDuration, loadForeignDuration, verifyForeignDurationOriginals } from "../lib/consensus/foreign-duration-source.ts";
import { foreignDurationSignal } from "../lib/consensus/foreign-duration-point.ts";
import type { Fetcher } from "../lib/consensus/public-source.ts";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const now = "2026-12-11T21:14:44.741Z", issued = "2026-12-14T13:34:00.000Z";
const mime = "application/vnd.sdmx.data+json;version=1.0.0;charset=UTF-8";
const id = "D.I.ZAR.ZI.EUR.S1311.B.A604.R20XX+R30XX.R.A.A._Z._Z.A";
const twenty = "0:0:0:0:0:0:0:0:0:0:0:0:0:0:0", thirty = "0:0:0:0:0:0:0:0:1:0:0:0:0:0:0";
const filename = (root: string) => join(root, ".consensus/private-foreign-duration/v1/2026-12-11.json");
async function sandbox(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "foreign-duration-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
const attribute = (id: string, ...entries: string[]) => ({ id, values: [null, ...entries.map(name => ({ name }))] });
const dimension = (id: string, keyPosition: number, codes: string[]) => ({
  id, keyPosition, values: codes.map(v => ({ id: v, name: v })),
});
function fixture(weekend = false) {
  const dates = weekend ? ["2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14"] : ["2026-12-10", "2026-12-11"];
  const through = dates.at(-1)!;
  const ids = ["BBK_STD_FREQ", "BBK_SEIS_BEARER_REG", "BBK_SEIS_ITEM", "BBK_SEIS_VALUATION",
    "BBK_STD_CURRENCY", "BBK_SEIS_ISSUER_CLASS", "BBK_SEIS_LISTED_SUB", "BBK_SEIS_SECURITY_CLASS",
    "BBK_SEIS_MATURITY", "BBK_SEIS_INTEREST_TYPE", "BBK_SEIS_INTEREST_RATE", "BBK_SEIS_REDEMPTION",
    "BBK_SEIS_CERTIFICATE", "BBK_SEIS_COVERAGE", "BBK_SEIS_RATING"];
  const title = (years: number) => "Yields, derived from the term structure of interest rates, on listed Federal securities with annual coupon payments / residual maturity of " +
    years + ".0 years / daily data";
  function observations(start: string, end: string, difference: number): Record<string, (string | number | null)[]> {
    return weekend ? { 0: [start, 1, 0], 1: [null, 0, 1], 2: [null, 0, 1], 3: [end, difference, 0] } :
      { 0: [start, 1], 1: [end, difference] };
  }
  return {
    meta: { sender: { id: "BBK" }, test: false, prepared: through + "T11:40:03.000Z",
      id: "BBSIS_D_I_ZAR_ZI_EUR_S1311_B_A604_R20XX-R30XX_R_A_A__Z__Z_A" },
    data: {
      structure: {
        dimensions: {
          dataSet: [dimension("DATAFLOW", 0, ["BBSIS"])],
          series: id.split(".").map((code, i) => dimension(ids[i], i + 1, code.split("+"))),
          observation: [dimension("TIME_PERIOD", 16, dates)],
        },
        attributes: {
          series: [attribute("TIME_FORMAT", "P1D"), attribute("BBK_DECIMALS", "2"),
            attribute("BBK_ID", ...["R20XX", "R30XX"].map(year => "BBSIS." + id.replace("R20XX+R30XX", year))),
            attribute("BBK_UNIT", "PROZENT", "Prozent"), attribute("BBK_UNIT_MULT", "0"),
            attribute("BBK_TITLE_ENG", title(20), title(30)), attribute("WEB_CATEGORY", "ZRZS")],
          observation: [attribute("BBK_DIFF_A", "0.00", "-0.02", "0.01"), ...(weekend ? [attribute("OBS_STATUS", "K")] : [])],
        },
      },
      dataSets: [{ action: "Replace", validFrom: through + "T11:40:02.600Z",
        links: [{ rel: "structure", urn: "urn:sdmx:org.sdmx.infomodel.datastructure.DataStructure=BBK:BBK_SEIS(1.0)" }],
        series: {
          [thirty]: { attributes: [1,1,2,2,1,2,1], observations: observations("3.11", "3.12", 3) },
          [twenty]: { attributes: [1,1,1,1,1,1,1], observations: observations("2.93", "2.91", 2) },
        },
      }],
    },
  };
}
function fetchPacket(raw = JSON.stringify(fixture()), date = now, type = mime, status = 200): Fetcher {
  return async () => new Response(raw, { status, headers: { date: new Date(date).toUTCString(), "content-type": type } });
}
const noNetwork: Fetcher = async () => { throw Error("Unexpected request"); };

test("one date-bounded request retains the native SDMX response and first post-close verification", async t => {
  const root = await sandbox(t);
  const body = JSON.stringify(fixture());
  const times = ["2026-12-11T21:14:43.810Z", "2026-12-11T21:14:43.860Z", now];
  let requests = 0;
  const check: Fetcher = async (url, init) => {
    requests++;
    assert.equal(url, "https://api.statistiken.bundesbank.de/rest/data/BBSIS/" + id +
      "?format=sdmx_json&lang=en&startPeriod=2026-12-10&endPeriod=2026-12-11");
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.redirect, "error");
    return fetchPacket(body)(url);
  };
  assert.equal(await loadForeignDuration(root, now), null);
  const report = await collectForeignDuration(root, check, () => times.shift()!);
  assert.equal(requests, 1);
  assert.equal(report.requests, 1);
  assert.equal(report.through, "2026-12-11");
  assert.equal((await collectForeignDuration(root, noNetwork, () => issued)).requests, 0);
  const path = filename(root);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.equal((await stat(join(path, ".."))).mode & 0o777, 0o700);
  const saved = JSON.parse(await readFile(path, "utf8"));
  assert.equal(saved.capture.raw, body);
  assert.equal(saved.capture.bodySha256, sha(body));
  assert.equal(saved.sha256, sha(JSON.stringify(saved.capture)));
  const row = await loadForeignDuration(root, issued);
  assert.ok(row);
  assert.equal(row.source.sha256, saved.sha256);
  assert.equal(row.source.retrievedAt, now);
  assert.equal(row.source.vintageAt, fixture().meta.prepared);
  assert.equal(row.series[0].value, -0.5);
  assert.deepEqual(row.metrics.map(m => m.value), [2.93, 3.11, 2.91, 3.12]);
  assert.ok(!JSON.stringify(row).includes("dataSets"));
  await verifyForeignDurationOriginals(root, [row], issued);
  await assert.rejects(loadForeignDuration(root, "2026-12-11T21:14:44.740Z"));
  assert.equal(await loadForeignDuration(root, "2026-12-14T21:04:00.000Z"), null);
  const replacement = foreignDurationSignal({ twenty: [2.93, 2.9], thirty: [3.11, 3.12] }, {
    retrievedAt: now, vintageAt: fixture().meta.prepared, sha256: saved.sha256,
  }, issued);
  await assert.rejects(verifyForeignDurationOriginals(root, [replacement], issued), /retained/);
  await rm(path);
  await assert.rejects(verifyForeignDurationOriginals(root, [row], issued), /retained/);
});

test("Friday and Monday must both have values, only internal flagged closures can be missing", async t => {
  const root = await sandbox(t), monday = "2026-12-14T21:15:12.108Z";
  for (const index of [0, 3]) {
    const packet = fixture(true);
    packet.data.dataSets[0].series[twenty].observations[index] = [null, 0, 1];
    await assert.rejects(collectForeignDuration(root, fetchPacket(JSON.stringify(packet), monday), () => monday), /SDMX/);
  }
  const packet = fixture(true);
  packet.data.dataSets[0].series[twenty].observations[3][2] = 1;
  await assert.rejects(collectForeignDuration(root, fetchPacket(JSON.stringify(packet), monday), () => monday), /SDMX/);
  const body = JSON.stringify(fixture(true));
  await collectForeignDuration(root, fetchPacket(body, monday), () => monday);
  const row = await loadForeignDuration(root, monday);
  assert.deepEqual(row?.metrics.map(m => m.date), ["2026-12-11", "2026-12-11", "2026-12-14", "2026-12-14"]);
});

test("the first printed Friday yield can omit only its trailing empty status", async t => {
  const root=await sandbox(t), at="2026-12-15T13:12:00.000Z";
  const packet=fixture(true), series=packet.data.dataSets[0].series;
  series[twenty].observations[0].pop();
  const check=()=>collectForeignDuration(root,fetchPacket(JSON.stringify(packet), at),()=>at);
  for (const [i,bad] of [[0,["2.93"]],[0,[null,0]],[0,["2.93",1,1]],
    [1,[null,0]],[3,["2.91",2]],[3,["2.92",2,0]]] as const){
    const save=series[twenty].observations[i];
    series[twenty].observations[i]=[...bad];
    await assert.rejects(check,/SDMX/);
    series[twenty].observations[i]=save;
  }
  const clock=packet.data.structure.attributes.observation[1].values;
  clock[0]={name:"K"};
  await assert.rejects(check,/SDMX/);
  clock[0]=null;
  const result=await check();
  assert.equal(result.through,"2026-12-14");
  assert.equal((await check()).requests,0);
  const row=(await loadForeignDuration(root,at))!;
  await verifyForeignDurationOriginals(root,[row],at);
});

test("wrong provider, test data, missing or inconsistent maturities, units and dates are rejected before storage", async t => {
  const root = await sandbox(t);
  const mutate: ((p: ReturnType<typeof fixture>) => void)[] = [
    p => { p.meta.sender.id = "other"; }, p => { p.meta.test = true; },
    p => { p.meta.prepared = "2026-12-11T23:00:00.000Z"; },
    p => { p.data.dataSets[0].validFrom = "2026-12-10T12:50:00.000Z"; },
    p => { p.data.dataSets.push(p.data.dataSets[0]); },
    p => { p.data.dataSets[0].action = "Append"; },
    p => { p.data.structure.dimensions.series[8].values[1].id = "R10XX"; },
    p => { p.data.structure.dimensions.observation[0].values.reverse(); },
    p => { p.data.structure.dimensions.observation[0].values[1].id = "2026-12-09"; },
    p => { p.data.structure.attributes.series[3].values[1]!.name = "basis points"; },
    p => { p.data.structure.attributes.series[4].values[1]!.name = "2"; },
    p => { p.data.dataSets[0].series[thirty].attributes[2] = 1; },
    p => { p.data.dataSets[0].series[twenty].attributes[5] = 2; },
    p => { Reflect.deleteProperty(p.data.dataSets[0].series, thirty); },
    p => { p.data.dataSets[0].series[twenty].observations[1][0] = "2.95"; },
    p => { p.data.dataSets[0].series[twenty].observations[1][0] = "2.910"; },
    p => { p.data.dataSets[0].series[twenty].observations[1][1] = 0; },
    p => { p.data.dataSets[0].series[thirty].observations[1] = [null,0]; },
    p => { p.data.dataSets[0].series[thirty].observations[2] = ["3.11",2]; },
  ];
  for (const change of mutate) {
    const packet = fixture();
    change(packet);
    await assert.rejects(collectForeignDuration(root, fetchPacket(JSON.stringify(packet)), () => now), /SDMX/);
  }
  const duplicateKey = JSON.stringify(fixture()).replace('"test":false', '"test":true,"test":false');
  await assert.rejects(collectForeignDuration(root, fetchPacket(duplicateKey), () => now), /SDMX/);
  assert.equal(await loadForeignDuration(root, now), null);
});

test("no partial response, stale headers, deadline crossing or oversized download can substitute for a timely receipt", async t => {
  const root = await sandbox(t);
  let calls = 0;
  await assert.rejects(collectForeignDuration(root, async () => { calls++; return new Response(); },
    () => "2026-12-11T21:00:00.000Z"), /No completed/);
  assert.equal(calls, 0);
  const body = JSON.stringify(fixture());
  for (const fetcher of [fetchPacket(body, now, mime, 206), fetchPacket(body, now, "text/html"),
    fetchPacket(body, "2026-12-11T21:04:44.741Z"), fetchPacket(body, "2026-12-11T21:14:46.741Z"),
    fetchPacket(body + " ".repeat(32_768)), fetchPacket("{")])
    await assert.rejects(collectForeignDuration(root, fetcher, () => now));
  const before = "2026-12-14T14:29:59.000Z", times = [before, before, "2026-12-14T14:30:00.001Z"];
  await assert.rejects(collectForeignDuration(root, fetchPacket(body, before), () => times.shift()!));
  assert.equal(await loadForeignDuration(root, issued), null);
});

test("replay checks the digest, path window, raw observations and owner-only file and never refetches broken proof", async t => {
  const root = await sandbox(t), path = filename(root);
  await collectForeignDuration(root, fetchPacket(), () => now);
  const original = await readFile(path, "utf8");
  const receipt = JSON.parse(original);
  receipt.capture.raw = receipt.capture.raw.replace('"2.91"', '"2.81"');
  await writeFile(path, JSON.stringify(receipt, null, 2) + "\n");
  await assert.rejects(loadForeignDuration(root, now), /evidence/);
  receipt.capture.bodySha256 = sha(receipt.capture.raw);
  receipt.sha256 = sha(JSON.stringify(receipt.capture));
  await writeFile(path, JSON.stringify(receipt, null, 2) + "\n");
  await assert.rejects(loadForeignDuration(root, now), /SDMX/);
  const changed = JSON.parse(original);
  changed.capture.url = changed.capture.url.replace("2026-12-10", "2026-12-09");
  changed.sha256 = sha(JSON.stringify(changed.capture));
  await writeFile(path, JSON.stringify(changed, null, 2) + "\n");
  let requests = 0;
  await assert.rejects(collectForeignDuration(root, async () => { requests++; return new Response(); }, () => now), /evidence/);
  assert.equal(requests, 0);
  await writeFile(path, " ".repeat(100_000));
  await assert.rejects(loadForeignDuration(root, now), /evidence/);
  await writeFile(path, original);
  await chmod(path, 0o644);
  await assert.rejects(loadForeignDuration(root, now), /evidence/);
  await chmod(path, 0o600);
  await rename(path, path + ".old");
  await symlink(path + ".old", path);
  await assert.rejects(loadForeignDuration(root, now));
});

test("the German archive names status before change and can start during a closure", () => {
  const packet = fixture(true);
  const swapped = packet.data.structure.attributes.observation.reverse();
  const set = packet.data.dataSets[0].series;
  const window = { from: "2026-12-11", through: "2026-12-14" };
  const read = () => readGermanYieldSeries({
    raw: JSON.stringify(packet), retrievedAt: issued, serverDate: new Date(issued).toUTCString()
  }, window);
  for (const r of Object.values(set))
    for (const p of Object.values(r.observations)) [p[1], p[2]] = [p[2], p[1]];
  assert.deepEqual(read().twenty, [2.93, null, null, 2.91]);
  const a = set[twenty].observations;
  a[1] = [null, 1];
  assert.throws(read);
  a[0] = [null, 1];
  assert.deepEqual(read().twenty, [null, null, null, 2.91]);
  a[2] = [null, 0, 1];
  assert.throws(read);
  a[2] = [null, 1, 0];
  a[3][1] = 1;
  assert.throws(read);
  a[3][1] = 0;
  swapped[0].id = swapped[1].id;
  assert.throws(read);
});
