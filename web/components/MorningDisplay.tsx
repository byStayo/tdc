"use client";

import { localDateLabel } from "@/lib/date-format";
import type { Instrument, Point } from "@/lib/consensus/types";
import styles from "./MorningBoard.module.css";

export const pct = (value: number | null) =>
  value === null ? "—" : `${Math.round(value * 100)}%`;

const numeric = new Map<number,Intl.NumberFormat>();

export const number = (value: number, decimals = 2) => {
  let format = numeric.get(decimals);
  if (!format) {
    format = new Intl.NumberFormat("en-US", {maximumFractionDigits:decimals});
    numeric.set(decimals,format);
  }
  return format.format(value);
};

export const date = (value: string) => localDateLabel(value,true);

export const datedYear = (value: string) => localDateLabel(value);

export const names: Record<Instrument, string> = {
  MARKET: "Market overview",
  SPY: "S&P 500",
  QQQ: "Nasdaq 100",
  IWM: "Small caps",
  DIA: "Dow 30",
  TLT: "Long Treasuries",
};

export function Sparkline({
  series,
  color = "var(--accent)",
  label,
  large = false,
  stepped = false,
}: {
  series: Point[];
  color?: string;
  label: string;
  large?: boolean;
  stepped?: boolean;
}) {
  if (series.length < 2)
    return <div className={styles.noChart}>No observed series</div>;
  const data = series.slice(-60),
    min = Math.min(...data.map((point) => point.value)),
    max = Math.max(...data.map((point) => point.value)),
    spread = max - min || Math.max(Math.abs(max) * 0.01, 1),
    width = 300,
    height = large ? 130 : 64;
  const xy = data.map((point, i) => [
    (i / (data.length - 1)) * (width - 8) + 4,
    height - 10 - ((point.value - min) / spread) * (height - 20),
  ]);
  const points = xy
    .flatMap(([x, y], i) =>
      stepped && i > 0 ? [`${x},${xy[i - 1][1]}`, `${x},${y}`] : [`${x},${y}`],
    )
    .join(" ");
  return (
    <svg
      className={styles.sparkline}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`${label}; ${datedYear(data[0].date)} to ${datedYear(data.at(-1)!.date)}; latest ${number(data.at(-1)!.value, 4)}`}
    >
      <path
        d={`M 4 ${height - 6} H ${width - 4}`}
        stroke="var(--border)"
        strokeDasharray="3 4"
      />
      <polyline
        points={points}
        fill="none"
        stroke={color}
        strokeWidth="2.5"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export function Divergence({
  value,
  muted = false,
}: {
  value: number | null;
  muted?: boolean;
}) {
  return (
    <div className={styles.divergence} aria-hidden="true">
      <span />
      <i
        style={{
          left: value !== null && value < 0 ? `${50 + value * 50}%` : "50%",
          width: value === null ? "0%" : `${Math.abs(value) * 50}%`,
          background: muted
            ? "var(--text-muted)"
            : value !== null && value < 0
              ? "var(--negative)"
              : "var(--positive)",
        }}
      />
    </div>
  );
}
