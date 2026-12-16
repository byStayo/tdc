"use client";

import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import styles from "./MorningBoard.module.css";
import type { Horizon, Consensus } from "@/lib/consensus/types";

export default function OutlookSection({ horizon, consensus }: {
  horizon: Horizon;
  consensus: Consensus;
}) {
  const supportive = consensus.families
    .filter((item) => item.score !== null && item.score > 0.1)
    .sort((a, b) => b.score! - a.score!)
    .slice(0, 3);
  const defensive = consensus.families
    .filter((item) => item.score !== null && item.score < -0.1)
    .sort((a, b) => a.score! - b.score!)
    .slice(0, 3);
  const describeFamilies = (items: typeof supportive) =>
    items.length
      ? items.map((item) => item.label.toLowerCase()).join(", ")
      : "No family currently clears the directional threshold";
  return <>
    <section className={styles.scenario}>
      <div>
        <span className={styles.eyebrow}>
          {consensus.abstain
            ? "CONDITIONS TO WATCH · CALL WITHHELD"
            : "BUILD YOUR PLAN"}
        </span>
        <h2>
          {horizon === "daily"
            ? "Daily outlook"
            : `${horizon === "weekly" ? "The week" : "The month"} ahead: conditions, not certainty.`}
        </h2>
      </div>
      <div>
        <p>
          <ArrowUpRight
            className={consensus.abstain ? styles.muted : styles.up}
            size={20}
          />
          <span>
            <strong>Constructive conditions</strong>
            {describeFamilies(supportive)}
            {supportive.length
              ? " leaned supportive under the rules at publication."
              : "."}{" "}
            Inspect their observation dates and assumptions before
            using them in a plan.
          </span>
        </p>
        <p>
          <ArrowDownRight
            className={consensus.abstain ? styles.muted : styles.down}
            size={20}
          />
          <span>
            <strong>Defensive conditions</strong>
            {describeFamilies(defensive)}
            {defensive.length
              ? " leaned defensive under the rules at publication."
              : "."}{" "}
            Disagreement is part of the setup, not an input to
            discard.
          </span>
        </p>
        <p className={styles.finePrint}>
          {consensus.abstain &&
            "These partial inputs do not qualify as a trade setup. "}
          Daily, weekly and monthly views use distinct change windows.
          Numeric return projections remain unavailable until a model
          passes historical and prospective evaluation.
        </p>
      </div>
    </section>
  </>;
}
