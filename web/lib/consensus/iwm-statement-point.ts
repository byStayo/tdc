import { publicDate } from "../public-normalization.ts";
import { iwmEarningsWindow, iwmIndexUrl, iwmIssuerLimit } from "./iwm-earnings-point.ts";
import { minimumFilers, type ListedIncomeSummary } from "./listed-income-point.ts";
import { rangeInstant } from "./regular-session-range.ts";
import type { Signal, Snapshot } from "./types.ts";

export const iwmStatementId = "sec-iwm-statutory-income";
type Summary = ListedIncomeSummary & {holdingsDate: string; weight: number};

export function iwmStatementSignal(stats: Summary, sha256: string): Signal {
  const {date, holdingsDate, indexAt, receivedAt, screened, candidates,
    higher, lower, unchanged, quarterly, annual, weight} = stats;
  const n = higher + lower + unchanged, window = iwmEarningsWindow(receivedAt);
  if (!window || window.prior.session !== date || !rangeInstant(indexAt) || indexAt < window.indexAfter ||
      indexAt > receivedAt || !holdingsDate || publicDate(holdingsDate) !== holdingsDate || holdingsDate >= date ||
      Date.parse(date) - Date.parse(holdingsDate) > 155 * 86_400_000 ||
      ![screened,candidates,higher,lower,unchanged,quarterly,annual].every(v => Number.isSafeInteger(v) && v >= 0) ||
      candidates > 3_000 || screened !== Math.min(iwmIssuerLimit, candidates) ||
      n < minimumFilers || n > screened || n !== quarterly + annual ||
      !(weight > 0 && weight <= 100) || weight !== Number(weight.toFixed(6)) ||
      !/^[0-9a-f]{64}$/.test(sha256) || /^0+$/.test(sha256)) throw Error("Invalid IWM statutory comparison");
  const count = (label: string, value: number) => ({ label, value, unit: "companies", date });
  return {
    id: iwmStatementId, family: "earnings", instruments: ["IWM"], directionalInstruments: [],
    title: "IWM · Net income in new filings", shortLabel: "Holdings’ net income", status: "available",
    summary: "Among " + n + " matched IWM companies, " + higher + " reported higher net income, " +
      lower + " reported lower income and " + unchanged + " reported no change from a year earlier.",
    methodology: "Check up to " + iwmIssuerLimit + " reporters in portfolio weight order. Match the share class to the filed IWM portfolio. " +
      "Use the year-over-year figures in each original SEC filing accepted after the US open. Count each company once. " +
      "The comparison includes " + quarterly + " quarterly and " + annual + " full-year reports.",
    limitation: "The matched shares represented " + weight + "% of the reported portfolio on " + holdingsDate +
      ". The filing can follow an earlier announcement. These profit changes do not measure surprises or total fund earnings.",
    source: {
      name: "SEC EDGAR · IWM company statements", url: iwmIndexUrl(date),
      observedAt: date, releasedAt: indexAt, retrievedAt: receivedAt, sha256,
      frequency: "filing days with three or more comparable IWM companies",
      attribution: "The Daily Consensus calculations from iShares Trust Form N-PORT, Schedule 13G, SEC issuer submissions and US GAAP XBRL facts.",
      usage: "The release time belongs to the nightly SEC index. The publisher checks each statement’s acceptance time separately.",
    },
    metrics: [count("Higher net income", higher), count("Lower net income", lower), count("Unchanged net income", unchanged),
      count("Quarterly reports", quarterly), count("Annual reports", annual),
      count("Filing candidates", candidates), count("Companies checked", screened),
      { label: "Verified reporters’ portfolio weight", unit: "%", date: holdingsDate, value: weight }],
    series: [{date, value: higher - lower}], unit: "companies", staleAfterDays: 5,
    scores: {daily: null, weekly: null, monthly: null},
  };
}

export function iwmStatementInput(snapshot: Snapshot, prior: string, open: string) {
  const {cutoff, issuedAt, signals} = snapshot;
  const window = iwmEarningsWindow(cutoff);
  if (snapshot.schemaVersion !== 1 || snapshot.origin !== "prospective" || !window ||
      window.target.openAt !== open || window.prior.session !== prior ||
      !rangeInstant(issuedAt) || issuedAt < cutoff || issuedAt >= open) return null;
  const matches = signals.filter(s => s.id === iwmStatementId);
  const s = matches[0];
  if (matches.length !== 1 || s.source.retrievedAt > cutoff || s.metrics.length !== 8) return null;
  const [higher,lower,unchanged,quarterly,annual,candidates,screened,weight] = s.metrics.map(m => m.value);
  try {
    const exact = iwmStatementSignal({date: prior, holdingsDate: s.metrics[7].date, higher, lower,
      unchanged, quarterly, annual, candidates, screened, weight, indexAt: s.source.releasedAt!,
      receivedAt: s.source.retrievedAt}, s.source.sha256!);
    if (JSON.stringify(s) !== JSON.stringify(exact)) return null;
  } catch { return null; }
  const candidate: -1 | 0 | 1 = higher > lower ? 1 : higher < lower ? -1 : 0;
  return {sourceDate: prior, observedThrough: s.source.retrievedAt, anchor: s.id, inputs: [s.id], candidate};
}
