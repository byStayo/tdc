"use client";
import { useEffect, useState } from "react";
import { MARKET_FEED_DAY, RANKED_FEED_DAY, RANKED_TONE_DAY, COMMUNITY_CONTACT, COMMUNITY_LABELS, currentCommunity, type CommunitySample } from "@/lib/community";
import type { Instrument } from "@/lib/consensus/types";
import styles from "./CommunityPanel.module.css";
const format = (value: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York", timeZoneName: "short" }).format(new Date(value));
export function useCurrentCommunity(historical = false) {
  const [sample, setSample] = useState<CommunitySample | null>(null);
  const [loading, setLoading] = useState(!historical);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (historical) {
      // Drop the expiring sample when the reader leaves the daily view. A
      // return to daily must wait for a fresh response, even in the same tab.
      setSample(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    let disposed = false;
    const controller = new AbortController();
    const load = async () => {
      if (!disposed) setNow(Date.now());
      try {
        const response = await fetch("/api/community", { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]) });
        if (!response.ok) throw new Error();
        const payload = await response.json();
        const next = currentCommunity(payload.sample);
        if (!disposed) { setSample(next); setNow(Date.now()); }
      } catch { if (!disposed) { setSample(null); setNow(Date.now()); } }
      finally { if (!disposed) setLoading(false); }
    };
    void load();
    const interval = window.setInterval(() => void load(), 60_000);
    return () => { disposed = true; controller.abort(); window.clearInterval(interval); };
  }, [historical]);
  const active = !historical && sample && Date.parse(sample.expiresAt) > now ? sample : null;
  useEffect(() => {
    if (!active) return;
    const wake = () => setNow(Date.now());
    const timer = window.setTimeout(wake, Math.max(0, Date.parse(active.expiresAt) - Date.now()) + 1);
    document.addEventListener("visibilitychange", wake);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", wake); };
  }, [active]);
  return { active, loading };
}

export function CommunityLinks({ instrument, review = true }: { instrument: Instrument; review?: boolean }) {
  return <div className={styles.links}>
    <a href={instrument === "MARKET" ? "/community" : "/community?scope=" + instrument}>
      {instrument === "MARKET" ? "Explore X and Reddit sentiment" : "Compare X, Reddit, news and Polymarket for " + instrument}
    </a>
    {review && <a href="/community/review">Volunteer a Bluesky post for private review</a>}
  </div>;
}

export default function CommunityPanel({ instrument, historical }: { instrument: Instrument; historical: boolean }) {
  const { active, loading } = useCurrentCommunity(historical);
  const ranked = active?.method === RANKED_FEED_DAY || active?.method === RANKED_TONE_DAY;
  const marketDay = ranked || active?.method === MARKET_FEED_DAY;
  const reading = active?.readings.find((row) => row.instrument === instrument);
  return <section className={styles.panel} aria-label="Bluesky market-discussion sample">
    <div className={styles.heading}><div><span className={styles.eyebrow}>BLUESKY · A SMALL COMMUNITY SAMPLE</span><h3>The language around the market</h3></div><span className={styles.badge}>Context only</span></div>
    {historical ? <p className={styles.notice}>Community samples are current-only. They are not part of this saved edition.</p> : loading ? <p className={styles.notice} role="status">Checking the latest saved sample…</p> : !active || !reading ? <p className={styles.notice}>No current sample meets the publication checks. No sentiment is inferred.</p> : <>
      <p className={styles.window}>{marketDay ? "Post window" : "Captured"} {format(active.startedAt)} – {format(active.endedAt)}</p>
      <p className={styles.lead}><strong>{reading.participants}</strong> distinct {reading.participants === 1 ? "account" : "accounts"} matched {instrument === "MARKET" ? "the declared market filters" : `${instrument}/related-index filters`}. One qualifying post per account.</p>
      {reading.tone && <div className={styles.tone} role="group" aria-label="Discussion tone">
        <h4>Discussion tone</h4>
        <div className={styles.band} aria-hidden="true">
          <span style={{width: `${reading.tone.positive / reading.participants * 100}%`}} />
          <span style={{width: `${reading.tone.negative / reading.participants * 100}%`}} />
        </div>
        <dl>
          <div><dt>Positive</dt><dd>{reading.tone.positive}</dd></div>
          <div><dt>Negative</dt><dd>{reading.tone.negative}</dd></div>
          <div><dt>Unclear</dt><dd>{reading.participants - reading.tone.positive - reading.tone.negative}</dd></div>
        </dl>
        <p className={styles.qualifier}>The wording can describe a move that already happened. We count explicit outlooks separately.</p>
      </div>}
      {reading.tone && <h4 className={styles.calls}>Explicit outlooks</h4>}
      {reading.distribution ? <dl className={styles.lanes}>{Object.entries(COMMUNITY_LABELS).map(([key, label]) => {
        const count = reading.distribution![key as keyof typeof COMMUNITY_LABELS];
        const percent = count / reading.participants * 100;
        return <div key={key} className={styles.lane}><dt>{label}</dt><dd><span className={styles.track} aria-hidden="true"><span style={{ width: `${percent}%` }} /></span><span className={styles.value}>{count} <small>· {Math.round(percent)}%</small></span></dd></div>;
      })}</dl> : <p className={styles.notice}>Fewer than {active.minimumParticipants} accounts matched this instrument. The distribution is withheld.</p>}
      <p className={styles.qualifier}>{active.method !== "bluesky-language-cues-v1" ? "Instrument-specific language cues." : "Simple word cues."} These counts have no validated forecasting accuracy. “Unclassified” does not mean neutral. This sample does not represent X, Instagram or all investors.</p>
    </>}
    <details className={styles.method}><summary>How this sample works</summary><div>
      <p>{ranked ? "We check up to 25 pages from each of four ranked Bluesky feeds for posts from the previous 24 hours. We remove text copied across accounts. The sample depends on how each feed ranks posts." : marketDay ? "We check a page from each of four ranked Bluesky feeds for posts from the previous 24 hours. Ranking limits which posts we see." : "We sample a short window of the Bluesky Jetstream."} We look for English-tagged original posts with $SPY/$SPX, $QQQ/$NDX, $IWM/$RUT, $DIA/$DJI, $TLT and the S&P 500, Nasdaq 100, Russell 2000 or Dow Jones names. The market view also includes $AAPL, $MSFT, $NVDA, $AMZN, $GOOGL, $META, $TSLA, #stockmarket and the phrases “stock market,” “US stocks,” “US equities,” “Wall Street,” “Federal Reserve” and “Treasury yields.” URLs, replies, quoted posts, self-labelled content and old timestamps are excluded. Each instrument uses its own matching subset. Counts cannot be added across views.</p>
      {active?.method === RANKED_TONE_DAY && <p>We check the same accounts for financial language using the <a href="https://github.com/consose/SentiBigNomics" rel="noreferrer" target="_blank">SentiBigNomics dictionary</a> and fixed trading phrases. We show tone only when at least ten accounts have a positive or negative reading. Other posts stay unclear, including posts that mention several tracked funds in an individual fund view. Tone describes the discussion and can refer to other subjects in the post.</p>}
      {active?.method === "bluesky-language-cues-v1" ?
        <p>This sample used post-wide keyword cues. Questions, negation and conditional language remained unclassified.</p> :
        <p>Local English-language rules tie explicit outlooks to the market or ETF named in each clause. A post can express different outlooks on different ETFs. Questions, conditional language, hindsight and unclear subjects remain unclassified. The rules can miss irony or indirect language, and accounts can be automated or coordinated.</p>}
      <p>{marketDay ? "Posts are rechecked at capture. Later deletions cannot be observed continuously." : "Updates, deletions and account removals received during capture are applied."} Raw posts, handles and account IDs are never saved or displayed. Non-identifying totals may remain in source-version history. They are excluded from saved consensus editions, directional votes and model training. The current display expires after 24 hours.</p>
      <p>A verified removal report withdraws the entire current sample because individual contributions cannot be reconstructed after capture. An exclusion stored privately as a one-way identifier hash can prevent future inclusion. Contact support for content-removal or abuse reports. Include a post link if relevant. No posts are accepted or shared through this site.</p>
      {active && <p>Sample ends {format(active.endedAt)} · expires {format(active.expiresAt)} · {active.receivedEvents.toLocaleString()} {marketDay ? "feed entries checked, including duplicates and nonmatches." : "received stream events, including nonmatching and deletion events."}</p>}
    </div></details>
    <div className={styles.links}><a href="/community/review">Volunteer a post for review</a><a href={marketDay ? "https://docs.bsky.app/docs/api/app-bsky-feed-get-feed" : "https://bsky.network/docs/jetstream/"} target="_blank" rel="noopener noreferrer">Bluesky source & documentation ↗</a><a href={`mailto:${COMMUNITY_CONTACT}?subject=Daily%20Consensus%20content%20report`}>Report or request removal</a></div>
  </section>;
}
