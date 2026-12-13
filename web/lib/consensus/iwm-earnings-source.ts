/** Server-side acquisition and offline replay. The only discovery source is
 * the dated SEC full-day index. No scans of the fund's entire issuer list. */
import { execFileSync } from "node:child_process";
import {earningsArchive,submissions,netIncome,digest,accession,iso,sameCik,parsed,
  type Window,type Source,type Document,type Read} from "./sec-earnings-archive.ts";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { iwmEarningsId, iwmEarningsSignal, iwmEarningsWindow, iwmIndexUrl, iwmIssuerLimit } from "./iwm-earnings-point.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { newYorkDate } from "./time.ts";
import type { Signal } from "./types.ts";

const day = 86_400_000;
const method = "iwm-filing-earnings-v1";
const sec = "https://www.sec.gov";
const seriesUrl = sec + "/cgi-bin/browse-edgar?action=getcompany&CIK=S000004344&type=NPORT-P&owner=exclude&count=40";
const filing = (cik: string, acc: string) => sec + "/Archives/edgar/data/" + cik + "/" + acc.replaceAll("-", "") + "/";
export type Holding = {name: string; cusip: string; lei: string; weight: number};
type IndexRow = {cik: string; companyName: string; formType: string; fileName: string; dateFiled: string};
type Candidate = {cik: string; holdings: Holding[]; releaseIds: string[]; reportId: string; form: string};
type Filing = {acc: string; accepted: string; filed: string; report: string; form: string; items: string; primary: string};
type Fact = {accn: string; filed: string; form: string; start: string; end: string; val: number; fy: number; fp: string};
const requireSource = (condition: unknown, reason: string) => { if (!condition) throw Error("IWM earnings: " + reason); };

// Reuse the production series, index, SEC clock, XML namespace, fund class,
// portfolio LEI and receipt checks. This adapter never invokes the flow
// collector, takes its lock or writes to its archive. All XML is inert input.
const flowModule = fileURLToPath(new URL("../../scripts/collect-sec-etf-flows.py", import.meta.url));
const adapter = String.raw`
import sys,json,runpy,re,base64,xml.etree.ElementTree as ET
from pathlib import Path
m=runpy.run_path(sys.argv[1])
op=sys.argv[2]
p=json.load(sys.stdin)
if op=="select":
    entries=m["listed_series"](p["listing"].encode(),m["FUNDS"]["IWM"])
    acc,(end,accepted,filed)=m["select_latest"](p["submissions"],m["FUNDS"]["IWM"],entries)
    print(json.dumps(dict(accession=acc,periodEnd=end.isoformat(),acceptedAt=m["utc"](accepted),filed=filed.isoformat())))
elif op=="existing":
    folder=Path(p["path"])
    if not folder.exists():
        print("null")
    else:
        saved=m["read_receipt"](folder,"IWM")
        print(json.dumps(dict(receipt=saved,index=base64.b64encode(m["protected"](folder/"index.html",175000)).decode(),
             xml=base64.b64encode(m["protected"](folder/"filing.xml",8000000)).decode())))
elif op=="portfolio":
    raw=base64.b64decode(p["xml"],validate=True)
    row=m["parse_flow"](raw,base64.b64decode(p["index"],validate=True),"IWM",p["accession"],p["at"])
    ns=m["NS"]
    parent=m["one"](ET.fromstring(raw),"formData/invstOrSecs")
    members=[]
    for r in parent.findall(ns+"invstOrSec"):
        if r.findtext(ns+"assetCat")!="EC" or r.findtext(ns+"payoffProfile")!="Long": continue
        cusip=r.findtext(ns+"cusip","")
        isin=r.findall(ns+"identifiers/"+ns+"isin")
        if not re.fullmatch(r"[A-Z0-9]{8}[0-9]",cusip) or len(isin)!=1: continue
        if not re.fullmatch(r"[A-Z]{2}"+cusip+r"[0-9]",isin[0].get("value","")): continue
        members.append(dict(name=m["value"](r,"name"),lei=m["value"](r,"lei"),cusip=cusip,weight=float(m["value"](r,"pctVal"))))
    print(json.dumps(dict(receipt=row,members=members)))
elif op=="cover":
    from html.parser import HTMLParser
    class Text(HTMLParser):
        def __init__(self):
            super().__init__()
            self.parts=[]
            self.inert=0
        def handle_starttag(self,tag,attributes):
            if tag in ("script","style","template","noscript"): self.inert+=1
        def handle_endtag(self,tag):
            if tag in ("script","style","template","noscript"): self.inert-=1
        def handle_data(self,data):
            if not self.inert:self.parts.append(data)
    form=Text()
    form.feed(base64.b64decode(p["html"],validate=True).decode("utf-8"))
    form.close()
    text=" ".join(" ".join(form.parts).split())
    match=re.findall(r"\(Name of Issuer\) Common Stock \(Title of Class of Securities\) ([A-Z0-9]{8}[0-9]) \(CUSIP Number\)",text,re.I)
    print(json.dumps(dict(cusip=match[0] if not form.inert and len(match)==1 and
        text.count("(Title of Class of Securities)")==1 and "SCHEDULE 13G" in text else "")))
elif op=="identity":
    raw=base64.b64decode(p["xml"],validate=True)
    if b"<!DOCTYPE" in raw.upper() or b"<!ENTITY" in raw.upper(): raise ValueError("Unexpected Schedule 13G declaration")
    doc=ET.fromstring(raw)
    if doc.tag!="{http://www.sec.gov/edgar/schedule13g}edgarSubmission": raise ValueError("Unexpected Schedule 13G schema")
    def unique(*paths):
        nodes=[e for path in paths for e in doc.findall("/".join("{http://www.sec.gov/edgar/schedule13g}"+s for s in path.split("/")))]
        return (nodes[0].text or "").strip() if len(nodes)==1 else ""
    prefix="formData/coverPageHeader/issuerInfo/"
    # X01 used one issuerCusip. X02 accepts a list. Require one exact class
    # across both representations, including on an amended Schedule 13G.
    # X02 can contain trailing empty placeholders. Only a single populated
    # field and separate confirmation on the rendered cover can resolve these.
    ns="{http://www.sec.gov/edgar/schedule13g}"
    find=lambda path:doc.findall("/".join(ns+s for s in (prefix+path).split("/")))
    slots=find("issuerCusips/issuerCusipNumber")
    candidate=""
    if not find("issuerCusip") and len(find("issuerCusips"))==1 and 1<len(slots)<=20 and \
          all(not len(n) and not n.attrib for n in slots) and all(not (n.text or "").strip() for n in slots[1:]):
        candidate=(slots[0].text or "").strip()
    print(json.dumps(dict(cik=unique(prefix+"issuerCik"),form=unique("headerData/submissionType"),
        cusip=unique(prefix+"issuerCusip",prefix+"issuerCusips/issuerCusipNumber"),candidate=candidate)))
`;
// One publication can check the same evidence several times. Reopen and
// rehash every original, then reuse only byte-identical parser inputs. Never
// memoize an on-disk lookup or any verification of a delivery timestamp.
const parsedXml = new Map<string, string>();
function parseXml(op: string, payload: object) {
  const input = JSON.stringify(payload);
  const key = op === "existing" ? null : op + digest(input);
  const cached = key && parsedXml.get(key);
  if (cached) return JSON.parse(cached);
  const result = execFileSync("python3", ["-B", "-c", adapter, flowModule, op], {
    input, encoding: "utf8", timeout: 90_000, maxBuffer: 12_000_000,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const value = JSON.parse(result);
  if (key) {
    if (parsedXml.size >= iwmIssuerLimit + 2) parsedXml.delete(parsedXml.keys().next().value!);
    parsedXml.set(key, result);
  }
  return value;
}

async function priorOriginals(root: string, acc: string): Promise<Map<string, Document>> {
  const result = new Map<string, Document>();
  const dir = join(root, ".consensus", "private-sec-etf-flows");
  const path = join(dir, "v1", "IWM", acc);
  for (const part of [dir, join(dir, "v1"), join(dir, "v1", "IWM"), path]) {
    try { requireSource((await lstat(part)).isDirectory(), "invalid SEC archive directory"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return result; throw error; }
  }
  const {receipt, xml, index} = parseXml("existing", {path});
  const receivedAt = new Date(receipt.verifiedAt).toISOString();
  for (const [url, raw, hash] of [[receipt.originalUrl, xml, receipt.xmlSha256], [receipt.indexUrl, index, receipt.indexSha256]]) {
    const body = Buffer.from(raw, "base64");
    requireSource(hash === digest(body), "retained N-PORT changed");
    result.set(url, {url, body, sha256: hash, size: body.length, receivedAt, modifiedAt: null});
  }
  return result;
}

export async function portfolio(read: Read, window: Window, root?: string) {
  const catalog = await read(submissions("1100663"), 6_000_000);
  const listing = await read(seriesUrl, 300_000);
  const selected = parseXml("select", {submissions: parsed(catalog), listing: listing.body.toString("utf8")});
  const acc: string = selected.accession;
  const at = new Date(selected.acceptedAt).toISOString();
  requireSource(accession.test(acc) && at < window.prior.openAt && selected.filed < window.prior.session &&
    selected.periodEnd < selected.filed && Date.parse(window.prior.session) - Date.parse(selected.periodEnd) <= 155 * day,
    "latest fund report was unavailable before the session or too old");
  const cache = root ? await priorOriginals(root, acc) : new Map<string, Document>();
  const base = filing("1100663", acc), indexUrl = base + acc + "-index.htm", xmlUrl = base + "primary_doc.xml";
  const index = await read(indexUrl, 175_000, cache.get(indexUrl));
  const xml = await read(xmlUrl, 8_000_000, cache.get(xmlUrl));
  requireSource([catalog, listing, index, xml].every(d => d.receivedAt >= at && newYorkDate(d.receivedAt) >= selected.filed),
    "fund report delivered before it was public");
  const {receipt, members}: {receipt: Record<string, string>; members: Holding[]} = parseXml("portfolio", {
    accession: acc, index: index.body.toString("base64"), xml: xml.body.toString("base64"), at: xml.receivedAt,
  });
  requireSource(Object.entries(selected).every(([k,v]) => receipt[k] === v) && receipt.originalUrl === xmlUrl &&
    receipt.indexUrl === indexUrl && receipt.xmlSha256 === xml.sha256 && receipt.indexSha256 === index.sha256 &&
    members.length >= 1500 && members.length <= 3000 && members.every(m => m.weight > 0 && m.weight < 100 && m.name) &&
    new Set(members.map(m => m.cusip)).size === members.length, "unexpected or incomplete IWM portfolio");
  return {holdingsDate: receipt.periodEnd, members};
}

// Names only shortlist requests. A CIK and class identifier from the same
// native filing must subsequently match before an issuer can contribute.
const key = (s: string) => s.toLowerCase().replace(/\s*\/[a-z]{2}\/?$/, "").replaceAll("&", " and ")
  .split(/[^a-z0-9]+/).filter(t => t && !["the","co","company","corp","corporation","inc","plc","limited","ltd","llc"].includes(t)).join("");

export function shortlist(rows: IndexRow[], prior: string, members: Holding[], mode: "earnings-release" | "statements" = "earnings-release") {
  requireSource(Array.isArray(rows) && rows.length > 0 && rows.length < 80_000, "invalid daily SEC index");
  const names = new Map<string, Holding[]>();
  for (const m of members) {
    const k = key(m.name);
    if (k) names.set(k, [...names.get(k) ?? [], m]);
  }
  const groups = new Map<string, IndexRow[]>();
  const dayKey = prior.replaceAll("-", "");
  let onDay = 0;
  for (const row of rows) {
    requireSource(typeof row.cik === "string" && /^[1-9]\d{0,9}$/.test(row.cik) && typeof row.companyName === "string" &&
      typeof row.formType === "string" && /^\d{8}$/.test(row.dateFiled) && row.dateFiled <= dayKey &&
      typeof row.fileName === "string" && row.fileName.startsWith("edgar/data/" + row.cik + "/") &&
      /^edgar\/data\/\d+\/\d{10}-\d\d-\d{6}\.txt$/.test(row.fileName), "malformed SEC index row");
    if (row.dateFiled !== dayKey) continue;
    onDay++;
    if (/^(8-K|10-Q|10-K)(\/A)?$/.test(row.formType)) groups.set(row.cik, [...groups.get(row.cik) ?? [], row]);
  }
  requireSource(onDay > 0, "no current-day filings in daily index");
  const candidates: Candidate[] = [];
  const id = (r: IndexRow) => r.fileName.slice(-24, -4);
  for (const [cik, group] of groups) {
    const reports = group.filter(r => r.formType === "10-Q" || r.formType === "10-K");
    const releaseIds = group.filter(r => r.formType === "8-K").map(id).sort();
    if (reports.length !== 1 || (mode === "earnings-release" && !releaseIds.length) ||
        group.some(r => r.formType.endsWith("/A"))) continue;
    const k = key(reports[0].companyName), holdings = names.get(k);
    if (!holdings || group.some(r => key(r.companyName) !== k)) continue;
    requireSource(new Set(group.map(id)).size === group.length, "duplicate SEC filing accession");
    candidates.push({cik, holdings, releaseIds, reportId: id(reports[0]), form: reports[0].formType});
  }
  const weight = (c: Candidate) => c.holdings.reduce((total,m) => total + m.weight, 0);
  return candidates.sort((a,b) => weight(b) - weight(a) || Number(a.cik) - Number(b.cik));
}

function matchPair(doc: Document, c: Candidate, window: Window, published: string) {
  const {cik, filings} = parsed(doc);
  const r = filings?.recent;
  const keys = ["form","accessionNumber","filingDate","reportDate","acceptanceDateTime","items","primaryDocument"];
  requireSource(sameCik(cik, c.cik) && r?.form?.length && r.form.length < 20_000 &&
    keys.every(k => Array.isArray(r[k]) && r[k].length === r.form.length), "inconsistent issuer catalogue");
  const rows: Filing[] = [];
  for (let i = 0; i < r.form.length; i++) {
    const form: string = r.form[i], filed: string = r.filingDate[i];
    if (!/^(?:8-K|10-Q|10-K|SCHEDULE 13G)(?:\/A)?$/.test(form)) continue;
    // Some issuers' recent tables reach back to the early electronic
    // archive, before uniform acceptance timestamps were available.
    if (iso(filed) && Date.parse(window.prior.session) - Date.parse(filed) > 365 * day) continue;
    const accepted = r.acceptanceDateTime[i], acc = r.accessionNumber[i], report = r.reportDate[i];
    requireSource(iso(filed) && accession.test(acc) && rangeInstant(accepted) && accepted <= doc.receivedAt &&
      newYorkDate(accepted) <= filed && typeof r.items[i] === "string" &&
      typeof r.primaryDocument[i] === "string", "invalid SEC submission metadata");
    rows.push({form, filed, accepted, acc, report, items: r.items[i], primary: r.primaryDocument[i]});
  }
  const {session, openAt} = window.prior;
  const sameDay = rows.filter(r => r.filed === session && /^(8-K|10-[QK])/.test(r.form));
  const reports = sameDay.filter(r => r.form === "10-Q" || r.form === "10-K");
  const releases = sameDay.filter(r => r.form === "8-K");
  const results = releases.filter(r => r.items.split(/[,\s]+/).includes("2.02"));
  if (reports.length !== 1 || reports[0].acc !== c.reportId || reports[0].form !== c.form ||
      !isDeepStrictEqual(releases.map(r => r.acc).sort(), c.releaseIds) || results.length !== 1) return null;
  const report = reports[0], release = results[0];
  // Both records must first appear after the previous opening. A filing
  // which merely republishes yesterday's release is ineligible.
  if (release.report !== session || !iso(report.report) || report.report >= session ||
      Date.parse(session) - Date.parse(report.report) > 100 * day ||
      [report, release].some(r => r.accepted <= openAt || r.accepted > published || newYorkDate(r.accepted) !== session) ||
      rows.some(r => r.acc !== report.acc && /^10-[QK]/.test(r.form) && r.report === report.report) ||
      rows.some(r => r.acc !== release.acc && /^8-K/.test(r.form) && r.items.split(/[,\s]+/).includes("2.02") &&
        r.filed >= report.report && r.filed <= session)) return null;
  const ids = rows.filter(r => r.form.startsWith("SCHEDULE 13G") && r.filed < session && r.accepted < openAt &&
    Date.parse(session) - Date.parse(r.filed) <= 365 * day).sort((a,b) => b.accepted.localeCompare(a.accepted));
  const identity = ids[0];
  if (!identity || ids[1]?.accepted === identity.accepted ||
      !/^(?:xslSCHEDULE_13G_X\d+\/)?primary_doc\.xml$/.test(identity.primary)) return null;
  return {report, identity};
}

function reportingQuarter(doc: Document, cik: string, report: Filing) {
  const concept = parsed(doc);
  requireSource(sameCik(concept.cik, cik) && concept.taxonomy === "us-gaap" &&
    concept.tag === "NetIncomeLoss" && concept.units && doc.receivedAt >= report.accepted, "wrong SEC income series");
  const facts: Fact[] = concept.units.USD;
  if (!Array.isArray(facts)) return null;
  const duration = (f: Fact) => (Date.parse(f.end) - Date.parse(f.start)) / day + 1;
  const current = facts.filter(f => f.accn === report.acc && f.form === report.form && f.filed === report.filed &&
    iso(f.start) && iso(f.end) && f.end <= report.report && duration(f) >= 89 && duration(f) <= 92 &&
    (report.form === "10-Q" ? ["Q1","Q2","Q3"].includes(f.fp) : f.fp === "FY"));
  const recent = current.filter(f => f.end === report.report);
  const annual = (a: string,b: string) => [364,365,366].includes((Date.parse(a) - Date.parse(b)) / day);
  if (recent.length !== 1) return null;
  const latest = recent[0];
  const prior = current.filter(f => annual(latest.end,f.end) && annual(latest.start,f.start));
  if (prior.length !== 1 || !Number.isSafeInteger(latest.fy) || latest.fy !== prior[0].fy ||
      latest.fp !== prior[0].fp || Math.abs(duration(latest) - duration(prior[0])) > 1 ||
      ![latest.val, prior[0].val].every(Number.isSafeInteger)) return null;
  return Math.sign(latest.val - prior[0].val);
}

async function reportFor(c: Candidate, read: Read, window: Window, indexAt: string) {
  const pair = matchPair(await read(submissions(c.cik), 2_000_000), c, window, indexAt);
  if (!pair) return null;
  const {identity, report} = pair;
  const holding = await matchIwmClass(c, read, identity);
  if (!holding) return null;
  const direction = reportingQuarter(await read(netIncome(c.cik), 1_500_000), c.cik, report);
  return direction === null ? null : {holding, direction};
}

export async function matchIwmClass(c: Candidate, read: Read, identity: Pick<Filing, "acc" | "accepted" | "form">,
  confirmX02 = false) {
  const xml = await read(filing(c.cik, identity.acc) + "primary_doc.xml", 500_000);
  const match = parseXml("identity", {xml: xml.body.toString("base64")});
  requireSource(xml.receivedAt >= identity.accepted && match.form === identity.form &&
    match.cik === c.cik.padStart(10,"0"), "issuer identity differs from schedule");
  if (confirmX02 && !match.cusip && /^[A-Z0-9]{8}[0-9]$/.test(match.candidate)) {
    const candidate = c.holdings.find(h => h.cusip === match.candidate);
    if (!candidate) return;
    const form = await read(filing(c.cik,identity.acc) + "xslSCHEDULE_13G_X02/primary_doc.xml",500_000);
    const cover = parseXml("cover",{html:form.body.toString("base64")});
    if (form.receivedAt >= identity.accepted && cover.cusip === candidate.cusip) return candidate;
    return;
  }
  return c.holdings.find(h => h.cusip === match.cusip);
}

/** Only the shortlist is limited. Screening order is fixed by the filed
 * weights before observing any quarterly result. No replacement if omitted. */
async function derive(read: Read, window: Window, root?: string) {
  const date = window.prior.session;
  const index = await read(iwmIndexUrl(date), 12_000_000);
  const indexAt = index.modifiedAt;
  if (!rangeInstant(indexAt) || indexAt < window.indexAfter || indexAt > index.receivedAt)
    throw Error("IWM earnings: missing or late SEC daily release clock");
  const {members, holdingsDate} = await portfolio(read, window, root);
  const eligible = shortlist(parsed(index), date, members);
  const candidates = eligible.slice(0, iwmIssuerLimit);
  const seen = new Set<string>();
  let higher = 0, lower = 0, unchanged = 0, weight = 0;
  for (const c of candidates) {
    const sample = await reportFor(c, read, window, indexAt);
    if (!sample) continue;
    const {holding, direction} = sample;
    const id = /^[A-Z0-9]{20}$/.test(holding.lei) ? holding.lei : holding.cusip;
    requireSource(!seen.has(id), "ambiguous duplicate reporter");
    seen.add(id);
    weight += holding.weight;
    if (direction > 0) higher++;
    else if (direction < 0) lower++;
    else unchanged++;
  }
  return {date, holdingsDate, indexAt, holdings: members.length, screened: candidates.length, candidates: eligible.length,
    higher, lower, unchanged, weight: Number(weight.toFixed(6))};
}

function output(source: Source, stats: Awaited<ReturnType<typeof derive>>) {
  const hash = digest(JSON.stringify(source));
  const receivedAt = source.documents.map(d => d.receivedAt).sort().at(-1)!;
  const verified = stats.higher + stats.lower + stats.unchanged;
  const signals = verified ? [iwmEarningsSignal({...stats, receivedAt}, hash)] : [];
  return {
    signals,
    summary: {status: verified ? "verified" : "no-comparable-reports", prior: source.prior, target: source.target,
      holdingsDate: stats.holdingsDate, identifiedHoldings: stats.holdings, candidates: stats.candidates,
      screened: stats.screened, verified, receivedAt, documents: source.documents.length},
  };
}
const archive = earningsArchive({area:"private-iwm-filing-earnings",method,min:5,max:5+3*iwmIssuerLimit,derive,output});
export const prepareIwmEarnings = archive.prepare;

/** Purely local. Never substitute a later preparation for a missing cutoff. */
export async function loadIwmEarnings(root: string, cutoff: string): Promise<Signal[]> {
  const window = iwmEarningsWindow(cutoff);
  if (!window) return [];
  return (await archive.replay(root, window, cutoff))?.signals ?? [];
}

export async function verifyIwmEarningsOriginals(root: string, signals: Signal[], cutoff: string): Promise<void> {
  const rows = signals.filter(row => row.id === iwmEarningsId);
  if (rows.length && (rows.length !== 1 || !isDeepStrictEqual(rows, await loadIwmEarnings(root, cutoff))))
    throw Error("IWM earnings require the matching original SEC portfolio, filings and quarterly facts");
}
