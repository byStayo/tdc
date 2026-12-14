"use client";

import Link, { useLinkStatus } from "next/link";
import type { ComponentProps } from "react";

function Pending() {
  const { pending } = useLinkStatus();
  return pending ? <span className="sr-only" data-route-pending="" role="status">Loading page</span> : null;
}

// Long lists and the report switcher shouldn't fetch every destination on first paint.
export default function PublicationLink({ children, ...props }: ComponentProps<typeof Link>) {
  return <Link prefetch={false} {...props}>{children}<Pending /></Link>;
}
