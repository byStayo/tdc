// This file is shared with the browser. No store, network calls or account secrets.
export const REVIEW_FUNDS=["SPY","QQQ","IWM","DIA","TLT"] as const;
export type ReviewFund=typeof REVIEW_FUNDS[number];
export function permissionReply(instrument:ReviewFund,now:number) {
  if(!REVIEW_FUNDS.includes(instrument)||!Number.isFinite(now))throw Error("Invalid reply");
  const until=Math.floor(now/1000)*1000+23*60*60*1000;
  const stamp=new Date(until).toISOString().replace(".000Z","Z");
  const text=`For the original ${instrument} post I am replying to, I permit The Daily Consensus to collect and show it to independent reviewers for private blind annotation and evaluation, with local storage until ${stamp} and retention of private anonymized evaluation totals.`;
  return {text,until};
}

// Accept only an actual Bluesky post permalink. Discard the tracking argument
// added by the share sheet and never include it in a submission or lookup.
export function publicPostLink(value:unknown) {
  if(typeof value!=="string" || value.length>512)return null;
  const link=/^https:\/\/bsky\.app\/profile\/([a-zA-Z0-9.:-]+)\/post\/([a-zA-Z0-9_~-]{1,64})\/?(?:\?(?:ref|r)=[a-zA-Z0-9_.%-]+)?$/.exec(value);
  if(!link || link[0]!==value)return null;
  const [,actor,key]=link;
  const direct=/^did:(?:plc:[a-z2-7]{24}|web:[a-z0-9.-]+)$/.test(actor);
  if(!direct && (actor.length>253 || !actor.includes(".") || !/^[a-z]/i.test(actor.split(".").at(-1)!) ||
    actor.split(".").some(s=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(s)))) return null;
  const name=actor.toLowerCase();
  return {actor:name,key,direct,url:"https://bsky.app/profile/"+name+"/post/"+key};
}
export function publicPostPair(instrument:ReviewFund,original:unknown,reply:unknown) {
  const a=publicPostLink(original),b=publicPostLink(reply);
  if(!a||!b||a.actor!==b.actor||a.key===b.key||!REVIEW_FUNDS.includes(instrument))return null;
  return {instrument,postUri:a.url,consentUri:b.url};
}
