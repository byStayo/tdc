import { isDeepStrictEqual } from "node:util";
import { reportFrequency, shorterReportPair, twiceWeekly } from "./cftc-cadence.ts";
import { publicDate } from "../public-normalization.ts";
import { originalInstant } from "./public-original-receipt.ts";
import { termNames, reconcileAccounts } from "./futures-accounts.ts";
import { asBps } from "./futures-evidence.ts";
import { newYorkDate } from "./time.ts";

export const futuresMarkets = [
  { code: "13874A", symbol: "SPY", label: "S&P 500 E-mini" },
  { code: "209742", symbol: "QQQ", label: "Nasdaq-100 E-mini" },
  { code: "239742", symbol: "IWM", label: "Russell 2000 E-mini" },
  { code: "124603", symbol: "DIA", label: "Dow E-mini" },
  { code: "020601", symbol: "TLT", label: "Treasury bond" },
  { code: "043602", symbol: "TLT", label: "10-year Treasury note" },
] as const;
export const volatilityContract = "1170E1";
const columns = [
  "dealer_positions_long_all", "dealer_positions_short_all", "dealer_positions_spread_all",
  "asset_mgr_positions_long", "asset_mgr_positions_short", "asset_mgr_positions_spread",
  "lev_money_positions_long", "lev_money_positions_short", "lev_money_positions_spread",
  "other_rept_positions_long", "other_rept_positions_short", "other_rept_positions_spread",
  "nonrept_positions_long_all", "nonrept_positions_short_all",
];
const changes = columns.map(key => "change_in_" + key.replace("_positions_", "_"));
const fields = ["cftc_contract_market_code", "report_date_as_yyyy_mm_dd", "market_and_exchange_names",
  "contract_units", "open_interest_all", "futonly_or_combined"];
const extra = ["id", ":created_at", ":updated_at", ...columns, ...changes, "change_in_open_interest_all",
  "tot_rept_positions_long_all", "tot_rept_positions_short"];

export function optionsTableURL(full: boolean) {
  const url = new URL("https://publicreporting.cftc.gov/resource/udgc-27he.json");
  const codes: string[] = futuresMarkets.map(m => m.code);
  if (full) codes.push(volatilityContract);
  url.searchParams.set("$where", "cftc_contract_market_code in (" + codes.map(c => "'" + c + "'").join(",") + ")");
  url.searchParams.set("$select", (full ? [...fields, ...extra] : fields).join(","));
  url.searchParams.set("$order", "report_date_as_yyyy_mm_dd DESC,cftc_contract_market_code,futonly_or_combined");
  url.searchParams.set("$limit", full ? "56" : "120");
  return url.href;
}

export type GroupPair = { previous: number[]; current: number[] };
export type AccountPairs = { options: GroupPair; volatilityNetBps?: GroupPair };
export type AccountDocuments = { futures: string; combined: string };
type Group = Record<string, unknown>;
const dateLabel = (day: string) => new Date(day + "T12:00:00Z").toLocaleDateString("en-US",
  { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

export function contractTerms(code: string) {
  if (code === volatilityContract) return ["VIX FUTURES - CBOE FUTURES EXCHANGE", "($1000 X INDEX)"] as const;
  if (code === "043602") return ["UST 10Y NOTE - CHICAGO BOARD OF TRADE", termNames.TLT[1]] as const;
  const contract = futuresMarkets.find(m => m.code === code);
  if (!contract) throw Error("Unknown financial futures contract");
  return termNames[contract.symbol];
}

function integer(v: unknown, signed = false) {
  if (typeof v !== "string" || !/^(?:0|-?[1-9]\d{0,9})$/.test(v) || (!signed && v.startsWith("-")))
    throw Error("Invalid reported position");
  return Number(v);
}
function printed(v: string) {
  if (!/^-?(?:0|[1-9]\d{0,2}(?:,\d{3})*)$/.test(v)) throw Error("Invalid printed position");
  return integer(v.replaceAll(",", ""), true);
}

function reportBlock(text: string, code: string, day: string, combined: boolean) {
  const type = combined ? "Options and Futures Combined" : "Futures Only";
  const blocks = text.replaceAll("\r\n", "\n").split("Traders in Financial Futures - " + type + " Positions as of ")
    .slice(1).filter(block => block.includes("CFTC Code #" + code));
  if (blocks.length !== 1) throw Error("Missing or ambiguous financial futures report");
  const [header, section, extra] = blocks[0].split("CFTC Code #");
  if (header.split("\n", 1)[0].trim() !== dateLabel(day) || !section || extra !== undefined ||
      header.trim().split("\n").at(-1)!.replace(/\s+/g, " ").trim() !== contractTerms(code).join(" "))
    throw Error("Incorrect printed contract, date or units");
  const match = /^([0-9A-Z]{6}) +Open Interest is +([\d,]+) *\nPositions *\n([^\n]+)\n\s*Changes from: +([A-Za-z]+ \d{1,2}, \d{4}) +Total Change is: +(-?[\d,]+) *\n([^\n]+)\n/.exec(section);
  if (!match || match[1] !== code) throw Error("Incomplete positions or changes");
  return { total: printed(match[2]), values: match[3].trim().split(/\s+/).map(printed),
    previous: match[4], delta: printed(match[5]), changes: match[6].trim().split(/\s+/).map(printed) };
}

export function accountDelivery(raw: Group, code: string, date: string, combined: boolean, received: string) {
  const [title, units] = contractTerms(code);
  const created = raw[":created_at"], updated = raw[":updated_at"];
  if (!originalInstant(received) || !originalInstant(created) || !originalInstant(updated) ||
      updated < created || updated > received || newYorkDate(created) < date || publicDate(date) !== date ||
      raw.id !== date.replaceAll("-", "").slice(2) + code + (combined ? "C" : "F") ||
      raw.futonly_or_combined !== (combined ? "Combined" : "FutOnly") ||
      raw.cftc_contract_market_code !== code || raw.market_and_exchange_names !== title ||
      raw.contract_units !== units || raw.report_date_as_yyyy_mm_dd !== date + "T00:00:00.000")
    throw Error("Unexpected positions table identity, units or publication clock");
  const total = integer(raw.open_interest_all);
  const values = columns.map(k => integer(raw[k]));
  if (!total || values.some(v => v > total) || integer(raw.tot_rept_positions_long_all) + values[12] !== total ||
      integer(raw.tot_rept_positions_short) + values[13] !== total)
    throw Error("Reported and nonreportable positions disagree with total interest");
  // Futures counts must balance exactly. Combined figures are displayed in whole
  // equivalents. Allow at most one unit of imbalance per side and compare every
  // published field exactly between the two source formats below.
  if (combined) {
    for (const side of [0, 1]) {
      const count = values.reduce((sum, x, i) => sum + (i % 3 === side || i % 3 === 2 ? x : 0), 0);
      if (Math.abs(count - total) > 1) throw Error("Combined positions do not reconcile");
    }
  } else reconcileAccounts(total, values);
  const net = [0, 3, 6, 9, 12].map(i => values[i] - values[i + 1]);
  return { created, updated, total, values, net, delta: integer(raw.change_in_open_interest_all, true),
    changes: changes.map(k => integer(raw[k], true)) };
}

function checkedPair(table: Group[], code: string, dates: string[], docs: AccountDocuments[], received: string, combined: boolean) {
  const selected = table.filter(r => r.cftc_contract_market_code === code);
  if (selected.some(r => typeof r.report_date_as_yyyy_mm_dd !== "string" ||
      r.report_date_as_yyyy_mm_dd.slice(0,10) > dates[1])) throw Error("A newer position was omitted");
  const pair = dates.map((date, i) => {
    const records = selected.filter(r => r.report_date_as_yyyy_mm_dd === date + "T00:00:00.000");
    const matches = records.filter(r => r.futonly_or_combined === (combined ? "Combined" : "FutOnly"));
    if (records.length !== 2 || matches.length !== 1) throw Error("Incomplete positions comparison");
    const row = accountDelivery(matches[0], code, date, combined, received);
    const paper = reportBlock(combined ? docs[i].combined : docs[i].futures, code, date, combined);
    if (row.total !== paper.total || row.delta !== paper.delta || !isDeepStrictEqual(row.values, paper.values) ||
        !isDeepStrictEqual(row.changes, paper.changes) || (i === 1 && paper.previous !== dateLabel(dates[0])))
      throw Error("Printed and electronic positions or changes disagree");
    return row;
  });
  const [prior, current] = pair;
  if ((shorterReportPair(dates[0], dates[1]) &&
        reportFrequency(dates[0], dates[1], prior.created, current.created) !== twiceWeekly) ||
      current.created <= prior.created || current.total - prior.total !== current.delta ||
      current.values.some((v,i) => Math.abs(v - prior.values[i] - current.changes[i]) > (combined ? 1 : 0)))
    throw Error("Successive positions or changes disagree");
  return pair;
}

function pair([previous, current]: number[][]): GroupPair { return { previous, current }; }

// Subtract signed net positions, never gross long and short exposures in
// isolation. A spread offsets within each group. This is a difference between
// reports and can reflect changing option deltas, hedges and classifications.
export function positionDifferences(raw: unknown, dates: string[], docs: AccountDocuments[], received: string) {
  if (!Array.isArray(raw) || raw.length < 24 || raw.length > 56 ||
      raw.some(r => !r || typeof r !== "object" || Array.isArray(r)) ||
      dates.length !== 2 || docs.length !== 2 ||
      (!shorterReportPair(dates[0], dates[1]) && Date.parse(dates[1]) - Date.parse(dates[0]) !== 604800000))
    throw Error("Invalid weekly positions panel");
  const result = new Map<string, AccountPairs>();
  for (const {code} of futuresMarkets) {
    const futures = checkedPair(raw, code, dates, docs, received, false);
    const combined = checkedPair(raw, code, dates, docs, received, true);
    const options = pair(combined.map((row,i) => {
      if (row.total < futures[i].total) throw Error("Negative options contribution");
      return row.net.map((value,j) => value - futures[i].net[j]);
    }));
    result.set(code, { options });
  }
  // Use the futures-only volatility contract as a separate benchmark. A
  // missing volatility row never replaces or invalidates an equity market.
  if (raw.some(r => r.cftc_contract_market_code === volatilityContract)) {
    const vx = checkedPair(raw, volatilityContract, dates, docs, received, false);
    result.get("13874A")!.volatilityNetBps = pair(vx.map(row => row.net.map(n => asBps(100 * n / row.total))));
  }
  return result;
}

const exact = (data: object, fields: string[]) =>
  !!data && !Array.isArray(data) && isDeepStrictEqual(Object.keys(data).sort(), fields.sort());

export function validateAccountPairs(value: AccountPairs, code: string, contribution: number[]) {
  const volatility = value?.volatilityNetBps !== undefined;
  if (!exact(value, volatility ? ["options", "volatilityNetBps"] : ["options"]) ||
      (volatility && code !== "13874A") || contribution.length !== 2)
    throw Error("Invalid positioning breakdown scope");
  function validate(pair: GroupPair, vix: boolean) {
    if (!exact(pair, ["current", "previous"])) throw Error("Incomplete group comparison");
    for (const [i, values] of [pair.previous, pair.current].entries()) {
      // Each net contribution is bounded by option open interest. Tiny
      // imbalances can result from the separately displayed whole numbers.
      const max = vix ? 10000 : contribution[i] + 1;
      if (!Array.isArray(values) || values.length !== 5 || !Number.isSafeInteger(max) ||
          Array.from(values).some(v => !Number.isSafeInteger(v) || Math.abs(v) > max) ||
          Math.abs(values.reduce((a,b) => a + b, 0)) > 2)
        throw Error("Unbalanced or invalid CFTC group values");
    }
  }
  validate(value.options, false);
  if (volatility) validate(value.volatilityNetBps!, true);
}
