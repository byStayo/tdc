import type { ReactNode } from "react";
import Link from "./PublicationLink";
import { deskUrl } from "@/lib/desk";
import { ArrowRight, ChevronDown, RefreshCw } from "lucide-react";
import { publicationNotice } from "@/lib/display-format";
import { instrumentReport } from "@/lib/instrument-reports";
import type { ResearchResponse } from "@/lib/contracts";
import type { QuickRead } from "@/lib/quick-read";
import { StoryHelp, Takeaways } from "./StoryGuide";
import { ExternalLink, timestamp } from "./ui";

type Clock = { id: string; name: string; url: string };

export default function ResearchBriefPanel({ symbol, brief, overview, busy, onGenerate, instrumentEdition, figure, clocks }: {
  symbol: string;
  brief: ResearchResponse | null;
  overview: QuickRead | null;
  busy: boolean;
  onGenerate: () => void;
  instrumentEdition: boolean;
  figure?: ReactNode;
  clocks: Clock[];
}) {
  const matches = instrumentEdition ? brief?.scope === "instrument" && brief.symbol === symbol : brief?.scope === "market";
  const research = matches ? brief?.data : null;
  const fund = instrumentReport(symbol);
  if (!research || !brief) return <section className="desk-empty">
    <h2>{instrumentEdition ? `No published ${symbol} report` : "Market brief unavailable"}</h2>
    <p>{matches && brief?.message ? brief.message : "The saved research could not be loaded."}</p>
    {instrumentEdition && !fund
      ? <Link className="desk-source" href={deskUrl("market", symbol)}>Check {symbol} market coverage</Link>
      : <button className="button button-secondary" onClick={onGenerate} disabled={busy}>Try again</button>}
  </section>;

  return <article className="desk-story" data-market={instrumentEdition ? symbol : undefined} aria-label={instrumentEdition
    ? `Published ${symbol} instrument research` : "Latest published market research"}>
    <div className={figure ? "desk-lead" : "desk-lead text-only"}>
      <div className="desk-copy">
        <div className="story-byline">
          <span>{instrumentEdition ? symbol + " · " + fund?.name : "Market brief"}</span>
          {brief.createdAt && <time dateTime={brief.createdAt}>Published {timestamp(brief.createdAt)}</time>}
        </div>
        <fieldset className="reading-depth">
          <legend className="sr-only">Report length</legend>
          <label><input type="radio" name="depth" value="short" defaultChecked/>Quick read</label>
          <label><input type="radio" name="depth" value="full"/>Full report</label>
        </fieldset>
        {overview && <div className="story-summary">
          <h2>{overview.title} <em>{overview.emphasis}</em></h2>
          <p>{overview.summary}</p>
        </div>}
        {/* A new issue already has an approved summary. Show it in both
            modes until an edition-specific illustrated reading is ready. */}
        <div className={overview ? "story-original" : "story-shared"}>
          <h2>{research.headline}</h2>
          <p>{research.summary}</p>
        </div>
        {brief.status === "stale" && <p className="story-stale">{publicationNotice(brief.message || "Historical context only.")}</p>}
        {figure && <StoryHelp topic={instrumentEdition ? "futures" : "yields"}/>}
        <div className="desk-story-actions story-original">
          <Link href={instrumentEdition ? "/?view=signals&scope="+symbol : "/?view=signals"}>
            See {instrumentEdition ? symbol : "market"} signals <ArrowRight size={16} aria-hidden="true" />
          </Link>
          {instrumentEdition && <Link prefetchOnIntent href={deskUrl("market",symbol)}>
            {symbol} chart <ArrowRight size={16} aria-hidden="true" />
          </Link>}
        </div>
      </div>
      {figure}
    </div>
    {overview && <Takeaways read={overview}/>}
    <div className="desk-findings story-original">
      {([
        ["What supports it", research.bull],
        ["The other side", research.bear],
        ["What to watch", research.watch],
      ] as const).map(([title, entries], index) => <section key={title}>
        <h3><span aria-hidden="true">0{index + 1}</span>{title}</h3>
        {entries.length === 0 && <p>No supported observation was returned.</p>}
        {entries.map((entry, i) => <div key={i}>
          <p>{entry.text}</p>
          {entry.sourceIds.map(id => {
            const source = brief.sources?.find(source => source.id === id);
            return source ? <ExternalLink key={id} href={source.url} className="desk-source">{source.title}</ExternalLink>
              : <span key={id}>Source {id} unavailable</span>;
          })}
        </div>)}
      </section>)}
    </div>
    <div className="story-end">
      <details>
        <summary>Sources &amp; limitations <ChevronDown size={16} aria-hidden="true" /></summary>
        {brief.status !== "stale" && brief.message && <p>{publicationNotice(brief.message)}</p>}
        <ul>
          {research.limitations.map((item, i) => <li key={i}>{item}</li>)}
          {brief.sources?.map(source => <li key={source.id}><ExternalLink href={source.url}>{source.title}</ExternalLink></li>)}
          {clocks.map(clock => <li key={clock.id}>Publication time · <ExternalLink href={clock.url}>{clock.name}</ExternalLink></li>)}
        </ul>
      </details>
      <button type="button" onClick={onGenerate} disabled={busy}>
        <RefreshCw size={15} aria-hidden="true" className={busy ? "spin" : ""}/>
        {busy ? "Checking for updates…" : "Check for updates"}
      </button>
    </div>
  </article>;
}
