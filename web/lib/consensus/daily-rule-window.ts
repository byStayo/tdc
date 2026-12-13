import {exchangeSession,hasReviewedCalendar} from "./exchange-calendar.ts";
import {newYorkDate} from "./time.ts";

const day=86400000;
const full=(clock:ReturnType<typeof exchangeSession>)=>!!clock && Date.parse(clock.closeAt)-Date.parse(clock.openAt)===390*60_000;
const instant=(s:string)=>Number.isFinite(Date.parse(s)) && new Date(s).toISOString()===s;
export function adjacent(date:string,direction:1|-1) {
  for(let n=1;n<=10;n++) {
    const d=new Date(Date.parse(date)+day*n*direction).toISOString().slice(0,10);
    if(!hasReviewedCalendar(d))return null;
    const c=exchangeSession(d);
    if(c)return c;
  }
  return null;
}

export function dailyRuleWindow(session:string) {
  if (!hasReviewedCalendar(session))return null;
  const target=exchangeSession(session),prior=adjacent(session,-1);
  if(!target || !prior || !full(target) || !full(prior))return null;
  return {target,prior};
}
// Decide before seeing either feed. A Tuesday after a Monday closure is
// the first US opening. A missing weekly release cannot select Taiwan.
export function isWeeklyOpening(prior:string,target:string) {
  const monday=(date:string)=>{
    const ts=Date.parse(date);
    return ts-(new Date(ts).getUTCDay()+6)%7*day;
  };
  return monday(prior)!==monday(target);
}

// Six of nine observed morning vintages were two sessions behind.
// Keep one fixed lag. Never substitute a different date from "latest".
export function creationWindow(prior:string) {
  const observation=dailyRuleWindow(prior)?.prior;
  const nav=observation && adjacent(observation.session,-1);
  return observation && nav ? {observation,nav} : null;
}

export function nextRuleTarget(issuedAt:string) {
  if(!instant(issuedAt))return null;
  const today=newYorkDate(issuedAt);
  if(!hasReviewedCalendar(today))return null;
  const clock=exchangeSession(today);
  return clock && issuedAt<clock.openAt?today:adjacent(today,1)?.session??null;
}
