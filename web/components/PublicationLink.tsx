"use client";

import Link, { useLinkStatus } from "next/link";
import { useEffect, useRef, useState, type ComponentProps } from "react";

function Pending() {
  const { pending } = useLinkStatus();
  return pending ? <span className="sr-only" data-route-pending="" role="status">Loading page</span> : null;
}

type LinkProps = ComponentProps<typeof Link>;

// Only prepare a named destination when someone lingers on it. In particular,
// don't load a row of reports or the archive on every page visit.
function IntentLink({ children, ...props }: LinkProps) {
  const timer = useRef<number | undefined>(undefined);
  const [target, setTarget] = useState<LinkProps["href"]>();
  function cancel() {
    window.clearTimeout(timer.current);
    setTarget(undefined);
  }
  function prepare() {
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (props["aria-current"] || connection?.saveData || connection?.effectiveType?.endsWith("2g")) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setTarget(props.href), 140);
  }
  useEffect(() => () => window.clearTimeout(timer.current), [props.href]);
  return <Link {...props} prefetch={target === props.href}
    onPointerEnter={e=>{props.onPointerEnter?.(e);if(e.pointerType==="mouse")prepare()}}
    onPointerLeave={e=>{props.onPointerLeave?.(e);cancel()}}
    onFocus={e=>{props.onFocus?.(e);if(e.currentTarget.matches(":focus-visible"))prepare()}}
    onBlur={e=>{props.onBlur?.(e);cancel()}}>
    {children}<Pending />
  </Link>;
}

export default function PublicationLink({ children, prefetchOnIntent, ...props }: LinkProps & {prefetchOnIntent?: boolean}) {
  if (prefetchOnIntent) return <IntentLink {...props}>{children}</IntentLink>;
  return <Link prefetch={false} {...props}>{children}<Pending /></Link>;
}
