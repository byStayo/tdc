"use client";

import { useEffect, useRef, useState } from "react";
import Link from "./PublicationLink";
import { Bookmark, BookOpen, ChevronDown, Compass, House, Menu, Moon, Search, Sun } from "lucide-react";
import Brand from "./Brand";
import { useReader } from "./ReaderTools";
import ReaderChoice from "./ReaderChoice";
import s from "./PublicationHeader.module.css";

type Theme = "dark" | "light";
const links = [
  { id:"morning", href:"/", label:"Today", mobile:"Today", icon:House },
  { id:"desk", href:"/research-desk", label:"Research Desk", mobile:"Research", icon:Compass },
  { id:"archive", href:"/research", label:"Archive", mobile:"Archive", icon:BookOpen },
] as const;
const more = [
  ["watchlist","/research-desk?section=watchlist","Watchlist"],
  ["history","/?view=history","Past editions"],
  ["community","/community","Community"],
  ["roadmap","/roadmap","Research roadmap"],
  ["methodology","/methodology","How it works"],
] as const;

export default function PublicationHeader({ active, theme: controlledTheme, onToggleTheme }: {
  active?: (typeof links)[number]["id"] | "community" | "roadmap" | "methodology";
  theme?: Theme; onToggleTheme?: () => void;
}) {
  const {open, saved, ready}=useReader();
  const menu=useRef<HTMLDetailsElement>(null);
  const [savedTheme, setSavedTheme]=useState<Theme>("dark");
  useEffect(()=>{
    setSavedTheme(document.documentElement.dataset.theme==="light"?"light":"dark");
    const close=(e:Event)=>{if(menu.current?.open && !menu.current.contains(e.target as Node)) menu.current.open=false};
    document.addEventListener("pointerdown",close);document.addEventListener("focusin",close);
    return ()=>{document.removeEventListener("pointerdown",close);document.removeEventListener("focusin",close)};
  },[]);
  const theme=controlledTheme??savedTheme;
  function toggleTheme(){
    if(onToggleTheme){onToggleTheme();return}
    const next=theme==="dark"?"light":"dark";
    setSavedTheme(next);document.documentElement.dataset.theme=next;
    try{localStorage.setItem("tdc-theme",next)}catch{/* Use the selected theme for this visit. */}
  }
  return <header className={s.header}>
    <Brand />
    <nav className={s.nav} aria-label="Primary">
      {links.map(item=><Link key={item.id} prefetchOnIntent href={item.href} aria-current={active===item.id?"page":undefined}
        onNavigate={event=>{
          if (window.location.pathname!==item.href || (window.location.search && item.id!=="archive")) return;
          event.preventDefault();
          window.scrollTo({top:0,behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});
          const heading = document.querySelector("main h1") ?? document.querySelector("h1");
          if (heading instanceof HTMLElement) {
            heading.tabIndex = -1;
            heading.focus({preventScroll:true});
          }
        }}>
        <item.icon size={21} aria-hidden="true"/><span className={s.full}>{item.label}</span><span className={s.short}>{item.mobile}</span>
      </Link>)}
      {more.map(([id,href,label])=>(id==="community"||id==="roadmap") &&
        <Link key={id} prefetchOnIntent className={s.wide} href={href} aria-current={active===id?"page":undefined}>
          {id==="roadmap" ? "Roadmap" : label}
        </Link>)}
      <ReaderChoice className={s.saved} data-filled={saved.length>0} onClick={()=>open("saved")} aria-label="Saved reading">
        <Bookmark size={20} fill={saved.length?"currentColor":"none"}/>Saved
      </ReaderChoice>
    </nav>
    <div className={s.tools}>
      <ReaderChoice className={s.find} aria-label="Search site" aria-keyshortcuts="Control+k Meta+k /"
        onClick={()=>open("search")}><Search size={19}/><span>Search</span><kbd>/</kbd></ReaderChoice>
      <details suppressHydrationWarning className={s.more} ref={menu} onKeyDown={e=>{
        if(e.key==="Escape"){e.currentTarget.open=false;e.currentTarget.querySelector("summary")?.focus()}
      }}>
        <summary aria-label="More pages and settings"><span>More</span><ChevronDown size={15}/><Menu size={23}/></summary>
        <nav aria-label="More pages">
          {more.map(([id,href,label])=><Link key={id} href={href} prefetchOnIntent aria-current={id===active?"page":undefined}
            className={id==="community"||id==="roadmap"?s.compact:undefined}
            onClick={()=>{if(menu.current)menu.current.open=false}}>{label}</Link>)}
          <button type="button" disabled={!ready} onClick={toggleTheme} aria-label={theme==="dark"?"Switch to light theme":"Switch to dark theme"}>
            {theme==="dark"?<Sun size={18}/>:<Moon size={18}/>}{theme==="dark"?"Light appearance":"Dark appearance"}
          </button>
        </nav>
      </details>
    </div>
  </header>;
}
