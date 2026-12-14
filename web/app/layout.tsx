import type { Metadata } from "next";
import { headers } from "next/headers";
import localFont from "next/font/local";
const bodyFont = localFont({
  src: "./fonts/Manrope-Variable.woff2",
  variable: "--font-body",
  display: "swap",
  weight: "200 800",
});
const displayFont = localFont({
  src: "./fonts/SpaceGrotesk-Variable.woff2",
  variable: "--font-display",
  display: "swap",
  weight: "300 700",
});
import { siteUrl } from "@/lib/site";
import { archiveGroups, archivePath, archiveDate } from "@/lib/archive";
import { archiveDisplayTitle } from "@/lib/archive-title";
import { ReaderProvider } from "@/components/ReaderTools";
import "./globals.css";
const articles: [string,string,string][] = archiveGroups.map(([item]) => [
  archivePath(item.id), archiveDisplayTitle(item), "Archive · "+archiveDate(item.publishedAt)
]);
export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
};
const themeInit = `try{var t=localStorage.getItem('tdc-theme');document.documentElement.dataset.theme=t==='light'||(t!=='dark'&&!matchMedia('(prefers-color-scheme: dark)').matches)?'light':'dark'}catch{}`;
export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html
      lang="en"
      className={`${bodyFont.variable} ${displayFont.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: themeInit }} />
      </head>
      <body><ReaderProvider articles={articles}>{children}</ReaderProvider></body>
    </html>
  );
}
