import type { ReportSymbol } from "@/lib/instrument-reports";

// The same silhouette follows a fund through the comparison, reports and
// tools. Labels are always real text alongside it, including without color.
type MarkSymbol = ReportSymbol | "IEF";
const shapes: Record<MarkSymbol, React.ReactNode> = {
  SPY: <><path d="M3 9 12 4 21 9 12 14Z" fill="currentColor" stroke="none"/><path d="m4 13 8 4.5 8-4.5m-16 4 8 4.4 8-4.4" /></>,
  QQQ: <><rect x="5" y="5" width="14" height="14" rx="3"/><path d="M9 2v3m6-3v3m-6 14v3m6-3v3M2 9h3m-3 6h3M19 9h3m-3 6h3"/><rect x="9" y="9" width="6" height="6" rx="1.5" fill="currentColor" stroke="none"/></>,
  IWM: <>{[5,12,19].flatMap(x=>[5,12,19].map(y=>
    <circle key={x*24+y} cx={x} cy={y} r={x===12 && y===12 ? 3 : 2.1} stroke="none" fill="currentColor" opacity={y===5&&x===5 ? .65 : 1}/>))}</>,
  DIA: <><path d="M4 20V9l5-2v13m0-8 6-3v11m0-5 5-3v8M3 20h18"/><path d="M5 8V4h3v3" /></>,
  TLT: <><path d="M3 9 12 4 21 9ZM4 20h16M6 12v5m6-5v5m6-5v5"/></>,
  IEF: <><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></>,
};

export default function MarketMark({ symbol }: { symbol: MarkSymbol }) {
  return <i className="market-mark" data-market={symbol} aria-hidden="true">
    <svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2"
      strokeLinecap="round" strokeLinejoin="round" fill="none">{shapes[symbol]}</svg>
  </i>;
}
