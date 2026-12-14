"use client";

import { useEffect, useRef, type ComponentPropsWithoutRef } from "react";

// For selecting a view only. Links, form actions and stored preferences
// keep their usual behavior. Wait for effects so the router has subscribed
// to History changes before applying a choice made during startup.
export default function ReaderChoice(props: Omit<ComponentPropsWithoutRef<"button">, "type" | "form">) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    ref.current?.removeAttribute("data-reader-choice");
  }, []);
  return <button {...props} type="button" ref={ref} data-reader-choice="" />;
}
