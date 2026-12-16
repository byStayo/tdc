import {test} from "node:test";
import assert from "node:assert/strict";
import {issuerSchedules} from "../lib/consensus/distribution-schedule.ts";
import {calendarLinks,checkIssuerSchedules} from "../lib/consensus/issuer-calendar-review.ts";

const link=(url:string)=>'<a id="name" href="'+url+'">Read</a>';
const index=(issuer:"Invesco"|"State Street")=>link(new URL(issuerSchedules[issuer]).pathname);

test("calendar link checks detect replacement and parallel calendars without counting prior tax reports",()=>{
  for(const issuer of ["Invesco","State Street"] as const) {
    const current=index(issuer);
    const next=link("/new/distribution-schedule-2027.xlsx");
    const tax=link("/tax/ici-primary-and-secondary-distribution-file-2024.xlsx");
    assert.equal(calendarLinks(issuer,current+current+tax),"same");
    assert.equal(calendarLinks(issuer,current+next),"review");
    assert.equal(calendarLinks(issuer,next),"review");
    assert.equal(calendarLinks(issuer,current+"<script>"+next+"</script><!--"+next+"-->"),"same");
    assert.equal(calendarLinks(issuer,current+link("https://another.invalid/ETF-dividend-calendar-2027.pdf")),"review");
    assert.throws(()=>calendarLinks(issuer,tax));
    assert.throws(()=>calendarLinks(issuer,'<a data-href="/ETF-dividend-calendar-2027.xlsx">Hidden</a>'));
  }
});

function page(url:string,body:string|Uint8Array,type:string,clock=new Date().toUTCString()) {
  const result=new Response(typeof body==="string"?body:Uint8Array.from(body),{headers:{"content-type":type,date:clock}});
  Object.defineProperty(result,"url",{value:url});
  return result;
}

test("each new file is flagged and an index cannot redirect the reader or request another file",async()=>{
  const calls:string[]=[];
  const result=await checkIssuerSchedules(async(input,opts)=>{
    const url=String(input);calls.push(url);
    assert.equal(opts?.redirect,"error");assert.equal(opts?.credentials,"omit");
    if(url.endsWith(".xlsx"))return page(url,new Uint8Array([80,75,3,4,41]),"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    if(url.endsWith(".pdf"))return page(url,"%PDF-updated","application/pdf");
    if(url.includes("invesco.com"))return page(url,index("Invesco")+link("https://another.invalid/ETF-dividend-calendar-2027.xlsx"),"text/html");
    return page(url,index("State Street"),"text/html");
  });
  assert.equal(calls.length,5);assert(!calls.some(s=>s.includes("another.invalid")));
  assert.equal(result.matched,0);
  assert.deepEqual(result.rows.map(r=>[r.state,r.directory]),[["review","fixed"],["review","same"],["review","review"]]);
  assert(!JSON.stringify(result).includes("%PDF"));
});

test("failed and partial deliveries never count as a successful calendar review",async()=>{
  const outcome=await checkIssuerSchedules(async input=>{
    const url=String(input);
    if(url.includes("invesco.com"))return page(url,"Please sign in","text/html");
    if(url.endsWith(".pdf"))return page(url,new Uint8Array(1_000_001),"application/pdf");
    return page(url,index("State Street"),"text/html","Sun, 06 Nov 1994 08:49:37 GMT");
  });
  assert(outcome.rows.every(r=>r.sha256===null&&r.state==="unavailable"));
  assert.equal(outcome.rows[1].directory,"unavailable");
});
