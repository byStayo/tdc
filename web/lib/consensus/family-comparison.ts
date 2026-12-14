import type { CommunitySample } from "../community.ts";
import type { Roadmap } from "../../scripts/product-roadmap.ts";
import { INSTRUMENTS, type Family, type Horizon, type Instrument } from "./types.ts";

type Input = Pick<Roadmap, "views" | "dailyRules">;

// Read the same saved families as the detail view. A pending study can have
// inputs even when no vote has been approved for this instrument.
export function compareFamilies({ views, dailyRules }: Input, horizon: Horizon) {
  const scopes = INSTRUMENTS.map(instrument => {
    const view = views.find(v => v.instrument === instrument && v.horizon === horizon)!;
    const tests = horizon === "daily" ? dailyRules.filter(r => r.scope === instrument &&
      r.state !== "voting" && r.state !== "retired") : [];
    return {
      instrument, view, tests,
      dated: tests.filter(t => t.state === "dated").length,
    };
  });
  const rows = scopes[0].view.families.map(({ id, label }) => ({
    id, label,
    cells: scopes.map(({ instrument, view, tests }) => {
      const reading = view.families.find(f => f.id === id)!;
      const test = tests.find(r => r.family === id);
      const readiness = !test ? "unused" : test.state === "dated" ? "dated" : "waiting";
      return { instrument, reading, test, readiness } as const;
    }),
  }));
  return { scopes, rows };
}

type Directions = Roadmap["directions"]["instruments"][number];
type DailyReading = Directions["rows"][number];
type Status = "up" | "down" | "flat" | "social" | "pending";
type Measure = { state: Status; row: DailyReading; participants?: number };
type DailyData = { count: number; cells: Map<Family, Measure> };

/** Join the issued research readings to the currently visible community sample.
 * Keep the temporary counts off the roadmap JSON and out of the issued votes. */
export function researchCoverage({ directions }: Pick<Roadmap, "directions">, active: CommunitySample | null) {
  const scopes = new Map<Instrument, DailyData>();
  for (const { instrument, rows } of directions.instruments) {
    const cells = new Map<Family, Measure>();
    if (scopes.has(instrument)) throw Error("Repeated daily research scope");
    const reading = active?.readings.find(r => r.instrument === instrument);
    for (const row of rows) {
      if (cells.has(row.id)) throw Error("Repeated daily research family");
      if (row.id === "social") {
        if (row.kind !== "pending" || row.score !== null) throw Error("Archived social reading");
        // The validated hook clears this distribution at expiry. Never project
        // a suppressed contributor count onto the cross-fund comparison.
        cells.set(row.id, reading?.distribution && reading.participants >= 10 ?
          { row, state: "social", participants: reading.participants } : { row, state: "pending" });
      } else {
        if (![1, 0, -1, null].includes(row.score) || (row.kind === "pending") !== (row.score === null))
          throw Error("Unverified daily reading");
        const state = row.score === 1 ? "up" : row.score === -1 ? "down" : row.score === 0 ? "flat" : "pending";
        cells.set(row.id, { row, state });
      }
    }
    scopes.set(instrument, { cells, count: [...cells.values()].filter(c => c.state !== "pending").length });
  }
  return scopes;
}
