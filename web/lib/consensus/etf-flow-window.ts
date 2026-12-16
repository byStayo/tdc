import { creationWindow, dailyRuleWindow, nextRuleTarget } from "./daily-rule-window.ts";
import type { FlowPeers } from "./etf-flow-peers.ts";
import type { Signal } from "./types.ts";

// The fixed two-session comparison reads the original at its original clock.
// A separately attested, more recent count shares this one signal slot.
export type FlowUpdate = {
  date: string; retrievedAt: string; sha256: string;
  net: number; roundTrip: number; percent: number; peers: FlowPeers;
};

export function flowWindow(issuedAt: string) {
  const target = nextRuleTarget(issuedAt);
  const window = target && dailyRuleWindow(target);
  const span = window && creationWindow(window.prior.session);
  if (!window || !span) return null;
  return { target, count: span.observation.session, nav: span.nav.session,
    update: window.prior.session, closed: window.prior.closeAt };
}

export function latestFlow(row: Signal): Signal {
  if (!row.etfFlowUpdate) return row;
  const { etfFlowUpdate: update, ...base } = row;
  const { date, net, roundTrip, percent, peers, sha256, retrievedAt } = update;
  const values = [net, roundTrip, percent];
  return { ...base, source: { ...row.source, observedAt:date, retrievedAt, sha256 },
    series:[{date, value:net}], etfFlowPeers:peers,
    metrics:row.metrics.map((metric, i) => ({ ...metric, date, value:values[i] })),
    summary:`${row.instruments[0]}: ${net.toLocaleString("en-US")} USD net flow dated ${date}. Source NAV date: ${peers.navDate}. Dated creations/redemptions context; no directional vote.` };
}

export function flowUpdate(row: Signal): FlowUpdate {
  if (!row.etfFlowPeers || !row.source.observedAt || !row.source.sha256 || row.metrics.length !== 3 ||
      row.status !== "available" || row.collectionNote !== undefined || row.failureKind !== undefined)
    throw Error("A second ETFIQ count requires an independent verified fund file");
  return { date:row.source.observedAt, retrievedAt:row.source.retrievedAt, sha256:row.source.sha256,
    net:row.metrics[0].value, roundTrip:row.metrics[1].value, percent:row.metrics[2].value, peers:row.etfFlowPeers };
}

export function validPair(first: Signal, next: Signal, window: ReturnType<typeof flowWindow>, cutoff: string) {
  if (!window || first.id !== next.id || first.source.observedAt !== window.count ||
      first.etfFlowPeers?.navDate !== window.nav || next.source.observedAt !== window.update ||
      next.etfFlowPeers?.navDate !== window.count || first.source.retrievedAt >= next.source.retrievedAt ||
      first.source.sha256 === next.source.sha256 || first.etfFlowPeers.historySha256 === next.etfFlowPeers.historySha256)
    return false;
  return [first, next].every(row => row.status === "available" && row.metrics.length === 3 &&
    row.failureKind === undefined && row.collectionNote === undefined && row.source.sha256 &&
    /^[a-f0-9]{64}$/.test(row.source.sha256) && row.etfFlowPeers!.observedThrough >= window.closed &&
    row.etfFlowPeers!.observedThrough <= cutoff && row.source.retrievedAt >= window.closed &&
    row.source.retrievedAt <= cutoff && Number.isFinite(Date.parse(row.source.retrievedAt)) &&
    new Date(row.source.retrievedAt).toISOString() === row.source.retrievedAt);
}
