import { cp, mkdir, symlink, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { durableJSON } from "../lib/publication-storage.ts";

/** Publish in a new, isolated pre-approval checkout, including its version file. */
export function seedReleaseBook(root: string) {
  return durableJSON(join(root, "lib/consensus/daily-rule-releases.json"), [], true);
}

/** A copied evaluator runs outside the repository's package tree. Share its
 * installed ZIP reader, while keeping the copied library and all ledgers local. */
export async function copyPublisherLibrary(root: string, legacy = false) {
  await cp(new URL("../lib", import.meta.url), join(root, "lib"), {
    recursive: true, filter: source => !legacy || basename(source)!=="daily-rule-releases.json",
  });
  // The evaluator follows the same paired-flow policy as the owner board.
  // Copy only that pinned input, keeping the fixture free of publisher data.
  await mkdir(join(root, "scripts"));
  await cp(new URL("../scripts/pair-flow-plan.json", import.meta.url), join(root, "scripts/pair-flow-plan.json"));
  const dependencies = join(root, "node_modules");
  await mkdir(dependencies);
  await writeFile(join(dependencies, ".gitignore"), "*\n");
  await symlink(new URL("../node_modules/fflate", import.meta.url), join(dependencies, "fflate"), "junction");
}

/** Keep the child evaluator on the same initial engine as its synthetic ledgers. */
export async function copyLegacyLibrary(root:string) {
  await copyPublisherLibrary(root, true);
  await seedReleaseBook(root);
}
