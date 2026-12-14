import type { Metadata } from "next";
import { siteUrl } from "./site";

export function pageMetadata(path: string, subject: string, description: string): Metadata {
  const siteName = "The Daily Consensus";
  const title = subject + " | " + siteName;
  return {
    title, description, alternates: { canonical: path },
    openGraph: { title, description, siteName, locale: "en_US", type: "website", url: new URL(path, siteUrl) },
    twitter: { card: "summary", title, description },
  };
}
