// Use only for immutable inputs shipped alongside the application. A new
// deployment starts a fresh module. Never store time-relative status, request
// data, or a failed calculation here.
export function publicationValue<T>(build: () => T, reuse = process.env.NODE_ENV === "production") {
  let entry: { value: T } | undefined;
  return () => {
    if (!reuse) return build();
    if (entry) return entry.value;
    const value = build();
    entry = { value };
    if (value instanceof Promise) {
      value.catch(() => { if (entry?.value === value) entry = undefined; });
    }
    return value;
  };
}
