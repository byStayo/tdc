import type { Metadata } from "next";
import { headers } from "next/headers";
import localFont from "next/font/local";
const bodyFont = localFont({
  src: "./fonts/Manrope-Variable.woff2",
  variable: "--font-body",
  display: "swap",
  weight: "200 800",
});
import { siteUrl } from "@/lib/site";
import { archiveGroups, archivePath, archiveDate } from "@/lib/archive";
import { archiveDisplayTitle } from "@/lib/archive-title";
import { ReaderProvider } from "@/components/ReaderTools";
import "./globals.css";
import "./markets.css";
const articles: [string,string,string][] = archiveGroups.map(([item]) => [
  archivePath(item.id), archiveDisplayTitle(item), "Archive · "+archiveDate(item.publishedAt)
]);
export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
};
const themeInit = `try{var t=localStorage.getItem('tdc-theme');document.documentElement.dataset.theme=t==='light'||(t!=='dark'&&!matchMedia('(prefers-color-scheme: dark)').matches)?'light':'dark'}catch{}`;
// A reader can tap server-rendered controls before React is listening. Keep
// one choice until that exact button is ready. The indicator can time out on
// a slow connection without dropping the tap. Never replay a form action.
const firstChoice = `(()=>{
  const root=document.documentElement;
  let pending,timer;
  function clear(){
    if(!pending)return;
    pending.disconnect();
    clearTimeout(timer);
    pending=null;
    root.removeAttribute("data-reader-wait");
  }
  for(const event of ["pagehide","popstate","hashchange","input"])addEventListener(event,clear,true);
  addEventListener("keydown",e=>{if(e.key==="Escape")clear()},true);
  addEventListener("click",e=>{
    if(!e.isTrusted)return;
    clear();
    const button=e.target.closest?.("button[data-reader-choice]:enabled");
    if(!button||button.form||e.defaultPrevented)return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const url=location.href;
    const observer=new MutationObserver(()=>{
      if(pending!==observer)return;
      clear();
      if(button.isConnected&&!button.form&&!button.hasAttribute("data-reader-choice")&&url===location.href)button.click();
    });
    observer.observe(button,{attributeFilter:["data-reader-choice"]});
    timer=setTimeout(()=>root.removeAttribute("data-reader-wait"),12000);
    pending=observer;
    root.setAttribute("data-reader-wait","");
  },true);
})();`;
export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html
      lang="en"
      className={bodyFont.variable}
      suppressHydrationWarning
    >
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: themeInit + firstChoice }} />
      </head>
      <body><ReaderProvider articles={articles}>{children}</ReaderProvider></body>
    </html>
  );
}
