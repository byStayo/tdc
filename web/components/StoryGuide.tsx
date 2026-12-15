import { ArrowRight, ArrowUpRight, ChevronDown, CircleHelp } from "lucide-react";
import type { QuickRead } from "@/lib/quick-read";

const definitions = {
  yields: {
    question: "What’s a yield?",
    text: "When the U.S. borrows money, it pays interest. The yield is the yearly return a buyer would earn at that price if they kept the Treasury until it was paid back. A basis point (bp) is 0.01 percentage point.",
    label: "TreasuryDirect",
    href: "https://www.treasurydirect.gov/marketable-securities/understanding-pricing/",
  },
  futures: {
    question: "How do futures work?",
    text: "Two sides agree on a price for a future date. One agrees to buy (long), the other to sell (short). Traders can use futures to limit risk, so these numbers alone can’t tell us where prices will go.",
    label: "CFTC glossary",
    href: "https://www.cftc.gov/LearnAndProtect/AdvisoriesAndArticles/CFTCGlossary/index.htm",
  },
};

export function TraderGroups() {
  return <p>Asset managers include pension funds. Leveraged funds include hedge funds. Dealers include large banks that serve clients. <a href="https://www.cftc.gov/sites/default/files/idc/groups/public/@commitmentsoftraders/documents/file/tfmexplanatorynotes.pdf#page=2">CFTC guide (PDF) <ArrowUpRight size={14} aria-hidden="true" /></a></p>;
}

export function StoryHelp({ topic }: { topic: keyof typeof definitions }) {
  const help = definitions[topic];
  return <details className="story-help" suppressHydrationWarning>
    <summary><CircleHelp size={17} aria-hidden="true" />{help.question}<ChevronDown size={15} aria-hidden="true" /></summary>
    <p>{help.text} <a href={help.href}>{help.label} <ArrowUpRight size={14} aria-hidden="true" /></a></p>
    {topic === "futures" && <TraderGroups/>}
  </details>;
}

// Simple illustrations represent the three questions. No decorative marks
// are overlaid on the data plots.
const drawings = {
  changed: <>
    <rect x="5" y="16" width="33" height="30" rx="7" fill="currentColor" opacity=".2" />
    <rect x="13" y="6" width="33" height="32" rx="7" fill="currentColor" />
    <path d="M21 18h17l-5-5m5 14H21l5 5" stroke="white" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round"/>
  </>,
  meaning: <>
    <circle cx="26" cy="22" r="21" fill="currentColor" opacity=".16" />
    <path d="M20 36c0-6-8-7-8-16a14 14 0 0 1 28 0c0 9-8 10-8 16z" fill="currentColor" />
    <path d="M21 21l5 4 5-4m-5 4v11" stroke="white" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
    <path d="M21 40h10m-8 5h6" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
  </>,
  watch: <>
    <circle cx="26" cy="25" r="21" fill="currentColor" opacity=".16" />
    <path d="M3 26Q26-7 49 26 26 59 3 26" fill="currentColor" />
    <circle cx="26" cy="26" r="10" fill="white" />
    <circle cx="26" cy="26" r="6" fill="currentColor" />
    <circle cx="29" cy="23" r="2.2" fill="white" />
  </>,
};

function BeforeAfter({ dates, rows }: QuickRead["change"]) {
  if (rows.length === 1) {
    const [label, before, after] = rows[0];
    return <div className="change-pair">
      <p>{label}</p>
      <div>
        <span>{dates[0]}<b>{before}</b></span><ArrowRight size={18} aria-hidden="true"/>
        <span>{dates[1]}<b>{after}</b></span>
      </div>
    </div>;
  }
  return <table className="change-table" aria-label="Treasury rates by term">
    <thead><tr><th scope="col">Term</th><th scope="col">{dates[0]}</th><th scope="col">{dates[1]}</th></tr></thead>
    <tbody>{rows.map(([label,before,after])=><tr key={label}>
      <th scope="row">{label}</th><td>{before}</td><td><ArrowRight size={14} aria-hidden="true"/>{after}</td>
    </tr>)}</tbody>
  </table>;
}

export function Takeaways({ read }: { read: QuickRead }) {
  return <div className="desk-findings story-takeaways">
    {([["changed", "What changed"], ["meaning", "Why it matters"], ["watch", "What to watch"]] as const).map(([key, title])=>
      <section key={key} data-topic={key}>
        <svg aria-hidden="true" width="44" height="44" viewBox="0 0 52 52">{drawings[key]}</svg>
        <h3>{title}</h3>
        {key === "changed" ? <BeforeAfter {...read.change}/> : <p>{read[key]}</p>}
      </section>)}
  </div>;
}
