/** In-memory coverage check. Never feeds the social label set or the publisher. */
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { marketInstruments, MINIMUM_PARTICIPANTS, xStanceAnalysis } from "../lib/consensus/bluesky.ts";
import { socialTextKey } from "../lib/consensus/social-annotation-source.ts";

const funds = ["SPY", "QQQ", "IWM", "DIA", "TLT"] as const;
type Fund = typeof funds[number];
type Item = { author: string; id: string; at: number; text: string };
const day = 86_400_000;
const epoch = Date.parse("2006-03-21T00:00:00Z");
const check = (condition: unknown) => {
  if (!condition) throw Error("Community Archive coverage needs source review");
};
const fingerprint = (text: string) => createHash("sha256").update(text).digest("hex");

export function archiveCoverage(items: Item[], through: number) {
  check(Number.isSafeInteger(through) && through > epoch);
  const unique = new Map<string, Item>();
  for (const item of items) {
    check(/^[a-f0-9]{64}$/.test(item.author) && /^\d{1,24}$/.test(item.id) &&
      Number.isSafeInteger(item.at) && item.at >= epoch && item.at < through &&
      typeof item.text === "string" && item.text.length > 0 && item.text.length <= 50_000);
    const prior = unique.get(item.id);
    check(!prior || (prior.author === item.author && prior.at === item.at && prior.text === item.text));
    unique.set(item.id, item);
  }
  type Candidate = { at: number; author: string; id: string; canonical: string; direct: boolean; clear: boolean };
  const matches = new Map<Fund, Candidate[]>(funds.map(f => [f, []]));
  for (const item of unique.values()) {
    const text = socialTextKey("x", item.text);
    if (/^(?:RT\b|MT\b|@)|(?:twitter|x)\.com\/\S+\/status\/\d+|(?:^|\s)via\s+@/i.test(text)) continue;
    const subjects = marketInstruments(item.text, "x").filter(symbol => symbol !== "MARKET");
    if (subjects.length !== 1) continue;
    const fund = subjects[0] as Fund;
    const direct = new RegExp("(?:^|[^A-Za-z0-9_])\\$" + fund + "\\b", "i")
      .test(text.replace(/https?:\/\/\S+/gi, " "));
    const stance = xStanceAnalysis(item.text).cues[fund];
    const canonical = fingerprint(text.replace(/https?:\/\/\S+/gi, " ").trim().replace(/\s+/g, " ").toLowerCase());
    matches.get(fund)!.push({ at: item.at, author: item.author, id: item.id, canonical, direct,
      clear: stance === "upward" || stance === "downward" });
  }

  // A subject hit is a candidate for review. It is never an independent
  // label. Withhold exact counts for all small groups, including subgroups.
  const count = (n: number) => n < MINIMUM_PARTICIPANTS ? null : n;
  return funds.map(fund => {
    const candidates = matches.get(fund)!;
    candidates.sort((a, b) => b.at - a.at || b.id.localeCompare(a.id));
    function window(from: number, directOnly: boolean) {
      const authors = new Set<string>();
      const latest = candidates.filter(post => {
        if (post.at < from || (directOnly && !post.direct) || authors.has(post.author)) return false;
        authors.add(post.author);
        return true;
      });
      const copies = new Map<string, number>();
      for (const { canonical: key } of latest) copies.set(key, (copies.get(key) ?? 0) + 1);
      const independent = latest.filter(row => copies.get(row.canonical) === 1);
      return { authors: count(independent.length), explicit: count(independent.filter(r => r.clear).length) };
    }
    return { fund, lastDay: window(through - day, true), lastMonth: window(through - 30 * day, true),
      archive: window(epoch, true), includingIndex: window(epoch, false) };
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    check(process.argv.length === 3 && process.argv[2] === "--private-pipe" && !process.stdin.isTTY);
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of process.stdin) {
      size += part.length;
      check(size <= 32_000_000);
      parts.push(part);
    }
    const packet = JSON.parse(Buffer.concat(parts).toString("utf8"));
    console.log(JSON.stringify(archiveCoverage(packet.rows, packet.through)));
  } catch {
    console.error("Private coverage could not be confirmed.");
    process.exitCode = 2;
  }
}
