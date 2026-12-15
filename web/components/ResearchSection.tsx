"use client";

import { Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { Activity, ArrowLeftRight, CalendarDays, ChartCandlestick, CircleHelp, Globe2, Landmark, Newspaper, Plus, Users } from "lucide-react";
import styles from "./MorningBoard.module.css";
import section from "./TopicMark.module.css";

const topics = [
  [Activity,"ocean"], [CalendarDays,"berry"], [Globe2,"lagoon"],
  [ArrowLeftRight,"jade"], [Landmark,"iris"], [Newspaper,"honey"],
  [ChartCandlestick,"ocean"], [Users,"iris"], [CircleHelp,"jade"],
] as const;

export default function ResearchSection({
  number,
  title,
  description,
  onExpand,
  fallback,
  children,
}: {
  number: string;
  title: string;
  description: string;
  onExpand: () => void;
  fallback: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [Icon,tone]=topics[Number(number)-1] ?? [Activity,"ocean"];
  // The browser can open the native disclosure before React attaches onToggle.
  const readInitialOpen = useCallback((section: HTMLDetailsElement | null) => {
    if (section) setOpen(section.open);
  }, []);
  useEffect(() => {
    if (open) onExpand();
  }, [open, onExpand]);
  return (
    <details
      suppressHydrationWarning
      ref={readInitialOpen}
      className={styles.researchSection}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <span className={section.mark} data-color={tone} aria-hidden="true"><Icon size={21}/></span>
        <span>
          <strong>{title}</strong>
          <small>{description}</small>
        </span>
        <Plus size={20} aria-hidden="true" />
      </summary>
      {open && <div className={styles.researchContents}>
        <Suspense fallback={fallback}>{children ?? fallback}</Suspense>
      </div>}
    </details>
  );
}
