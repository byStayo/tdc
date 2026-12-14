import { instrumentReport } from "./instrument-reports.ts";

export function shareKey(path: string) {
  const url = new URL(path, "https://thedailyconsensus.com");
  if (url.pathname === "/research-desk") return instrumentReport(url.searchParams.get("report"))?.symbol ?? "research-desk";
  return url.pathname.split("/").at(-1) || "morning";
}

const pages = new Map<string, [string, string]>([
  ["morning", ["Market research", "The morning briefing."]],
  ["research-desk", ["Research desk", "The market brief and five ETF reports."]],
  ["research", ["Historical research", "The research archive."]],
  ["roadmap", ["Research roadmap", "Which signals count toward a forecast?"]],
  ["methodology", ["Methodology", "Every signal has a source."]],
  ["community", ["Community research", "Market conversation."]],
  ["review", ["Community research", "Help us read market language."]],
  ["connections", ["Published evidence", "The connection report."]],
]);

export function publicationCard(key: string) {
  const fund = instrumentReport(key);
  if (fund) return { label: "Research desk · ETF report", title: fund.symbol + " · " + fund.name };
  const entry = pages.get(key);
  return entry ? { label: entry[0], title: entry[1] } : null;
}
