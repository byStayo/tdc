"use client";

import {useEffect,useRef,useState} from "react";
import { useReader } from "@/components/ReaderTools";
import {ArrowUpRight,Check,Copy} from "lucide-react";
import {permissionReply,publicPostLink,publicPostPair,REVIEW_FUNDS,type ReviewFund} from "@/lib/bluesky-permission";
import {COMMUNITY_CONTACT} from "@/lib/community";
import s from "./review.module.css";

type Reply=ReturnType<typeof permissionReply>;
const time=(ms:number)=>new Intl.DateTimeFormat("en-US",{
  month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short",
}).format(ms);

export default function PermissionForm(){
  const {ready}=useReader();
  const [fund,select]=useState<ReviewFund>("SPY");
  const [reply,setReply]=useState<Reply|null>(null);
  const [state,setState]=useState<"ready"|"copied"|"manual"|"expired">("ready");
  const [original,setOriginal]=useState("");
  const [consent,setConsent]=useState("");
  const note=useRef<HTMLTextAreaElement>(null);
  const first=original.trim(),second=consent.trim();
  const pair=reply && publicPostPair(fund,first,second);
  const message=pair?JSON.stringify(pair):null;
  const mail=message?`mailto:${COMMUNITY_CONTACT}?subject=${encodeURIComponent("Bluesky review · "+fund)}&body=${encodeURIComponent(message)}`:null;
  function clear(){
    setOriginal("");setConsent("");setReply(null);setState("ready");
  }
  useEffect(()=>{
    if(!reply)return;
    const check=()=>{
      if(Date.now()>=reply.until){clear();setState("expired");}
    };
    const timer=window.setTimeout(check,Math.max(0,reply.until-Date.now())+1);
    window.addEventListener("pageshow",check);
    document.addEventListener("visibilitychange",check);
    return ()=>{
      clearTimeout(timer);
      window.removeEventListener("pageshow",check);
      document.removeEventListener("visibilitychange",check);
    };
  },[reply]);
  async function copy(){
    if(!reply || Date.now()>=reply.until){clear();setState("expired");return;}
    try{
      await navigator.clipboard.writeText(reply.text);
      if(note.current?.value===reply.text)setState("copied");
    }catch{
      if(note.current?.value===reply.text){
        note.current.focus();note.current.select();setState("manual");
      }
    }
  }
  return <div className={s.flow}>
    <section aria-labelledby="pick">
      <h2 id="pick"><span>01</span> Choose the ETF</h2>
      <p>Use your own English-language post from the last 24 hours. It should name just one ETF with a cashtag like <strong>${fund}</strong>. Skip quotes, replies and links.</p>
      <div className={s.tickers} role="group" aria-label="Choose an ETF">
        {REVIEW_FUNDS.map(t=><button key={t} type="button" disabled={!ready} aria-pressed={t===fund}
          onClick={()=>{if(t!==fund){clear();select(t);}}}>{t}</button>)}
      </div>
    </section>
    <section aria-labelledby="post">
      <h2 id="post"><span>02</span> Reply to your own post</h2>
      <p>Review the permission below before sharing it publicly. Paste the exact wording in a direct reply on Bluesky from the same account. Set the language to English.</p>
      {!reply?<button type="button" disabled={!ready} className={s.action} onClick={()=>{
        setReply(permissionReply(fund,Date.now()));setState("ready");
      }}>Prepare permission for {fund}</button>:<>
        <textarea ref={note} readOnly aria-label="Permission text to copy" value={reply.text} rows={5}/>
        <div className={s.actions}>
          <button type="button" onClick={copy} className={s.action}>{state==="copied"?<Check size={16}/>:<Copy size={16}/>}
            {state==="copied"?"Reply copied":"Copy reply"}</button>
          <button className={s.link} type="button" onClick={clear}>Start over</button>
        </div>
      </>}
      <div className={s.help} role="status">{state==="expired"?"This permission has expired. Prepare a new reply to start again." :
        state==="manual"?"Select and copy the reply above." : reply?"Expires "+time(reply.until)+" in your time zone. You post the reply yourself." :
        "Only you can publish the reply. We won’t request access to your account."}</div>
    </section>
    <section aria-labelledby="links">
      <h2 id="links"><span>03</span> Share both links</h2>
      <p>The links stay in this tab until you open an email draft. Review the recipient and both links before sending. Only send public links.</p>
      <fieldset disabled={!reply} className={s.fields}>
        <label>Original Bluesky post
          <input type="url" inputMode="url" value={original} autoComplete="off" spellCheck={false} maxLength={512}
            placeholder="https://bsky.app/profile/…/post/…" onChange={e=>setOriginal(e.target.value)}/>
        </label>
        <label>Your permission reply
          <input type="url" inputMode="url" value={consent} autoComplete="off" spellCheck={false} maxLength={512}
            placeholder="https://bsky.app/profile/…/post/…" onChange={e=>setConsent(e.target.value)}/>
        </label>
      </fieldset>
      <div className={s.help} role="status">{!reply?"Prepare a reply first.":
        (first&&!publicPostLink(first))||(second&&!publicPostLink(second))?"Use Bluesky’s Copy link to post for each link.":
        first&&second&&!pair?"Use two different posts by the same account.":pair?
        "Both links have a matching account name. Bluesky verification happens during private review.":""}</div>
      {mail?<a className={s.action} href={mail} onClick={e=>{
        if(!reply||Date.now()>=reply.until){e.preventDefault();clear();setState("expired");}
      }}>Open email draft <ArrowUpRight size={16}/></a>:
      <button type="button" className={s.action} disabled>Open email draft <ArrowUpRight size={16}/></button>}
      <p className={s.help}>The draft goes to {COMMUNITY_CONTACT}. Your email address is visible to the recipient if you send it.</p>
    </section>
  </div>;
}
