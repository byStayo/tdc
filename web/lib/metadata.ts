import { shareKey } from "./share";
import type { Metadata } from "next";
import { siteUrl } from "./site";

export function pageMetadata(path: string, subject: string, description: string): Metadata {
  const siteName = "The Daily Consensus";
  const title = subject + " | " + siteName;
  const image = siteUrl + "/share/" + shareKey(path);
  return {
    title, description, alternates: { canonical: path },
    openGraph: { title, description, siteName, locale: "en_US", type: "website", url: new URL(path, siteUrl),
      images: [{url: image, width: 1200, height: 630, alt: subject}] },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}
