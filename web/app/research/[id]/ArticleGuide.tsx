"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./article.module.css";

export default function ArticleGuide({headings}: {headings: {label:string; index:number}[]}) {
  const guide = useRef<HTMLElement>(null);
  const [current,setCurrent] = useState("article");
  useEffect(()=>{
    const nav = guide.current;
    const article = document.getElementById("article");
    if (!nav || !article) return;
    const markers = Array.from(article.querySelectorAll<HTMLElement>('[id^="section-"]'));
    let frame = 0;
    let last = "";
    const read = () => {
      frame = 0;
      if (!nav.getClientRects().length) return;
      const line = Math.max(138,window.innerHeight * .22);
      let id = "article";
      for (const marker of markers) {
        if (marker.getBoundingClientRect().top > line) break;
        id = marker.id;
      }
      if (id === last) return;
      last = id;
      setCurrent(id);
      // Keep the selected link visible without moving the article itself.
      const link = nav.querySelector<HTMLAnchorElement>('a[href="#'+id+'"]');
      if (!link) return;
      const item = link.getBoundingClientRect();
      const list = nav.getBoundingClientRect();
      if (item.top < list.top) nav.scrollTop -= list.top - item.top;
      if (item.bottom > list.bottom) nav.scrollTop += item.bottom - list.bottom;
    };
    const update = () => { if (!frame) frame = requestAnimationFrame(read); };
    const observer = new ResizeObserver(update);
    observer.observe(article);
    window.addEventListener("scroll", update, {passive:true});
    window.addEventListener("resize", update);
    update();
    return ()=>{
      observer.disconnect();
      window.removeEventListener("scroll",update);
      window.removeEventListener("resize",update);
      cancelAnimationFrame(frame);
    };
  },[headings]);

  return <nav ref={guide} className={styles.outline} aria-label="Article sections">
    <a href="#article" aria-current={current === "article" ? "location" : undefined}>Back to headline ↑</a>
    {headings.map(({label,index})=>
      <a key={index} href={"#section-"+index} aria-current={current === "section-"+index ? "location" : undefined}>{label}</a>
    )}
    <a href="#more-archive">More from the archive</a>
  </nav>;
}
