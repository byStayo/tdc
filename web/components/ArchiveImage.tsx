"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Maximize2, Minus, Plus, X } from "lucide-react";
import s from "./ArchiveImage.module.css";

/** Preserve the original figure link even if the image optimizer is unavailable. */
export default function ArchiveImage({ src, alt, width, height, eager = false }: {
  src: string; alt: string; width: number; height: number; eager?: boolean;
}) {
  const [fallback, setFallback] = useState(false);
  const [visible, setVisible] = useState(false);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(1);
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (visible) dialog.current?.showModal();
  }, [visible]);

  function resize(next: number, target?: {x:number; y:number}) {
    const area = stage.current;
    if (!area) return;
    const point = target ?? {
      x:(area.scrollLeft + area.clientWidth/2) / area.scrollWidth,
      y:(area.scrollTop + area.clientHeight/2) / area.scrollHeight,
    };
    setZoom(next);
    requestAnimationFrame(() => {
      area.scrollLeft = point.x * area.scrollWidth - area.clientWidth/2;
      area.scrollTop = point.y * area.scrollHeight - area.clientHeight/2;
    });
  }
  const props = { src, alt, width, height, loading: eager ? "eager" as const : "lazy" as const,
    decoding: "async" as const, fetchPriority: eager ? "high" as const : "auto" as const };
  return <>
    <a href={src} ref={trigger} className={s.trigger} target="_blank" rel="noopener noreferrer"
      aria-haspopup="dialog" onClick={event=>{
        if (event.button!==0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
            typeof HTMLDialogElement === "undefined") return;
        event.preventDefault();
        setZoom(1); setFailed(false); setVisible(true);
      }}>
      {fallback ? <img {...props} /> :
        <Image {...props} sizes="(max-width: 780px) calc(100vw - 48px), 740px"
          onError={() => setFallback(true)} />}
      <span className={s.expand}><Maximize2 size={14}/> Enlarge</span>
    </a>
    {visible && <dialog className={s.viewer} ref={dialog} aria-label="Figure viewer"
      onClose={() => { setVisible(false); trigger.current?.focus({preventScroll:true}); }}>
      <div ref={stage} className={s.stage} tabIndex={0} role="region" aria-label="Enlarged figure">
        {failed ? <p role="alert">The full-size image couldn’t load. Try opening the original.</p> :
          <img width={width} height={height} alt={alt} src={src} decoding="async"
            style={{width:"calc(min(100cqw, " + (100*width/height) + "cqh) * " + zoom + ")"}}
            onError={()=>setFailed(true)} onClick={event=>{
              const box = event.currentTarget.getBoundingClientRect();
              resize(zoom === 1 ? 2 : 1, {x:(event.clientX-box.left)/box.width, y:(event.clientY-box.top)/box.height});
            }}/>}
      </div>
      <div className={s.controls}>
        <a href={src} target="_blank" rel="noopener noreferrer">Original <ArrowUpRight size={15}/></a>
        <div role="group" aria-label="Figure size">
          <button aria-label="Zoom out" disabled={failed||zoom===1} onClick={()=>resize(zoom-1)}><Minus size={17}/></button>
          <button aria-label="Fit figure to screen" onClick={()=>resize(1)}><span aria-live="polite">{zoom}×</span></button>
          <button aria-label="Zoom in" disabled={failed||zoom===4} onClick={()=>resize(zoom+1)}><Plus size={17}/></button>
        </div>
        <button aria-label="Close figure" onClick={()=>dialog.current?.close()}><X size={22}/></button>
      </div>
    </dialog>}
  </>;
}
