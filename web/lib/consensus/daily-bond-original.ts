import { bondFxAnchor, dailyBondInput, type BondFamily } from "./daily-bond-point.ts";
import { dailyRuleWindow, nextRuleTarget } from "./daily-rule-features.ts";
import { validateDealerOutlook } from "./dealer-auction-outlook.ts";
import { verifyDealerOriginals } from "./dealer-auction-source.ts";
import { verifyTltAuctionOriginals } from "./tlt-auction-source.ts";
import { validateAuctionTrend } from "./tlt-auction-trend.ts";
import { verifyCurrencyOriginal } from "./tlt-currency-source.ts";
import { validateBuyback } from "./treasury-buybacks.ts";
import { verifyBuybackOriginals } from "./treasury-buybacks-source.ts";
import type { Snapshot } from "./types.ts";

/** Replay retained evidence at the edition cutoff. The derived FX anchor
 * cannot stand in for either the underlying closing trade or the ECB table. */
export async function verifyBondInput(root: string, family: BondFamily, snapshot: Snapshot): Promise<void> {
  const target = nextRuleTarget(snapshot.issuedAt);
  const window = target && dailyRuleWindow(target);
  const signals = snapshot.signals.filter(s => s.id !== bondFxAnchor);
  if (!window || snapshot.signals.length - signals.length > 1 ||
      !dailyBondInput(family, { ...snapshot, signals }, window.prior.session, window.target.openAt))
    throw Error("No eligible TLT input for the next opening");
  const { cutoff } = snapshot;
  if (family === "analysts") {
    validateDealerOutlook(signals, cutoff);
    // The current NY-day index selects the PDF pair. Replay verifies the
    // first immutable PDF receipt and both surveys for the same fiscal year.
    await verifyDealerOriginals(root, signals, cutoff);
  } else if (family === "liquidity") {
    validateBuyback(signals, cutoff);
    await verifyBuybackOriginals(root, signals, cutoff);
  } else {
    validateAuctionTrend(signals, cutoff);
    await verifyCurrencyOriginal(root, snapshot);
    await verifyTltAuctionOriginals(root, signals, cutoff);
  }
}
