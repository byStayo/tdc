import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { runPrivateBluesky, type PrivateBlueskyOperation } from "../lib/bluesky-private.ts";
import { BlueskyFailure, blueskyFailureReport } from "../lib/consensus/bluesky-failure.ts";

async function operationFrom(args: string[]): Promise<PrivateBlueskyOperation> {
  if (args[0] === "--ranked-day" && args.length === 1) return { kind: "ranked-day" };
  if (args[0] === "--publish-ranked-day" && args.length === 1) return { kind: "publish-ranked-day" };
  if (args[0] === "--market-day" && args.length === 1) return { kind: "market-day" };
  if (args[0] === "--publish-market-day" && args.length === 1) return { kind: "publish-market-day" };
  if (args[0] === "--fund-coverage" && args.length === 1) return { kind: "fund-coverage" };
  if (args[0] === "--fund-day" && args.length === 1) return { kind: "fund-day" };
  if (args[0] === "--market-depth" && args.length === 1) return { kind: "market-depth" };
  if (args[0] === "--market-feeds" && args.length === 1) return { kind: "market-feeds" };
  if (args[0] === "--publish" && args.length === 1) return { kind: "publish" };
  if (args[0] === "--invalidate" && args.length === 1) return { kind: "invalidate" };
  if (args[0] === "--exclude-stdin" && args.length === 1) {
    // Verified report subject via stdin, never account identifiers in argv or logs.
    let input = "";
    for await (const chunk of process.stdin) {
      input += chunk;
      if (input.length > 2048) throw new BlueskyFailure("invalid_arguments");
    }
    return { kind: "exclude", identifier: input.trim() };
  }
  if (args.length === 2 && ["--recent-seconds", "--text-recent-seconds"].includes(args[0]))
    return { kind: "collect", recentSeconds: Number(args[1]), compressed: args[0] === "--recent-seconds" };
  if (args.length === 0 || (args.length === 2 && args[0] === "--seconds")) {
    return { kind: "collect", seconds: args.length ? Number(args[1]) : 120 };
  }
  throw new BlueskyFailure("invalid_arguments");
}

export async function runPrivateBlueskyCommand(root: string, args: string[]): Promise<number> {
  try {
    const summary = args.length === 2 && ["--market-feeds","--market-day","--ranked-day"].includes(args[0]) && args[1] === "--summary";
    const operation = await operationFrom(summary ? args.slice(0, 1) : args);
    const result = await runPrivateBluesky(root, operation);
    const diagnostic = operation.kind==="ranked-day" ? "bluesky-ranked-day" : operation.kind === "market-day" ? "bluesky-market-day" : "bluesky-market-feeds";
    console.log(JSON.stringify(summary ? { diagnostic, status: result.status, published: false } : result));
    return operation.kind === "fund-coverage" && result.status !== "sampled" ? 2 : 0;
  } catch (error) {
    console.error(JSON.stringify(blueskyFailureReport(error)));
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  process.exitCode = await runPrivateBlueskyCommand(root, process.argv.slice(2));
}
