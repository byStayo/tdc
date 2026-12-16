type Results<T extends readonly (() => unknown)[]> = {
  -readonly [K in keyof T]: Awaited<ReturnType<T[K]>>;
};

/**
 * Start a limited number of source groups. A queued reader creates its
 * own connection timeout only when it starts. Keep the declared order
 * regardless of which provider finishes first.
 */
export async function collectSources<const T extends readonly (() => unknown)[]>(tasks: T): Promise<Results<T>> {
  const rows: unknown[] = new Array(tasks.length);
  let next = 0;
  let failure: { error: unknown } | undefined;
  async function worker() {
    while (!failure && next < tasks.length) {
      const index = next++;
      try {
        rows[index] = await tasks[index]();
      } catch (error) {
        // Expected outages are normal results from each collector. A thrown
        // error is fatal. Drain started writes before releasing any lock.
        failure ??= {error};
      }
    }
  }
  await Promise.all(Array.from({length: Math.min(5, tasks.length)}, worker));
  if (failure) throw failure.error;
  return rows as Results<T>;
}
