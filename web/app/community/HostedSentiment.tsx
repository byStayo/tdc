"use client";

import { useEffect, useRef, useState } from "react";
import { useReader } from "@/components/ReaderTools";
import { ArrowUpRight, X } from "lucide-react";
import type { Instrument } from "@/lib/consensus/types";
import { fundChannels, hostedQuery, hostedSize, hostedSources, sentimentSandbox, type Channel, type HostedView } from "@/lib/hosted-sentiment";
import styles from "./community.module.css";

function Display({ view }: { view: HostedView }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, resize] = useState<number | null>(null);
  const [failed, fail] = useState(false);
  const query = hostedQuery(view);
  const link = hostedSources[view.channel];

  useEffect(() => {
    const target = ref.current;
    if (!target) return;
    const listen = (event: MessageEvent) => {
      const size = hostedSize(event, target.contentWindow);
      if (size) {
        resize(size);
        window.clearTimeout(expiry);
      }
    };
    const expiry = window.setTimeout(() => fail(true), 20000);
    // Attach the listener before requesting the child, even for a warm cache.
    window.addEventListener("message", listen);
    target.src = "/widgets/sentiment?" + query;
    return () => {
      window.removeEventListener("message", listen);
      window.clearTimeout(expiry);
    };
  }, [query]);

  if (failed) return <div className={styles.failure} role="status">
    <p>The hosted view didn’t load.</p>
    <a href={link.url} target="_blank" rel="noopener noreferrer">Open Adanos <ArrowUpRight size={15} /></a>
  </div>;

  return <div className={styles.frame}>
    {height === null && <p role="status">Opening {link.label} on Adanos…</p>}
    <iframe ref={ref} title={`${view.fund} · ${link.label} from Adanos`}
      sandbox={sentimentSandbox} referrerPolicy="no-referrer" height={height ?? 100}
      aria-hidden={height === null} tabIndex={height === null ? -1 : undefined} />
  </div>;
}

export default function HostedSentiment({ fund }: { fund: Instrument }) {
  const {ready}=useReader();
  const [chosen, choose] = useState<Channel | null>(null);
  const [theme, setTheme] = useState<HostedView["theme"]>("dark");
  const controls = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setTheme(root.dataset.theme === "light" ? "light" : "dark");
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  const market = fund === "MARKET";
  const choices: readonly Channel[] = market ? ["market"] : fundChannels;
  const view = chosen && choices.includes(chosen) ? { fund, channel: chosen, theme } : null;
  function close() {
    const pressed = controls.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    choose(null);
    pressed?.focus();
  }

  return <section className={styles.panel} aria-label="Adanos sentiment">
    <div className={styles.kicker}>Adanos · Hosted view</div>
    <h2>{market ? "X and Reddit together" : "Sentiment around " + fund}</h2>
    <p className={styles.description}>{market
      ? "See how today’s discussion compares with past readings. Pick a fund for a source breakdown."
      : "Buzz measures attention. The bullish share describes sentiment."}</p>
    <p className={styles.privacy} id="provider-notice">Choosing a view shares your selection and IP address with <a href="https://adanos.com/privacy" target="_blank" rel="noopener noreferrer">Adanos</a>.</p>
    <div ref={controls} className={styles.sources} role="group" aria-label="Choose a hosted view" aria-describedby="provider-notice">
      {choices.map(id => <button key={id} type="button" disabled={!ready} aria-pressed={view?.channel === id}
        onClick={() => choose(previous => previous === id ? null : id)}>
        {market ? "View market gauge" : hostedSources[id].label}
      </button>)}
    </div>
    {view && <>
      {/* Keep the exit control above the resizable, cross-origin content. */}
      <div className={styles.caption}>
        <p>{hostedSources[view.channel].note}</p>
        <button type="button" onClick={close}><X size={14} aria-hidden="true" /> Close view</button>
      </div>
      <Display key={hostedQuery(view)} view={view} />
    </>}
  </section>;
}
