"use client";
import ReaderInput, { ReaderSelect } from "./ReaderInput";
import ReaderChoice from "./ReaderChoice";

import { useMemo, type Dispatch, type SetStateAction } from "react";
import { ChevronRight, FileText, Search } from "lucide-react";
import type { Envelope, Filing } from "@/lib/contracts";
import { EDITORIAL_ISSUERS } from "@/lib/public-normalization";
import { issuerNames as shortNames } from "@/lib/reader-search";
import { dateLabel, EmptyState, ExternalLink, Notice, PanelHeader, SourceNote, StatusBadge } from "./ui";

const issuerNames: Record<string, string> = { "320193": "Apple Inc.", "789019": "Microsoft Corp.", "2488": "Advanced Micro Devices, Inc.", "1045810": "NVIDIA Corp.", "104169": "Walmart Inc." };
const issuerName = (item: Filing) => issuerNames[String(Number(item.cik))] ?? item.company;
const issuerSymbol = (item: Filing) => EDITORIAL_ISSUERS.find(issuer => issuer.cik === item.cik)?.ticker;
const accession = (item: Filing) => item.id.match(/:(\d{10}-\d{2}-\d{6})$/)?.[1];

function documentLabel(item: Filing) {
  const text = item.description;
  // Expand generic document names using the SEC EDGAR Filer Manual, volume II,
  // chapter 3. Preserve issuer-specific descriptions and original documents.
  if (item.form === "4" && (!text || text === "FORM 4" || text === "STATEMENT OF CHANGES IN BENEFICIAL OWNERSHIP OF SECURITIES")) {
    return "Change in beneficial ownership";
  }
  if (item.form === "144" && (!text || text === "144 filing")) return "Notice of proposed sale";
  if (item.form === "S-3ASR" && (!text || text === item.form)) return "Automatic shelf registration";
  return text || item.form + " filing";
}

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
    () => {
      const terms = needle.split(/\s+/);
      // "Form 4" and "4" should not match a Form 144 or a stray accession digit.
      const forms = new Set(filings?.data.map(row=>row.form.toLowerCase()));
      return (filings?.data ?? []).filter(item => {
        if (form !== "all" && item.form !== form) return false;
        const haystack = [issuerName(item), issuerSymbol(item), item.company, "form", item.form,
          item.description, documentLabel(item), accession(item)].join(" ").toLowerCase();
        return terms.every(term => forms.has(term) ? item.form.toLowerCase() === term : haystack.includes(term));
      });
    },
    [filings, needle, form],
  );
  const shown = compact ? entries.slice(0, 3) : entries;
  const companies = EDITORIAL_ISSUERS.filter(issuer => filings?.data.some(row=>row.cik===issuer.cik));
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
          : "Search by company, form or filing number. Select a company name to open the original on SEC EDGAR."}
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
      {!compact && companies.length>1 && <div className="filing-companies" role="group" aria-label="Filter by company">
        <ReaderChoice aria-pressed={!needle} onClick={()=>onFilter?.(current=>({...current, query:""}))}>All companies</ReaderChoice>
        {companies.map(({ticker})=>{
          const name = shortNames[ticker] ?? ticker;
          const selected = needle === ticker.toLowerCase() || needle === name.toLowerCase();
          return <ReaderChoice key={ticker} aria-pressed={selected}
            onClick={()=>onFilter?.(current=>({...current, query:selected?"":ticker}))}>{name}</ReaderChoice>;
        })}
      </div>}
      {!compact && <div className="contract-matches" role="status" aria-atomic="true">
        {shown.length} {shown.length===1 ? "filing" : "filings"}
        {(query || form !== "all") && <ReaderChoice onClick={()=>onFilter?.({query:"",form:"all"})}>Clear filters</ReaderChoice>}
      </div>}
      {shown.length ? (
        <div className="filings-list">
          {shown.map((filing) => (
            <article className="filing-item" key={filing.id}>
              <span className="filing-form" data-form={filing.form}>
                <FileText size={15} />
                <span className="filing-form-label">Form</span>
                {filing.form}
              </span>
              <div className="filing-body">
                <h3>
                  <ExternalLink href={filing.url} title={filing.company}>
                    {issuerName(filing)}<span className="sr-only"> · Form {filing.form} filed {dateLabel(filing.filedAt)}</span>
                  </ExternalLink>
                </h3>
                <p>{documentLabel(filing)}
                  {accession(filing) && <small className="filing-number"><span className="sr-only">SEC accession number </span>{accession(filing)}</small>}
                </p>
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
