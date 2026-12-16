"use client";

import { useMemo } from "react";
import type { Instrument, Snapshot } from "@/lib/consensus/types";
import { directionalPanel, panelBalance } from "@/lib/consensus/directional-panel";
import { useCurrentCommunity } from "./CommunityPanel";
import { DirectionalReadings } from "./DirectionalPanel";

// Build from the selected issue only after this disclosure opens. Community
// samples have their own expiry and must never enter the published totals.
export default function DailyReadings({snapshot, instrument}: {snapshot: Snapshot; instrument: Instrument}) {
  const community = useCurrentCommunity();
  const panel = useMemo(()=>{
    const rows = directionalPanel(snapshot, instrument);
    return {rows, totals:panelBalance(rows)};
  },[snapshot,instrument]);
  return <DirectionalReadings {...panel} community={community} instrument={instrument} cutoff={snapshot.cutoff}/>;
}
