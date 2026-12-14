"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { compareFamilies } from "@/lib/consensus/family-comparison";
import type { Family, Horizon, Instrument } from "@/lib/consensus/types";
import type { Roadmap } from "@/scripts/product-roadmap";
import s from "./FamilyComparison.module.css";

type Props = {
  data: Roadmap;
  horizon: Horizon;
  inspect: (instrument: Instrument, family: Family) => void;
};
const statuses = {
  voting: "Voting", context: "Observation only", missing: "Missing",
  dated: "Dated input", waiting: "Input needed", unused: "No open test",
};
type Status = keyof typeof statuses;
const votes = ["voting", "context", "missing"] as const;
const checks = ["dated", "waiting", "unused"] as const;
const title = (instrument: Instrument) => instrument === "MARKET" ? "Market" : instrument;
const labels = { daily: "Daily", weekly: "Weekly", monthly: "Monthly" };

function SymbolMark({ state }: { state: Status }) {
  return <i aria-hidden="true" className={s[state]} />;
}

function Comparison({ data, horizon, inspect }: Props) {
  const { scopes, rows } = compareFamilies(data, horizon);
  const [inputs, setInputs] = useState(false);
  const testing = horizon === "daily" && inputs;
  const [expanded, setExpanded] = useState<Family | null>(null);
  const caption = testing ? "Dated inputs" : "Votes";
  return <div className={s.body}>
    <div className={s.tools}>
      {horizon === "daily" && <div className={s.switcher} role="group" aria-label="Compare across funds">
        <button type="button" aria-pressed={!testing} onClick={() => setInputs(false)}>Issued votes</button>
        <button type="button" aria-pressed={testing} onClick={() => setInputs(true)}>Daily test inputs</button>
      </div>}
      <div className={s.legend}>{(testing ? checks : votes).map(state =>
        <span key={state}><SymbolMark state={state} />{statuses[state]}</span>)}</div>
    </div>
    <p>{testing
      ? "Each column counts the proposed rules with a dated input. A rule still needs eligible outcomes and review before it can vote."
      : "Each column counts voting families, including neutral scores. Choose a row to see which inputs each fund used."}</p>
    <div className={s.totals}>
      <strong>{caption}</strong>
      {scopes.map(({ instrument, view, dated, tests }) => {
        const total = testing ? tests.length : rows.length;
        return <span key={instrument}>
          <span>{title(instrument)}</span>
          <b>{total ? (testing ? dated : view.voting) + "/" + total : "—"}</b>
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
            const state = testing ? readiness : reading.stage;
            const description = title(instrument) + " · " + statuses[state];
            return <span className={s.mark} key={instrument} title={description}>
              <SymbolMark state={state} /><span className={s.hidden}>{description}</span>
            </span>;
          })}
        </button>
        {selected && <ul id={"compare-" + id} aria-label={label} className={s.inspect}>
          {cells.map(({ instrument, reading, test, readiness }) => {
            const state = testing ? readiness : reading.stage;
            const detail = testing && test ? test.provider + " · " + test.reason :
              testing ? null : reading.score !== null ? "Score " + (reading.score > 0 ? "+" : "") + reading.score.toFixed(3) :
                id === "social" ? "Community samples expire separately." : test?.reason;
            return <li key={instrument}>
              <strong>{title(instrument)}</strong>
              <span><b>{statuses[state]}</b>{detail && <> · {detail}</>}</span>
              <button type="button" onClick={() => inspect(instrument, id)}
                aria-label={title(instrument) + " " + label + " sources, " + reading.current + " of " + reading.expected + " current"}>
                {reading.current}/{reading.expected} current <span aria-hidden="true">→</span>
              </button>
            </li>;
          })}
        </ul>}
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
