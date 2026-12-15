"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import Link from "@/components/PublicationLink";

type Trail = { article: string; anchor: string; query: string };
const ArchiveContext = createContext<{
  trail: Trail | null;
  remember: (value: Trail) => void;
  compact: boolean;
  setCompact: (value:boolean) => void;
}>({ trail: null, remember: () => {}, compact:false, setCompact:()=>{} });

export function ArchiveNavigation({children}: {children: ReactNode}) {
  // Keep the search in the current archive visit, out of shared and saved article URLs.
  const [trail, remember] = useState<Trail | null>(null);
  const [compact,setCompact] = useState(false);
  return <ArchiveContext.Provider value={{trail, remember, compact,setCompact}}>{children}</ArchiveContext.Provider>;
}
export function useArchiveNavigation() {
  return useContext(ArchiveContext);
}

export function ArchiveReturn({className}: {className: string}) {
  const path = usePathname();
  const {trail} = useContext(ArchiveContext);
  const source = trail?.article === path ? trail : null;
  const query = source?.query ? "?" + new URLSearchParams({q:source.query}).toString() : "";
  return <Link className={className} replace={!!source}
    href={"/research" + query + (source ? "#" + source.anchor : "")}>
    <ArrowLeft size={15} aria-hidden="true" />
    {source?.query ? "Back to results" : "Research archive"}
  </Link>;
}
