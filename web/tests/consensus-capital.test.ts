import test from "node:test";
import assert from "node:assert/strict";
import { zipSync, strToU8 } from "fflate";
import {
  ticSeries,
  collectCapital,
  monthEnd,
} from "../lib/consensus/capital.ts";
import {
  privateFundSeries,
  PRIVATE_FUNDS_PAGE,
  latestPrivateFundWorkbook,
  collectPrivateFunds,
} from "../lib/consensus/private-funds.ts";
import {checkFundReport,matchingFundReport,verifySecFundReport} from "../lib/consensus/private-fund-report.ts";
import { formDFilingFeatures } from "../scripts/research-sec-form-d.ts";

const cutoff = "2026-11-03T07:00:00.000Z";
const header =
  "country\tcountry_code\tdate\tfor_lt_eqty_pos\tfor_lt_eqty_net\tfor_lt_eqty_valchg";
test("Form D uses the previous calendar days and withholds filings from the forecast date", () => {
  const filings = new Map([
    ["2026-09-21", { date: "2026-09-21", original: 5, selected: 1, dollars: 9_000_000 }],
    ["2026-09-28", { date: "2026-09-28", original: 9, selected: 1, dollars: 19_000_000 }],
    ["2026-09-30", { date: "2026-09-30", original: 99, selected: 9, dollars: 900_000_000 }],
  ]);
  const features = formDFilingFeatures("2026-09-30", filings);
  assert.deepEqual(features, { original: Math.log1p(9) - Math.log1p(5) / 8,
    dollars: Math.log1p(19) - Math.log1p(9) / 8 });
  filings.delete("2026-09-30");
  assert.deepEqual(formDFilingFeatures("2026-09-30", filings), features);
});
test("Treasury flows use only the grand total, preserve negative/zero and keep valuations separate", () => {
  const data = [
    "Millions of dollars",
    header,
    "Grand Total\t99996\t2026-08\t2000\t-100\t500",
    "Grand Total\t99996\t2026-07\t1000\t0\t200",
    "All Europe\t12345\t2026-08\t1000\t5000\t400",
    "Grand Total\t99996\t2026-12\t2000\t800\t500",
    "Grand Total\t99996\t2026-06\t2000\tn.a.\t500",
  ].join("\n");
  assert.deepEqual(ticSeries(data, "for_lt_eqty", cutoff), [
    { date: "2026-07-31", value: 0, holdings: 1, valuation: 0.2 },
    { date: "2026-08-31", value: -0.1, holdings: 2, valuation: 0.5 },
  ]);
  assert.equal(monthEnd("2024-02"), "2024-02-29");
  assert.equal(monthEnd("2024-13"), null);
  assert.throws(
    () =>
      ticSeries(data.replace("Millions", "Billions"), "for_lt_eqty", cutoff),
    /units/,
  );
  assert.throws(
    () =>
      ticSeries(
        data + "\nGrand Total\t99996\t2026-08\t2000\t101\t500",
        "for_lt_eqty",
        cutoff,
      ),
    /Conflicting/,
  );
});
test("capital collectors keep failures explicit and never cast a directional vote", async () => {
  const signals = await collectCapital(async () => {
    throw new Error("offline");
  });
  assert.equal(signals.length, 6);
  assert.ok(
    signals.every(
      (s) =>
        s.status === "unavailable" &&
        Object.values(s.scores).every((v) => v === null),
    ),
  );
});
function workbook(maskNet = false): Uint8Array {
  const strings = [
    "Fund Type",
    "2025Q2",
    "2025Q3",
    "2027Q1",
    "Private Equity Fund",
    "Tab.2.1",
    "Aggregate GAV ($ Billions)",
    "Tab.2.3",
    "Aggregate NAV ($ Billions)",
  ];
  const cell = (r: string, v: string | number, s = false) =>
    `<c r="${r}"${s ? ' t="s"' : ""}><v>${v}</v></c>`;
  const sheet = (values: [number, number, number], mask = false) =>
    `<worksheet><sheetData><row r="1">${[0, 1, 2, 3].map((v, i) => cell(`${String.fromCharCode(65 + i)}1`, v, true)).join("")}</row><row r="2">${cell("A2", 4, true)}${cell("B2", values[0])}${mask ? '<c r="C2"/>' : cell("C2", values[1])}${cell("D2", values[2])}</row></sheetData></worksheet>`;
  return zipSync(
    Object.fromEntries(
      Object.entries({
        "xl/workbook.xml": `<workbook><sheets>${["Notes", "Tab.1.1", "Tab.2.1", "Tab.2.3"].map((name, i) => `<sheet name="${name}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
        "xl/_rels/workbook.xml.rels": `<Relationships>${[1, 2, 3, 4].map((i) => `<Relationship Id="rId${i}" Target="worksheets/sheet${i}.xml"/>`).join("")}</Relationships>`,
        "xl/sharedStrings.xml": `<sst>${strings.map((s) => `<si><t>${s}</t></si>`).join("")}</sst>`,
        "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row>${cell("A1", 5, true)}${cell("B1", 6, true)}</row><row>${cell("A2", 7, true)}${cell("B2", 8, true)}</row></sheetData></worksheet>`,
        "xl/worksheets/sheet2.xml": sheet([25133, 25155, 26000]),
        "xl/worksheets/sheet3.xml": sheet([7950, 7958, 9000]),
        "xl/worksheets/sheet4.xml": sheet([7286, 7293, 8000], maskNet),
      }).map(([k, v]) => [k, strToU8(v)]),
    ),
  );
}
test("SEC aggregate workbook selects named fund rows and periods, keeps masked cells missing", () => {
  const rows = privateFundSeries(workbook(), cutoff);
  assert.deepEqual(rows.gross.at(-1), { date: "2025-09-30", value: 7958 });
  assert.deepEqual(rows.net.at(-1), { date: "2025-09-30", value: 7293 });
  assert.equal(rows.count.at(-1)?.value, 25155);
  assert.equal(rows.gross.length, 2);
  assert.equal(
    privateFundSeries(workbook(true), cutoff).net.at(-1)?.date,
    "2025-06-30",
  );
});
test("SEC discovery rejects external credentials and future reports, chooses newest actual linked quarter", () => {
  const path = (q: string) =>
    `/files/investment/private-funds-statistics-${q}-supporting-data.xlsx`;
  const html = [
    path("2025-q2"),
    path("2025-q3"),
    path("2027-q1"),
    `https://attacker.example${path("2026-q3")}`,
    `https://name:pass@www.sec.gov${path("2026-q2")}`,
  ]
    .map((u) => `<a href="${u}">Report</a>`)
    .join("");
  assert.equal(
    latestPrivateFundWorkbook(html, cutoff),
    `https://www.sec.gov${path("2025-q3")}`,
  );
  assert.throws(() => latestPrivateFundWorkbook("", cutoff));
});
test("private-equity collector never fills a missing latest NAV or publishes asset values as flows", async () => {
  const page = async () => ({
    text: '<a href="/files/investment/private-funds-statistics-2025-q3-supporting-data.xlsx">Report</a>',
    sha256: "a".repeat(64),
    retrievedAt: cutoff,
  });
  const signal = await collectPrivateFunds(
    page,
    async () => new Response(new Uint8Array(workbook()).buffer),
    () => cutoff,
  );
  assert.equal(signal.status, "available");
  assert.equal(signal.source.observedAt, "2025-09-30");
  assert.equal(signal.metrics[0].value, 7958);
  // An archived workbook is readable, but it cannot enter a new issue alone.
  await assert.rejects(verifySecFundReport(".",[signal],cutoff),/both originals/);
  await verifySecFundReport(".",[{...signal,status:"unavailable"}],cutoff);
  assert.ok(Object.values(signal.scores).every((v) => v === null));
  assert.equal(
    (
      await collectPrivateFunds(
        page,
        async () => new Response(new Uint8Array(workbook(true)).buffer),
        () => cutoff,
      )
    ).status,
    "unavailable",
  );
});

test("SEC chooses the current directory and rejects an old workbook behind a new quarter URL",async()=>{
  assert.equal(PRIVATE_FUNDS_PAGE,"https://www.sec.gov/data-research/investment-management-data");
  const path="/files/investment/private-funds-statistics-2026-q1";
  const report=path+".pdf",book=path+"-supporting-data.xlsx",host="https://www.sec.gov";
  const html=`<a href="${report}">Statistics</a><a href="${book}">Data</a>`;
  assert.equal(matchingFundReport(html,latestPrivateFundWorkbook(html,cutoff)),host+report);
  assert.throws(()=>matchingFundReport(html.replace(report,report.replace("q1","q2")),host+book));
  assert.throws(()=>matchingFundReport(html.replace(report,"https://example.org"+report),host+book));
  assert.throws(()=>matchingFundReport(html,host+book+"?file=test"));
  const reading=await collectPrivateFunds(async url=>{
    assert.equal(url,PRIVATE_FUNDS_PAGE);
    return {text:html,sha256:"b".repeat(64),retrievedAt:cutoff};
  },async()=>new Response(new Uint8Array(workbook()).buffer),()=>cutoff);
  assert.equal(reading.status,"unavailable");
  assert.equal(reading.failureKind,"validation");
});

test("the SEC PDF independently checks nine quarterly columns, three measures and the latest quarter",()=>{
  const periods=["2024Q1","2024Q2","2024Q3","2024Q4","2025Q1","2025Q2","2025Q3","2025Q4","2026Q1"];
  function fixture(basis:number){
    const dates=periods.map(q=>q.slice(0,4)+["","-03-31","-06-30","-09-30","-12-31"][Number(q.at(-1))]);
    return dates.map((date,i)=>({date,value:basis+i}));
  }
  const series={count:fixture(23000),gross:fixture(9200),net:fixture(7510)};
  const table=(key:keyof typeof series,title:string,stop:string)=>
    "Table "+title+"\nFund Type "+periods.join(" ")+"\nPrivate Equity Fund "+
     series[key].map(v=>v.value.toLocaleString("en-US")).join(" ")+"\nTable "+stop+": Section 4\n";
  const text="Form PF and Form ADV Data, First Calendar Quarter 2026\n"+
    table("count","1.1: Number of Funds","1.2")+
    table("gross","2.1: Aggregate Private Fund Gross Asset Value (GAV) ($ Billions)","2.2")+
    table("net","2.3: Aggregate Private Fund Net Asset Value (NAV) ($ Billions)","2.4");
  checkFundReport(text,series);
  for(const [old,next] of [["First","Fourth"],["2025Q4","2025Q3"],["23,008","23,009"],["7,511","7,512"],
    ["9,201","9,20"],["9,203 ",""],["$ Billions","$ Millions"],["Private Equity Fund","Hedge Fund"]]){
    assert.throws(()=>checkFundReport(text.replace(old,next),series));
  }
  assert.throws(()=>checkFundReport(text+text,series));
  assert.throws(()=>checkFundReport(text,{...series,count:series.count.slice(1)}));
});
