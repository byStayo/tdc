import type { JoltsLink } from "./jolts-originals.ts";
import { newYorkTimestamp } from "./time.ts";

const months = "January February March April May June July August September October November December".split(" ");
const weekdays = "Sunday Monday Tuesday Wednesday Thursday Friday Saturday".split(" ");
const two = (n: number) => String(n).padStart(2, "0");
const periodPattern = /^20\d{2}-(?:0[1-9]|1[012])$/;
export const previousJoltsPeriod = (period: string, before = 1) => {
  if (!periodPattern.test(period) || !Number.isInteger(before) || before < 0)
    throw Error("Invalid BLS reference month");
  return new Date(Date.UTC(+period.slice(0, 4), +period.slice(5) - 1 - before, 1))
    .toISOString().slice(0, 7);
};

export type JoltsSeries = { prior: number; current: number; priorRate: number; currentRate: number };
export type JoltsObservation = JoltsLink & { publishedAt: string; openings: JoltsSeries; hires: JoltsSeries };
export class JoltsDataError extends Error {}

// Convert both legacy text tables and current BLS HTML to the same table grammar.
// Leave the provisional flag, numbers, decimal points and date columns intact.
function normalize(body: string) {
  return body.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ").replace(/<[^>]*>/g, " ")
    .replace(/&(?:nbsp|#160|#x0*a0);/gi, " ")
    .replace(/&(?:n?dash|mdash|#821[12]|#x201[34]);|[–—\uFFFD]/gi, "-")
    .replace(/\s+/g, " ").trim();
}

function series(text: string, period: string, table: 1 | 2): JoltsSeries {
  const label = table === 1 ? "Job openings" : "Hires";
  const start = new RegExp("Table " + table + "\\. " + label +
    " levels and rates by industry and region, seasonally adjusted\\b", "gi");
  const matches = [...text.matchAll(start)];
  if (matches.length !== 1) throw new JoltsDataError("Ambiguous seasonally adjusted " + label);
  const section = text.slice(matches[0].index! + matches[0][0].length).trim().slice(0, 720);
  const rows = section.match(/^(.*?)\bTotal(?: nonfarm)?(?: ?\.+)? ([-\d, .]+?) (?:Industry |Total private)/i);
  if (!rows) throw new JoltsDataError("Missing national total in " + label);
  const header = rows[1].trim().replace(/\s*\( ?p ?\)/gi, "p");
  const old = header.startsWith("Levels (in thousands) Rates Industry and region ");
  let dates = header.replace(/^(?:Levels \(in thousands\) Rates Industry and region|Industry and region Levels \(in thousands\) Rates) /, "");
  if (header === dates) throw new JoltsDataError("Unverified units in " + label);
  let cells = rows[2].trim().split(" ");
  let delta: number[] | null = null;
  if (dates.includes("Change from:")) {
    const axes = dates.match(/^(.+?) Change from: (.+?) - (.+?) \1 Change from: \2 - \3$/);
    if (!axes || !axes[1].endsWith(" " + axes[2] + " " + axes[3]) || cells.length !== 12 ||
        !/^-?(?:0|[1-9]\d{0,2}(?:,\d{3})*)$/.test(cells[5]) || !/^-?\d{1,2}\.\d$/.test(cells[11]))
      throw new JoltsDataError("Unclear monthly comparison in " + label);
    dates = axes[1] + " " + axes[1];
    delta = [Number(cells[5].replaceAll(",", "")), Number(cells[11])];
    cells = [...cells.slice(0, 5), ...cells.slice(6, 11)];
  }
  const n = cells.length / 2;
  const words = dates.split(" ");
  if (!Number.isInteger(n) || n < 2 || n > 10 || words.length !== n * 4)
    throw new JoltsDataError("Misaligned dates or total in " + label);
  for (let i = 0; i < 2 * n; i++) {
    const mo = words[old ? i : 2 * i], year = words[old ? i + 2 * n : 2 * i + 1];
    const month = months.findIndex(m => mo === m || mo === m.slice(0, 3) + "." ||
      (m === "September" && mo === "Sept."));
    const position = i % n;
    const expected = previousJoltsPeriod(period, position === 0 && n > 2 ? 12 : n - 1 - position);
    if (month < 0 || (year.endsWith("p") && position !== n - 1) ||
      year.replace(/p$/, "") + "-" + two(month + 1) !== expected)
      throw new JoltsDataError("Unexpected period in " + label);
  }
  const values = cells.map((s, i) => {
    const value = Number(s.replaceAll(",", ""));
    if (i < n ? (!/^[1-9]\d{0,2}(?:,\d{3})*$/.test(s) || value > 100_000) :
      (!/^\d{1,2}\.\d$/.test(s) || !(value > 0 && value <= 100)))
      throw new JoltsDataError("Unusable value in " + label);
    return value;
  });
  if (delta && (delta[0] !== values[n - 1] - values[n - 2] ||
    Math.round(delta[1] * 10) !== Math.round(10 * (values[2 * n - 1] - values[2 * n - 2]))))
    throw new JoltsDataError("Published change differs from levels in " + label);
  return { prior: values[n - 2], current: values[n - 1],
    priorRate: values[2 * n - 2], currentRate: values[2 * n - 1] };
}

export function parseJolts(body: string, link: JoltsLink): JoltsObservation {
  const { day, period, url } = link;
  const publishedAt = newYorkTimestamp(day.replaceAll("-", "") + "T100000");
  const [year, month, date] = day.split("-");
  const stem = month + date + year;
  if (!publishedAt || !periodPattern.test(period) || period >= day.slice(0, 7)
    || !(url === "https://www.bls.gov/news.release/archives/jolts_" + stem + ".htm" ||
         url === "https://www.bls.gov/news.release/history/jolts_" + stem + ".txt"))
    throw new JoltsDataError("Contradictory index entry");
  const text = normalize(body);
  const clock = [...text.matchAll(/For release:? 10:00 a\.m\. \(?(E[SD]?T)\)? (?:Media contact: (?:\(202\) )?691-5902 )?([a-z]+, [a-z]+ \d{1,2}, ?20\d{2})/gi)];
  const printed = weekdays[new Date(day).getUTCDay()] + ", " + months[+month - 1] + " " + +date + ", " + year;
  if (clock.length !== 1 || clock[0][2].replace(/,(?=\d)/, ", ") !== printed ||
      !["ET", publishedAt.slice(11, 13) === "14" ? "EDT" : "EST"].includes(clock[0][1]))
    throw new JoltsDataError("Release clock mismatch");
  const start = clock[0].index!;
  // BLS sometimes puts the correction only in a separate box after the narrative,
  // or in individual table footnotes. Don't accept such a vintage as an original.
  const heading = text.slice(Math.max(0, start - 360), start + 4000);
  if (/\b(?:reissued|corrected|erroneous|originally published|identified errors)\b/i.test(text))
    throw new JoltsDataError("Correction or reissue notice");
  if (/Total\s*\(c\)/i.test(text) || /\b(?:reissued|correct(?:ing|ed|ion)|erroneous|errors?|originally published)\b/i.test(heading))
    throw new JoltsDataError("Correction or reissue notice");
  const titles = [...text.slice(start, start + 1100)
    .matchAll(/\bJob Openings and Labor Turnover ?(?::|-+) ?([a-z]+ 20\d{2})\b/gi)];
  if (titles.length !== 1 || titles[0][1].toUpperCase() !==
      months[+period.slice(5) - 1].toUpperCase() + " " + period.slice(0, 4))
    throw new JoltsDataError("Release title mismatch");
  const tables = text.slice(start).replace(/\s*\( ?\d ?\)/g, "").replace(/\s+/g, " ");
  return { url, period, day, publishedAt, openings: series(tables, period, 1), hires: series(tables, period, 2) };
}
