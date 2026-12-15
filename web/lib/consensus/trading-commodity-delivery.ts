/** Private continuity check only. Never supplies a price to the issue, study or ledger. */
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { closingInputs, closingSources, readClosingTask } from "./closing-inputs.ts";
import { exchangeSession, exchangeSessions } from "./exchange-calendar.ts";
import { priorRegularDay } from "./regular-daily-delivery.ts";
import { digest } from "./history.ts";
import { nativeCapture } from "./kibot-session-witnesses.ts";
import { RANGE_FUNDS, type RangeFund } from "./regular-session-range.ts";
import { checkTradingCommodity, currentTradingCommodity, OfflinePriceReplayTimeout, retainedTradingCommodity } from "./trading-commodity.ts";

type Pages = Awaited<ReturnType<typeof retainedTradingCommodity>>;
type Endpoint = { fund: RangeFund; session: string; open: number; close: number; cash: boolean };
const failed = () => { throw Error("Daily price check requires matching five-fund originals"); };

function valid(pages: Pages, through: string) {
  if (pages.length !== RANGE_FUNDS.length || !exchangeSession(through)) failed();
  const calendar = pages[0].bars.map(b => b.session);
  if (calendar.length !== 15 || calendar.at(-1) !== through || calendar.some((s,i) =>
    !exchangeSession(s) || (i && s <= calendar[i-1])) ||
    exchangeSessions(calendar[0],through).join() !== calendar.join()) failed();
  for (const [i,p] of pages.entries()) {
    if (p.fund !== RANGE_FUNDS[i] || !/^[a-f0-9]{64}$/.test(p.sha256) || p.bars.length !== calendar.length ||
      p.bars.some((v,j) => v.session !== calendar[j] || ![v.open,v.close].every(x => Number.isFinite(x) && x>0))) failed();
  }
  return calendar;
}

export function comparedPages(pages: Pages, through: string, previous: Pages | null) {
  const dates = valid(pages, through);
  if (!previous) return null;
  const old = valid(previous,dates[13]);
  if (dates.slice(0,-1).some((day,i) => day !== old[i+1])) failed();
  const changes = pages.flatMap((page,i) => page.bars.slice(0,-1).flatMap((b,j) => {
    const prior = previous[i].bars[j+1];
    const open = b.open !== prior.open, close = b.close !== prior.close;
    return open || close ? [{fund:page.fund,session:b.session,open,close}] : [];
  }));
  return { compared:(dates.length-1)*pages.length, priorThrough:dates[13],
    previous:digest(previous.map(p=>p.sha256)), changes };
}

export function comparedEndpoints(pages: Pages, through: string, controls: Endpoint[]) {
  valid(pages, through);
  if (controls.length !== pages.length) failed();
  return pages.map((p,i) => {
    const native = controls[i], row = p.bars[14];
    if (native.fund !== p.fund || native.session !== through || typeof native.cash !== "boolean" ||
        ![native.open,native.close].every(x => Number.isFinite(x) && x>0)) failed();
    // A purchase at the opening on an ex-date does not earn that payment.
    const openOK = Math.abs(row.open/native.open-1)*1e4 <= 3+1e-10;
    const closeOK = Math.abs(row.close/native.close-1)*1e4 <= 15+1e-10;
    const sameDirection = Math.sign(row.close-row.open) === Math.sign(native.close-native.open);
    return { fund:p.fund, openEqual:row.open===native.open, closeEqual:row.close===native.close,
      exDate:native.cash, sameDirection, openOK, closeOK, withinLimits:openOK && closeOK && sameDirection };
  });
}

async function previousPages(root: string, day: string, asOf: string) {
  const dir = join(root,".consensus/private-trading-commodity",day);
  const info = await lstat(dir).catch(error => { if(error.code === "ENOENT") return null; throw error; });
  if (!info) return null;
  if (!info.isDirectory() || info.mode & 0o077) failed();
  return retainedTradingCommodity(root,day,asOf);
}

async function againstNative(root: string, through: string, pages: Pages, asOf: string) {
  const task = await readClosingTask(root, through);
  if (!task || task.body.checkedAt > asOf) return null;
  // This reopens the immutable issue, witness, issuer and both post-close bases.
  // Never request new prices or start a study to fill this comparison.
  const { body, sha256 } = await closingInputs(root, through, false);
  if (task.sha256 !== sha256 || body.session !== through) failed();
  const rows: Endpoint[] = [];
  for (const {fund,cash} of body.funds) {
    const {bar,stamp} = await nativeCapture(join(closingSources(root),through),fund,through,false,async()=>failed());
    if (stamp.capturedAt > body.checkedAt) failed();
    rows.push({ fund, cash, session:bar.session, open:bar.open, close:bar.close });
  }
  return { edition:body.edition, observedAt:body.observedAt, sha256,
    funds:comparedEndpoints(pages,through,rows) };
}

/** Both controls have independent failure states. A source outage never erases a verified delivery. */
export async function checkDatedDelivery(root:string, online=false, cutoff=new Date().toISOString(), savedDay?:string) {
  if (savedDay && (online || !/^\d{4}-\d\d-\d\d$/.test(savedDay) || !exchangeSession(savedDay) ||
      cutoff > new Date().toISOString() || savedDay > priorRegularDay(cutoff))) failed();
  const {through,checkedAt,pages} = savedDay ?
    {through:savedDay,checkedAt:cutoff,pages:await retainedTradingCommodity(root,savedDay,cutoff)} :
    await currentTradingCommodity(root,online,cutoff);
  const dates=valid(pages,through);
  const overlap = await previousPages(root,dates[13],checkedAt)
    .then(prior=>comparedPages(pages,through,prior)).catch(()=>"review" as const);
  const native = await againstNative(root,through,pages,checkedAt).catch(()=>"review" as const);
  const review = overlap==="review" || native==="review" || !!overlap?.changes.length ||
    !!native?.funds.some(f=>!f.withinLimits);
  const body = { scope:"private_table_delivery" as const, source:"https://trading-commodity.com",
    through,from:dates[0], sessions:dates.length, funds:pages.length, pages:digest(pages.map(p=>p.sha256)),
    native, overlap, review, settlements:0 as const, trained:false as const };
  return { ...body, checkedAt, identity:digest(body) };
}
export type DatedDelivery = Awaited<ReturnType<typeof checkDatedDelivery>>;

/** Capture once before depending on the consolidated feed. Reuse only the
 * exact saved pages on every subsequent comparison. Do not downgrade a
 * control failure to a successful Market History check. */
export async function preparePriceTables(root:string, regularReady:boolean, online=false, asOf=new Date().toISOString()) {
  if (regularReady) {
    try {
      const report = await checkTradingCommodity(root, online, asOf);
      return {status:"checked" as const, ...report};
    } catch (error) {
      if (error instanceof OfflinePriceReplayTimeout) throw error;
    }
  }
  // The primary check acquires the tables before consulting its reference.
  // On any exception above, never make another visit or use failed controls.
  const retryAt = online ? new Date().toISOString() : asOf;
  if (priorRegularDay(asOf)!==priorRegularDay(retryAt)) failed();
  const delivery = await checkDatedDelivery(root, online && !regularReady, retryAt);
  return { ...delivery, status:regularReady ? "regular_check_incomplete" as const : "regular_daily_unavailable" as const };
}
