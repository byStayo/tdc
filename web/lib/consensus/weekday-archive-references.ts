import { marketParquetDailyPolicy } from "./marketparquet-daily.ts";
import { freeMarketHistoryBalance } from "./market-history-boundaries.ts";
import { prepareArchiveControls } from "./private-archive-controls.ts";
import { readPrivatePriceQueue } from "./private-price-queue.ts";

// After the draft and the existing closing studies, fill only the independent
// side of ordinary, pre-registered dates. No archive download or settlement.
type Hooks = {
  policy?: typeof marketParquetDailyPolicy;
  queue?: typeof readPrivatePriceQueue;
  check?: typeof prepareArchiveControls;
  fetcher?: typeof fetch;
  signal?: AbortSignal;
};

export async function weekdayArchiveReferences(root: string, baseEdition: string,
  mode: { weekday: boolean; freePriceAccount: boolean }, hooks: Hooks = {}) {
  if (!mode.weekday || !mode.freePriceAccount) return undefined;
  if (typeof baseEdition !== "string" || !/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(baseEdition))
    throw Error("Missing reference base edition");
  const policy = hooks.policy ?? marketParquetDailyPolicy;
  const enrolled = await policy(root);
  if (!enrolled) return { status: "unregistered" as const };
  const { registeredAt } = enrolled;
  const asOf = new Date().toISOString();
  const queue = await (hooks.queue ?? readPrivatePriceQueue)(root, asOf, registeredAt, baseEdition);
  if (queue.edition !== baseEdition || queue.registeredAt !== registeredAt || queue.asOf !== asOf)
    throw Error("Reference queue differs from the registered edition");

  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(45_000), ...(hooks.signal ? [hooks.signal] : [])]);
  let directories = 0, allowanceChecks = 0, dataRequests = 0;
  let stopped: "registration" | "allowance" | "request_limit" | null = null;
  const hold = (reason: NonNullable<typeof stopped>): never => {
    stopped = reason;
    controller.abort();
    throw Error("Independent archive visit stopped");
  };
  const request: typeof fetch = async (input, init) => {
    signal.throwIfAborted();
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== "https://getmarkethistory.com" || url.username || url.password ||
        (init?.method ?? "GET") !== "GET" || init?.redirect !== "error" || init?.credentials !== "omit")
      throw Error("Unexpected reference request");
    const directory = /^\/api\/v1\/stocks\/us\/(SPY|QQQ|IWM|DIA|TLT)$/.test(url.pathname);
    const allowance = url.pathname === "/query/v1/fee-rules";
    if (!directory && !allowance && !/^\/query\/v1\/(corporate-actions|bars\/stocks\/us\/(SPY|QQQ|IWM|DIA|TLT)\/1h)$/.test(url.pathname))
      throw Error("Unexpected reference path");
    if (directory === new Headers(init?.headers).has("authorization")) throw Error("Unexpected reference access");
    const current = await policy(root).catch(() => null);
    if (current?.registeredAt !== registeredAt || current.control !== "market-history") hold("registration");
    // Two sessions per fund. Each uses two balance reads, four hourly
    // grids and one cash/split record. Share only the public directory.
    if (directories + allowanceChecks + dataRequests >= 75) hold("request_limit");
    if (directory) directories++;
    else if (allowance) allowanceChecks++;
    else dataRequests++;
    signal.throwIfAborted();
    const response = await (hooks.fetcher ?? fetch)(input, init);
    if (allowance && response.ok) {
      let enough = false;
      try { enough = freeMarketHistoryBalance(response.headers) >= 11_000; }
      catch { /* A mixed or unknown balance cannot be used. */ }
      if (!enough) {
        await response.body?.cancel().catch(() => undefined);
        hold("allowance");
      }
    }
    return response;
  };
  const result = await (hooks.check ?? prepareArchiveControls)(root, queue, true, undefined, undefined, {signal, request});
  const current = await policy(root);
  if (current?.registeredAt !== registeredAt || current.control !== "market-history")
    return {status:"registration_changed" as const, directories, allowanceChecks, dataRequests};
  const status = stopped || (signal.aborted ? "deferred" :
    result.jobs.some(j => j.state === "review") ? "review" :
    result.jobs.length === result.verified ? "checked" : "pending");
  return {status, edition: baseEdition, directories, allowanceChecks, dataRequests, ...result};
}
