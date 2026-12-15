// Keep styles inside the downloaded HTML so older reports still work offline.
export const connectionStyles = `
:root{
  color-scheme:light;--ink:#151e24;--sub:#4d5c67;--rule:#dce3e7;--soft:#eef2f5;
  --accent:#006954;--context:#7144bd;--empty:#596878;--blue:#1557a4;--warning:#924415;
  --paper:#f7f9fa;--panel:#fff;--highlight:#e3f4ee;--mask:#cad2de;
  scroll-padding-top:5rem;-webkit-text-size-adjust:100%
}
@media screen and (prefers-color-scheme:dark){
  :root{color-scheme:dark;--ink:#f6f9fb;--sub:#b8c5cf;--rule:#33414c;--soft:#202c36;
    --accent:#60e6c1;--context:#c5a3ff;--empty:#c5cfd9;--blue:#91beff;--warning:#ffd294;
    --paper:#101519;--panel:#182126;--highlight:#123a33;--mask:#6f8495}
}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:1rem/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;letter-spacing:-.012em}
header{position:sticky;z-index:2;top:0;border-bottom:1px solid var(--rule);background:var(--paper);padding-top:env(safe-area-inset-top)}
.mast,main,footer{width:min(72rem,92%);margin:auto}
.mast,nav,.brand,.action,.coverage a,footer a{display:flex;align-items:center}
.mast{min-height:4.1rem;gap:1rem;justify-content:space-between}
a{color:var(--accent);text-underline-offset:.2em}
nav a,.brand,.action,.coverage a{min-height:44px;font-weight:600;text-decoration:none}
nav a{display:inline-flex;align-items:center;gap:.3rem;font-size:.94rem}
.jump{gap:clamp(.8rem,2.2vw,2rem)}
.jump a:not(:first-child){color:var(--ink)}
.brand{gap:.7rem;color:var(--ink);flex:none}
.brand svg,.wordmark strong span{color:var(--accent)}
.wordmark{display:grid;line-height:1;gap:3px}
.wordmark small{font-size:.625rem;letter-spacing:.2em;font-weight:650;text-transform:uppercase}
.wordmark strong{font-size:1.44rem;font-weight:720;letter-spacing:-.045em}
a:focus-visible,summary:focus-visible{outline:3px solid var(--blue);outline-offset:3px}
a:hover{text-decoration:underline}
h1,h2,h3,p,ul{margin:0}
h1,h2,h3{font-weight:670;letter-spacing:-.04em;line-height:1.12;text-wrap:balance}
h1{font-size:clamp(2.3rem,4.55vw,4rem);letter-spacing:-.048em}
h1 span,.eyebrow{color:var(--accent)}
h2{font-size:clamp(1.6rem,2.6vw,2.15rem);margin-bottom:.6rem}
h3{font-size:1.45rem;letter-spacing:-.035em;margin-top:2.6rem}
p{color:var(--sub);margin:.6rem 0;max-width:76ch;text-wrap:pretty}
strong{color:var(--ink);font-weight:640}
.lead{display:grid;align-items:center;grid-template-columns:minmax(0,1.55fr) minmax(20rem,1fr);gap:clamp(2rem,6vw,6rem);padding:3.1rem 0 2rem}
.eyebrow{margin:0 0 1rem;font-size:.94rem;font-weight:640}
.verdict{margin:1rem 0 1.65rem;font-size:clamp(1.1rem,1.5vw,1.26rem);letter-spacing:-.014em;max-width:48ch;text-wrap:balance}
.segments,.key{display:flex;max-width:33rem}
.segments{gap:clamp(2px,.32vw,5px)}
.segments i{flex:1;min-width:0;height:.82rem;border-radius:4px;background:var(--color)}
.segments .empty{--color:var(--mask)}
.voting,.available{--color:var(--accent)}
.context{--color:var(--context)}
.empty{--color:var(--empty)}
.stale,.unavailable,.not_formed{--color:var(--warning)}
.key{list-style:none;margin:.7rem 0 1.65rem;flex-wrap:wrap;padding:0;gap:.45rem 1.25rem;font-size:.9rem;color:var(--sub)}
.key b{color:var(--ink);font-weight:650}
.key li::before,#family-status td span::before,#signals>details>summary span::before{
  content:"";display:inline-block;background:var(--color);height:.53rem;width:.53rem;border-radius:50%;vertical-align:.08em;margin-right:.4rem}
.action{display:inline-flex;gap:.9rem;background:var(--accent);color:var(--paper);border-radius:2rem;padding:.62rem 1.25rem;font-size:.96rem}
.action:hover{text-decoration:none;filter:brightness(1.1)}
.coverage{padding:1.35rem 1.7rem .65rem;background:linear-gradient(145deg,#214e91,#11294c 78%);color:white;border-radius:1.6rem;
  box-shadow:0 16px 34px -23px #10285099,0 2px 6px #17375b0c}
.coverage h2{font-size:1.14rem;letter-spacing:-.025em;font-weight:580}
.coverage-total{display:flex;gap:1.2rem;margin:1.15rem 0;align-items:center}
.ring{position:relative;flex:none;width:5.75rem;aspect-ratio:1;display:grid;place-items:center;border-radius:50%;background:conic-gradient(#75e8ff var(--share),#ffffff38 0)}
.ring:before{content:"";position:absolute;inset:7px;border-radius:50%;background:#183e75}
.ring b{position:relative;font-size:1.4rem;letter-spacing:-.04em}
.coverage-total strong{display:block;color:white;font-size:clamp(1.5rem,2.35vw,2rem);letter-spacing:-.04em;line-height:1.25}
.coverage-total small,.coverage p{color:#d5e6ff;font-size:.93rem;line-height:1.47}
.coverage-total small{display:block}.coverage p{margin-bottom:.85rem}
.coverage a{justify-content:space-between;color:#a3f6ff;font-size:.94rem;border-top:1px solid #ffffff30}
.dates{display:flex;gap:.2rem 1.5rem;flex-wrap:wrap;color:var(--sub);font-size:.875rem;line-height:1.5;padding-bottom:1.2rem}
#sections{display:flex;gap:0 .25rem;flex-wrap:wrap;justify-content:space-between;border-block:1px solid var(--rule);padding:.55rem 0}
#sections a{padding:.4rem .62rem;justify-content:center;border-radius:.8rem;color:var(--ink);font-size:.94rem}
#sections a:hover{background:var(--highlight);color:var(--accent);text-decoration:none}
#sections a:last-child{color:var(--accent)}
main>section{margin:3rem 0 4.5rem}
table{width:100%;border-collapse:collapse;text-align:left;line-height:1.45;margin:1.25rem 0;font-size:.94rem}
th,td{overflow-wrap:anywhere;vertical-align:top;padding:.82rem .72rem;border-bottom:1px solid var(--rule)}
th{font-weight:620}th:first-child{padding-left:0}td:last-child{padding-right:0}
thead th{color:var(--sub);font-size:.85rem}
td,pre,summary span,.dates,.key,.coverage-total{font-variant-numeric:tabular-nums}
#family-status thead th{text-transform:none}#family-status thead th::first-letter{text-transform:uppercase}
#family-status td span{color:var(--color);font-weight:540}
#family-status td .voting{font-weight:650}
.scores{display:inline-flex;align-items:center;min-height:44px;gap:.5rem;font-size:.95rem;font-weight:600;text-decoration:none}
#family-status table{margin-top:.55rem}
#product table:first-of-type th{width:23%}
.view td:nth-child(2){white-space:nowrap}
meter{height:.84rem;width:4.25rem;accent-color:var(--accent);vertical-align:middle}
.muted{color:var(--sub);font-size:.94rem}
details{border-top:1px solid var(--rule);overflow-wrap:anywhere}
section>details:last-child{border-bottom:1px solid var(--rule)}
section>p+details{margin-top:1.35rem}
summary{cursor:pointer;display:flex;align-items:center;gap:.45rem 1.2rem;padding:.97rem .3rem;list-style:none;min-height:44px}
summary::-webkit-details-marker{display:none}
summary strong{font-size:1.025rem;margin-right:auto;letter-spacing:-.017em}
summary::after{content:"";width:.52rem;height:.52rem;flex:none;margin:0 .4rem .22rem 0;border:solid var(--sub);border-width:0 1.6px 1.6px 0;transform:rotate(45deg)}
details[open]>summary::after{transform:rotate(225deg);margin-bottom:-.22rem}
summary span{color:var(--color,var(--sub));font-size:.91rem;font-weight:510}
summary:hover strong,details[open]>summary strong{color:var(--accent)}
details[open]>summary{border-radius:.65rem;background:var(--highlight);padding-inline:.9rem}
.body{padding:.35rem .6rem 1.1rem;scroll-margin-top:4.2rem}
.history{margin-top:1rem}.history pre{max-height:17rem;overflow:auto;padding:1rem;background:var(--soft);border-radius:1rem;font-size:.9rem}
ul{padding-inline-start:1.4rem}li+li{margin-top:.4rem}.key li,.providers>li{margin:0}
.providers{list-style:none;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(20rem,100%),1fr));gap:.6rem 1rem;padding:0;margin-top:1.5rem}
.providers details{border:1px solid var(--rule);background:var(--panel);border-radius:.9rem}
.providers :is(summary,details[open]>summary){padding:.78rem 1rem;gap:.75rem}
.providers strong{font-size:.96rem}.providers summary span{font-size:.85rem;flex-shrink:0}
.providers ul{margin:.5rem 1rem 1rem}.providers a{display:inline-flex;align-items:center;min-height:44px}
h3:target,section:target>h2{color:var(--accent)}
footer{border-top:1px solid var(--rule);padding:1rem 0 2.5rem;color:var(--sub);font-size:.9rem;overflow-wrap:anywhere}
footer a{display:inline-flex;overflow-wrap:anywhere;max-width:100%;min-height:44px}
@media screen{
  #signals>details:not([open]){content-visibility:auto;contain-intrinsic-block-size:auto 3.65rem}
}
@media(max-width:63rem){
  #sections{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))}
  #sections a{font-size:.88rem}
  .lead{gap:1.8rem}.coverage{padding-inline:1.2rem}
  #family-status :is(th,td){padding-inline:.38rem}
}
@media(max-width:52rem){
  .lead{padding:2.1rem 0 1.3rem;grid-template-columns:1fr;gap:1.7rem}
  .brand svg{width:27px;height:32px}.wordmark strong{font-size:1.31rem}
  .jump{gap:1.05rem}.jump a{font-size:.88rem}
  .coverage{padding:1.3rem 1.4rem .6rem}
  .coverage-total{margin:.9rem 0}
  .outlook{align-self:start}.ring{width:4.9rem}
  .verdict{margin:.75rem 0 1.3rem}
  .key{margin-bottom:1.35rem}
  .eyebrow{margin-bottom:.75rem}
  h1{font-size:clamp(2rem,7.9vw,3.35rem)}
  main>section{margin:2.25rem 0 3rem}
  table thead{position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden}
  table,tbody,tr,td,tbody th{display:block}
  tr{border-bottom:1px solid var(--rule);padding:.95rem 0}
  #product table:first-of-type th{width:auto}
  tbody th,td,#family-status :is(tbody th,td){border:0;padding:.16rem 0}
  td::before{content:attr(data-label) " ";color:var(--sub);font-size:.84rem;margin-right:.35rem}
  #family-status tr{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.32rem .5rem}
  #family-status th,#family-status td:first-of-type,#family-status td:last-child{grid-column:1/-1}
  #family-status th{font-size:1.07rem}
  #family-status td:not(:first-of-type):not(:last-child)::before{display:block;text-transform:capitalize}
  #family-status td span{font-size:.9rem}
}
@media(max-width:40rem){
  .wordmark{display:none}
  .mast{min-height:3.6rem;gap:.4rem}.brand{min-width:36px}
  .jump{flex:1;justify-content:space-between;gap:.25rem}
  .jump a{font-size:.84rem}
  .mast,main,footer{width:calc(100% - 2.2rem)}
  .dates{font-size:.8rem}
  #sections{grid-template-columns:repeat(2,minmax(0,1fr));gap:.25rem .5rem}
  #sections a{justify-content:flex-start;padding:.45rem .72rem;background:var(--soft);font-size:.9rem}
  .key{font-size:.82rem;gap:.5rem .85rem}
  .key li::before{width:.46rem;height:.46rem;margin-right:.31rem}
  .view summary,.providers summary,#signals>details>summary{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.12rem .5rem}
  summary span{grid-column:1;font-size:.88rem}
  :is(.view, .providers details, #signals>details)>summary::after{grid-column:2;grid-row:1/3}
  .body{padding-inline:.15rem;scroll-margin-top:5rem}
  #signals>details:not([open]){contain-intrinsic-block-size:auto 5.3rem}
  .history pre{padding:.65rem;font-size:.8rem}
  .coverage-total{gap:.95rem}.ring b{font-size:1.2rem}
  .coverage-total small,.coverage p{font-size:.875rem}
}
@media(max-width:24rem){
  .mast,main,footer{width:calc(100% - 1.75rem)}
  .jump [href="/"]{display:none}
  #family-status td span{font-size:.82rem}
  #family-status td span::before{display:none}
  #sections a{padding-inline:.55rem;font-size:.85rem}
  .coverage{padding-inline:1rem}.ring{width:4.3rem}.coverage-total strong{font-size:1.38rem}
  .key{gap:.35rem .66rem;font-size:.77rem}
}
@media print{
  body{background:white}header{position:static}nav,.action,.coverage a{display:none}
  h2{break-after:avoid}tr{break-inside:avoid}.coverage{box-shadow:none;border:1px solid var(--rule);background:none}
  .coverage,.coverage p,.coverage-total small,.coverage-total strong{color:var(--ink)}.ring{display:none}
}
`;
