"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { readDisplayEdition, unpackEdition, type DisplayEdition } from "@/lib/edition-display";
import type { HistoryEntry, Snapshot } from "@/lib/consensus/types";

// Keep the current edition and the chosen archive entry independent. A slower
// source request must never take the reader out of a historical edition.
export function useEdition(id: string, history: HistoryEntry[], inline: DisplayEdition | null) {
  const supplied = useMemo(() => inline ? unpackEdition(inline) : null, [inline]);
  const [latest, setLatest] = useState<Snapshot | null>(null);
  const [selected, setSelected] = useState<Snapshot | null>(null);
  const [failed, setFailed] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [loading, setLoading] = useState(false);
  const sourceRequest = useRef(false);
  const choice = useRef(0);
  const recent = useRef(new Map<string,Promise<Snapshot>>());
  const snapshot = selected ?? supplied ?? latest;

  const loadSources = useCallback(async () => {
    if (snapshot || sourceRequest.current) return;
    const entry = history.find(item => item.id === id);
    if (!entry) { setFailed(true); return; }
    sourceRequest.current = true;
    setFailed(false);
    try { setLatest(await readDisplayEdition(entry)); }
    catch { setFailed(true); }
    finally { sourceRequest.current = false; }
  }, [history, id, snapshot]);

  async function chooseIssue(nextId: string) {
    const request = ++choice.current;
    setHistoryError("");
    if (nextId === id) {
      setSelected(null);
      setLoading(false);
      return true;
    }
    const entry = history.find(item => item.id === nextId);
    if (!entry) { setLoading(false); return false; }
    setLoading(true);
    try {
      // A reader comparing two archived issues can go back and forth
      // without downloading and checking the same immutable file again.
      const cache = recent.current;
      const key = entry.id + ":" + entry.sha256;
      const issue = cache.get(key) ?? readDisplayEdition(entry);
      cache.delete(key);
      cache.set(key,issue);
      if (cache.size > 2) cache.delete(cache.keys().next().value!);
      const next = await issue.catch(error=>{
        if (cache.get(key) === issue) cache.delete(key);
        throw error;
      });
      if (request !== choice.current) return false;
      setSelected(next);
      return true;
    } catch {
      if (request === choice.current) setHistoryError("Couldn’t load and verify that edition. Try again.");
      return false;
    } finally {
      if (request === choice.current) setLoading(false);
    }
  }

  return { snapshot, loadSources, failed, historyError, loading, chooseIssue };
}
