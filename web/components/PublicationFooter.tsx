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
      <Link href="/">Morning view</Link>
      <Link href="/research-desk">Research desk</Link>
      <Link href="/research">Archive</Link>
    </nav>
    <nav aria-label="Research process">
      <strong>How it works</strong>
      <Link href="/methodology">Sources &amp; methodology</Link>
      <Link href="/roadmap">Product roadmap</Link>
      <Link href="/community">Market conversation</Link>
    </nav>
    <nav aria-label="ETF research reports" className={s.funds}>
      <strong>ETF reports</strong>
      {INSTRUMENT_REPORTS.map(({symbol}) => <Link key={symbol} prefetch={false} href={deskUrl("reports", symbol)}>{symbol}</Link>)}
    </nav>
  </footer>;
}
