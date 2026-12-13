import { join } from "node:path";
import { durableJSON } from "../lib/publication-storage.ts";

/** Publish in a new, isolated pre-approval checkout, including its version file. */
export function seedReleaseBook(root: string) {
  return durableJSON(join(root, "lib/consensus/daily-rule-releases.json"), [], true);
}
