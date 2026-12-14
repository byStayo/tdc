"use client";
import ReaderInput, { ReaderSelect } from "./ReaderInput";
import ReaderChoice from "./ReaderChoice";

import { useMemo, type Dispatch, type SetStateAction } from "react";
import { ChevronRight, FileText, Search } from "lucide-react";
import type { Envelope, Filing } from "@/lib/contracts";
import { EDITORIAL_ISSUERS } from "@/lib/public-normalization";
import { dateLabel, EmptyState, ExternalLink, Notice, PanelHeader, SourceNote, StatusBadge } from "./ui";

const issuerNames: Record<string, string> = { "320193": "Apple Inc.", "789019": "Microsoft Corp.", "2488": "Advanced Micro Devices, Inc.", "1045810": "NVIDIA Corp." };
const issuerName = (item: Filing) => issuerNames[String(Number(item.cik))] ?? item.company;
const issuerSymbol = (item: Filing) => EDITORIAL_ISSUERS.find(issuer => issuer.cik === item.cik)?.ticker;

export type FilingFilter = { query: string; form: string };
export function FilingsPanel({
  filings,
  loading,
  compact = false,
  onViewAll,
  filter,
  onFilter,
}: {
  filings?: Envelope<Filing[]>;
  loading: boolean;
  compact?: boolean;
  onViewAll?: () => void;
  filter?: FilingFilter;
  onFilter?: Dispatch<SetStateAction<FilingFilter>>;
}) {
  const { query, form } = filter ?? { query: "", form: "all" };
  const needle = query.trim().replace(/^\$/, "").toLowerCase();
  const forms = [
    ...new Set(filings?.data.map((item) => item.form) ?? []),
  ].sort();
  const entries = useMemo(
    () =>
      (filings?.data ?? []).filter(
        (item) =>
          (form === "all" || item.form === form) &&
          [issuerName(item), issuerSymbol(item), item.company, item.form, item.description].join(" ")
            .toLowerCase()
            .includes(needle),
      ),
    [filings, needle, form],
  );
  const shown = compact ? entries.slice(0, 3) : entries;
  return (
    <section className="panel filings-panel">
      <PanelHeader eyebrow="PRIMARY SOURCES" title={compact ? "From the official record" : "Company filings"}>
        {compact && onViewAll ? (
          <ReaderChoice className="text-button" onClick={onViewAll}>
            All filings
            <ChevronRight size={14} />
          </ReaderChoice>
        ) : (
          <StatusBadge status={filings?.status} label={filings?.status==="ok" ? "Published" : undefined} />
        )}
      </PanelHeader>
      <p className="panel-intro">
        {compact ? "Company disclosures, directly from SEC EDGAR. Read the original document alongside the reporting period."
          : "Search the published collection or open a document on SEC EDGAR."}
      </p>
      {!compact && (
        <div className="panel-toolbar">
          <label className="field-search">
            <Search size={15} />
            <span className="sr-only">Filter SEC filings</span>
            <ReaderInput type="search" enterKeyHint="done" autoCorrect="off" autoComplete="off" autoCapitalize="none" spellCheck={false}
              onKeyDown={event=>{if(event.key==="Enter"&&!event.nativeEvent.isComposing) event.currentTarget.blur()}}
              placeholder="Company, ticker or filing"
              value={query}
              onValue={value => onFilter?.(current => ({ ...current, query: value }))}
            />
          </label>
          <label className="select-field">
            <span className="sr-only">Filing form</span>
            <ReaderSelect
              value={form}
              onValue={value => onFilter?.(current => ({ ...current, form: value }))}
            >
              <option value="all">All forms</option>
              {forms.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </ReaderSelect>
          </label>
        </div>
      )}
      {!compact && <div className="contract-matches" role="status" aria-atomic="true">
        {shown.length} {shown.length===1 ? "filing" : "filings"}
        {(query || form !== "all") && <ReaderChoice onClick={()=>onFilter?.({query:"",form:"all"})}>Clear filters</ReaderChoice>}
      </div>}
      {shown.length ? (
        <div className="filings-list">
          {shown.map((filing) => (
            <article className="filing-item" key={filing.id}>
              <span className="filing-form">
                <FileText size={15} />
                {filing.form}
              </span>
              <div className="filing-body">
                <h3>
                  <ExternalLink href={filing.url} title={filing.company}>
                    {issuerName(filing)}
                  </ExternalLink>
                </h3>
                <p>{filing.description || `${filing.form} filing`}</p>
                <div className="filing-dates">
                  <span>Filed {dateLabel(filing.filedAt)}</span>
                  {filing.reportDate && (
                    <span>Reporting period {dateLabel(filing.reportDate)}</span>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <EmptyState
          title={
            loading
              ? "Loading official filings"
              : query || form !== "all"
                ? "No matching filings"
                : "No filings available"
          }
          loading={loading}
        >
          {query || form !== "all"
            ? "Try another company, form or keyword."
            : (filings?.message ??
              "No verified filing documents have been returned for this view.")}
        </EmptyState>
      )}
      <SourceNote envelope={filings} />
      {!compact && (
        <Notice>
          Filing dates and reporting periods are different. Holdings disclosures
          describe reported historical positions; they do not reveal a manager’s
          current portfolio or trading intent.
        </Notice>
      )}
    </section>
  );
}
