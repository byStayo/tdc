"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { useCurrentCommunity } from "@/components/CommunityPanel";
import { includesSentiSense, SentiSenseNotice } from "@/components/SentiSenseNotice";
import { compareFamilies, researchCoverage } from "@/lib/consensus/family-comparison";
import type { Family, Horizon, Instrument } from "@/lib/consensus/types";
import type { Roadmap } from "@/scripts/product-roadmap";
import s from "./FamilyComparison.module.css";

type Props = {
  data: Roadmap;
  community: ReturnType<typeof useCurrentCommunity>;
  horizon: Horizon;
  inspect: (instrument: Instrument, family: Family) => void;
};
const statuses = {
  voting: "Voting", context: "Observation only", missing: "Missing",
  dated: "Dated input", waiting: "Input needed", unused: "No open test",
  up: "Positive", down: "Negative", flat: "Neutral", social: "Social sample", pending: "No reading",
};
type Status = keyof typeof statuses;
const measurements = ["up", "down", "flat", "social", "pending"] as const;
const marks: Partial<Record<Status, string>> = { up: "+", down: "−", flat: "0", social: "S", pending: "·" };
const date = (stamp: string) => new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  timeZone: "America/New_York", timeZoneName: "short",
}).format(new Date(stamp));
const votes = ["voting", "context", "missing"] as const;
const checks = ["dated", "waiting", "unused"] as const;
const title = (instrument: Instrument) => instrument === "MARKET" ? "Market" : instrument;
const labels = { daily: "Daily", weekly: "Weekly", monthly: "Monthly" };

function SymbolMark({ state }: { state: Status }) {
  return <i aria-hidden="true" className={s[state]}>{marks[state]}</i>;
}

function Comparison({ data, horizon, inspect, community }: Props) {
  const { scopes, rows } = compareFamilies(data, horizon);
  const [mode, setMode] = useState<"issued" | "tests" | "data">("issued");
  const testing = horizon === "daily" && mode === "tests";
  const research = horizon === "daily" && mode === "data" ? researchCoverage(data, community.active) : null;
  const [expanded, setExpanded] = useState<Family | null>(null);
  const caption = research ? "With data" : testing ? "Dated inputs" : "Votes";
  const needsNotice = research && expanded && [...research.values()].some(scope =>
    scope.cells.get(expanded)?.row.sources.some(includesSentiSense));
  return <div className={s.body}>
    <div className={s.tools}>
      {horizon === "daily" && <div className={s.switcher} role="group" aria-label="Compare across funds">
        <button type="button" aria-pressed={mode === "issued"} onClick={() => setMode("issued")}>Issued votes</button>
        <button type="button" aria-pressed={mode === "data"} onClick={() => setMode("data")}>Daily readings</button>
        <button type="button" aria-pressed={testing} onClick={() => setMode("tests")}>Daily test inputs</button>
      </div>}
      <div className={s.legend}>{(research ? measurements : testing ? checks : votes).map(state =>
        <span key={state}><SymbolMark state={state} />{statuses[state]}</span>)}</div>
    </div>
    {research ? <p>Each column counts the families with a daily reading at {date(data.cutoff)} and any separate
      current Bluesky sample. Only issued votes affect the consensus.{" "}
      {community.active ? <>The social sample ends {date(community.active.endedAt)} and expires {date(community.active.expiresAt)}.</>
        : community.loading ? "Checking Bluesky…" : "No current Bluesky sample."}</p> :
    <p>{testing
      ? "Each column counts the proposed rules with a dated input. A rule still needs eligible outcomes and review before it can vote."
      : "Each column counts voting families, including neutral scores. Choose a row to see which inputs each fund used."}</p>}
    <div className={s.totals}>
      <strong>{caption}</strong>
      {scopes.map(({ instrument, view, dated, tests }) => {
        const total = testing ? tests.length : rows.length;
        return <span key={instrument}>
          <span>{title(instrument)}</span>
          <b>{total ? (research?.get(instrument)?.count ?? (testing ? dated : view.voting)) + "/" + total : "—"}</b>
        </span>;
      })}
    </div>
    {rows.map(({ id, label, cells }) => {
      const selected = expanded === id;
      return <div className={s.line} key={id}>
        <button type="button" className={s.row} aria-expanded={selected}
          aria-controls={selected ? "compare-" + id : undefined} onClick={() => setExpanded(selected ? null : id)}>
          <span className={s.name}>{label}<ChevronDown size={15} aria-hidden="true" /></span>
          {cells.map(({ instrument, reading, readiness }) => {
            const state = research?.get(instrument)?.cells.get(id)?.state ?? (testing ? readiness : reading.stage);
            const description = title(instrument) + " · " + statuses[state];
            return <span className={s.mark} key={instrument} title={description}>
              <SymbolMark state={state} /><span className={s.hidden}>{description}</span>
            </span>;
          })}
        </button>
        {selected && <ul id={"compare-" + id} aria-label={label} className={s.inspect}>
          {cells.map(({ instrument, reading, test, readiness }) => {
            const measurement = research?.get(instrument)?.cells.get(id);
            const state = measurement?.state ?? (testing ? readiness : reading.stage);
            const detail = measurement && id === "social" ?
              measurement.participants ? measurement.participants.toLocaleString("en-US") + " Bluesky accounts · current only" :
                community.active ? "Fewer than ten eligible accounts" : community.loading ? "Checking Bluesky…" : "Sample unavailable" :
              measurement ? (measurement.row.kind === "issued" ? "Issued vote · " : "") + measurement.row.reason :
              testing && test ? test.provider + " · " + test.reason :
              testing ? null : reading.score !== null ? "Score " + (reading.score > 0 ? "+" : "") + reading.score.toFixed(3) :
                id === "social" ? "Community samples expire separately." : test?.reason;
            return <li key={instrument}>
              <strong>{title(instrument)}</strong>
              <span><b>{statuses[state]}</b>{detail && <> · {detail}</>}</span>
              <button type="button" onClick={() => inspect(instrument, id)}
                aria-label={title(instrument) + " " + label + (measurement ? " sources" :
                  " sources, " + reading.current + " of " + reading.expected + " current")}>
                {measurement ? "Sources" : reading.current + "/" + reading.expected + " current"} <span aria-hidden="true">→</span>
              </button>
            </li>;
          })}
        </ul>}
        {selected && needsNotice && <SentiSenseNotice />}
      </div>;
    })}
  </div>;
}

export default function FamilyComparison(props: Props) {
  const panel = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    function reveal() {
      if (window.location.hash === "#compare" && panel.current) panel.current.open = true;
    }
    reveal();
    window.addEventListener("hashchange", reveal);
    return () => window.removeEventListener("hashchange", reveal);
  }, []);
  return <details ref={panel} id="compare" className={s.compare} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>
      <span>Compare the market and all five ETFs</span>
      <span>{labels[props.horizon]}<ChevronDown size={18} aria-hidden="true" /></span>
    </summary>
    {open && <Comparison {...props} key={props.horizon} />}
  </details>;
}
