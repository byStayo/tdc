import { publicDate } from "../public-normalization.ts";
import type { Point } from "./types.ts";

export const ECB_FIXES="https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml";
export function ecbPoints(xml: string): Map<string, Point[]> {
  const result = new Map<string, Point[]>();
  for (const match of xml.matchAll(
    /<Cube\s+time=['"](\d{4}-\d{2}-\d{2})['"]\s*>([\s\S]*?)<\/Cube>/g,
  )) {
    for (const value of match[2].matchAll(
      /<Cube\s+currency=['"]([A-Z]{3})['"]\s+rate=['"]([0-9.]+)['"]\s*\/>/g,
    )) {
      if (
        !publicDate(match[1]) ||
        !Number.isFinite(Number(value[2])) ||
        Number(value[2]) <= 0
      )
        continue;
      result.set(value[1], [
        ...(result.get(value[1]) ?? []),
        { date: match[1], value: Number(value[2]) },
      ]);
    }
  }
  for (const points of result.values())
    points.sort((a, b) => a.date.localeCompare(b.date));
  return result;
}
export const FX_CURRENCIES = ["EUR", "JPY", "GBP", "CHF", "CAD", "AUD", "CNY"] as const;
