import { cp } from "node:fs/promises";
import { basename, join } from "node:path";
import { durableJSON } from "../lib/publication-storage.ts";

/** Publish in a new, isolated pre-approval checkout, including its version file. */
export function seedReleaseBook(root: string) {
  return durableJSON(join(root, "lib/consensus/daily-rule-releases.json"), [], true);
}

/** Keep the child evaluator on the same initial engine as its synthetic ledgers. */
export async function copyLegacyLibrary(root:string) {
  await cp(new URL("../lib", import.meta.url), join(root, "lib"), {
    recursive: true, filter: source => basename(source)!=="daily-rule-releases.json",
  });
  await seedReleaseBook(root);
}
