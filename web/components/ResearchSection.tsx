"use client";

import { Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { Plus } from "lucide-react";
import styles from "./MorningBoard.module.css";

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
        <span className={styles.researchNumber}>{number}</span>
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
