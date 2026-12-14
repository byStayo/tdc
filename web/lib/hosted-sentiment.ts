import { INSTRUMENTS, type Instrument } from "./consensus/types.ts";

export const hostedSources = {
  x: {
    label: "X",
    url: "https://adanos.com/x-stock-sentiment",
    note: "Mentions count appearances on X. The buzz score also reflects engagement, distinct authors and changes in activity.",
  },
  reddit: {
    label: "Reddit",
    url: "https://adanos.com/reddit-stock-sentiment",
    note: "Mentions cover the subreddits Adanos tracks. Votes, the spread across forums and changes in activity also affect buzz.",
  },
  news: {
    label: "News",
    url: "https://adanos.com/stock-news-sentiment",
    note: "The news reading reflects publishers and stories that mention this fund. One story may appear in several outlets.",
  },
  polymarket: {
    label: "Polymarket",
    url: "https://adanos.com/polymarket-stock-sentiment",
    note: "Bullish measures the share of markets pointing up. The number of markets, trades, volume and liquidity affect buzz.",
  },
  market: {
    label: "Market gauge",
    url: "https://adanos.com/stock-market-sentiment-index",
    note: "The gauge ranks sentiment on X and Reddit against each platform’s own history.",
  },
} as const;

export type Channel = keyof typeof hostedSources;
export type HostedView = { fund: Instrument; channel: Channel; theme: "dark" | "light" };
export const fundChannels = ["x", "reddit", "news", "polymarket"] as const;
export const sentimentSandbox = "allow-scripts allow-popups allow-popups-to-escape-sandbox";

export function hostedQuery({ fund, channel, theme }: HostedView) {
  return new URLSearchParams({ fund, channel, theme }).toString();
}

export function parseHostedView(search: string): HostedView | null {
  const params = new URLSearchParams(search);
  const fund = INSTRUMENTS.find(id => id === params.get("fund"));
  const channel = fund === "MARKET"
    ? (params.get("channel") === "market" ? "market" : null)
    : fundChannels.find(id => id === params.get("channel"));
  const theme = params.get("theme");
  if (!fund || !channel || (theme !== "dark" && theme !== "light") || params.size !== 3) return null;
  return { fund, channel, theme };
}

// A sandboxed child has an opaque origin. Only the mounted window may change
// its own display height. Never accept a ticker, HTML, URL or reading from it.
export function hostedSize(
  event: Pick<MessageEvent, "source" | "origin" | "data">,
  expected: MessageEventSource | null,
): number | null {
  if (!expected || event.source !== expected || event.origin !== "null") return null;
  const data: unknown = event.data;
  if (!data || typeof data !== "object") return null;
  const msg = data as Record<string, unknown>;
  if (msg.type !== "tdc-hosted-size" || msg.version !== 1 || Object.keys(msg).length !== 3) return null;
  return typeof msg.height === "number" && Number.isInteger(msg.height) && msg.height >= 100 && msg.height <= 720
    ? msg.height : null;
}
