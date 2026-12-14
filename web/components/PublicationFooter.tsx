import Link from "next/link";
import Brand from "./Brand";
import { INSTRUMENT_REPORTS } from "@/lib/instrument-reports";
import { deskUrl } from "@/lib/desk";
import s from "./PublicationFooter.module.css";

export default function PublicationFooter() {
  return <footer className={s.footer}>
    <div className={s.brand}>
      <Brand />
      <p>Independent market research, free to read. Data may be delayed or revised. This publication does not provide personal investment advice.</p>
    </div>
    <nav aria-label="Research">
      <strong>Research</strong>
      <Link prefetch={false} href="/">Morning view</Link>
      <Link prefetch={false} href="/research-desk">Research desk</Link>
      <Link prefetch={false} href="/research">Archive</Link>
      <Link prefetch={false} href="/?view=signals">Every signal</Link>
      <Link prefetch={false} href="/?view=history">History &amp; learning</Link>
    </nav>
    <nav aria-label="Research process">
      <strong>How it works</strong>
      <Link prefetch={false} href="/methodology">Sources &amp; methodology</Link>
      <Link prefetch={false} href="/roadmap">Product roadmap</Link>
      <Link prefetch={false} href="/community">Market conversation</Link>
      <a href="/research/connections.html">Connection report</a>
    </nav>
    <nav aria-label="ETF research reports" className={s.funds}>
      <strong>ETF reports</strong>
      {INSTRUMENT_REPORTS.map(({symbol}) => <Link key={symbol} prefetch={false} href={deskUrl("reports", symbol)}>{symbol}</Link>)}
    </nav>
  </footer>;
}
