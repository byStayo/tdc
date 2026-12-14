import type { ReactNode } from "react";
import { ArchiveNavigation } from "./ArchiveNavigation";

export default function ArchiveLayout({children}: {children: ReactNode}) {
  return <ArchiveNavigation>{children}</ArchiveNavigation>;
}
