import type { Roadmap } from "../../scripts/product-roadmap.ts";
import { INSTRUMENTS, type Horizon } from "./types.ts";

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
