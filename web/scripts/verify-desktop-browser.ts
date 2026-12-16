/** Read-only desktop walkthrough. All bookmarks and tickers use an isolated browser context. */
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright-core";
import { publishedSnapshot } from "../lib/consensus/published-snapshot.ts";
import { publishedMoves } from "../lib/published-moves.ts";

const expectedRows=publishedMoves(publishedSnapshot());
const premarket=!!expectedRows[0]?.hourly;

const [target,engine,...extra] = process.argv.slice(2);
if (!["--local","--live"].includes(target) || !["chrome","webkit"].includes(engine) || extra.length) {
  throw Error("Choose --local or --live followed by chrome or webkit");
}
const site = target === "--live" ? "https://thedailyconsensus.com" : "http://127.0.0.1:" + Number(process.env.PORT || 3107);
const browser = await (engine === "webkit" ? webkit.launch() : chromium.launch({channel:"chrome"}));
const page = await browser.newPage({baseURL:site,viewport:{width:1280,height:800},locale:"en-US",
  timezoneId:"America/New_York",reducedMotion:"reduce",colorScheme:"light",serviceWorkers:"block"});
page.setDefaultTimeout(60000);
const errors:string[]=[];
page.on("pageerror",e=>errors.push(e.message.slice(0,180)));
const button = (name:string)=>page.getByRole("button",{name,exact:true});
const desk = "/research-desk";
const visible = (css:string)=>page.locator(css).first().waitFor();
const openPage = async (path:string) => {
  const response=await page.goto(path,{waitUntil:"domcontentloaded"});
  assert.equal(response?.status(),200,path);
  await page.locator('header button[aria-label^="Switch to"]:enabled').waitFor({state:"attached"});
  await page.waitForFunction(()=>document.fonts.status==="loaded"&&!document.querySelector("[data-reader-choice]"));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,path);
};
const searchBox=page.getByRole("searchbox",{name:"Search the site"});
const dialog=page.getByRole("dialog");
const urlIs = async (path:string) => page.waitForURL(u=>u.pathname+u.search===path,{waitUntil:"commit"});
const searchAndOpen = async (search:string) => {
  await searchBox.fill(search);
  await searchBox.press("Enter");
  await dialog.waitFor({state:"hidden"});
};

try {
  await openPage(desk);
  const skip=page.getByRole("link",{name:"Skip to research"});
  if(engine==="chrome") await page.keyboard.press("Tab");
  else await skip.focus(); // Desktop WebKit skips links when Full Keyboard Access is off.
  assert.ok(await skip.evaluate(e=>e===document.activeElement));
  await page.keyboard.press("Enter");
  await visible("main:focus");
  const deskLinks=page.locator(".desk-navigator nav:visible a:visible");
  assert.equal(await deskLinks.count(),12);
  const reports=page.getByRole("navigation",{name:"Published research"});
  const tools=page.getByRole("navigation",{name:"Research tools"});
  const groupTitles=page.locator(".desk-navigator .desk-group:visible");
  assert.deepEqual(await groupTitles.allTextContents(),["ETF reports","Research tools"]);
  assert.equal(await reports.locator("a[aria-current]").textContent(),"Market brief");
  const reportRows=()=>reports.locator("a").evaluateAll(items=>new Set(items.map(item=>item.getBoundingClientRect().top)).size);
  assert.equal(await reportRows(),6);
  const quick=page.getByRole("radio",{name:"Quick read",exact:true});
  const fullReport=page.getByRole("radio",{name:"Full report",exact:true});
  if (await page.locator(".desk-story").count()) {
    const illustrated=await page.locator(".story-summary").count()>0;
    const headline=illustrated ? ".story-original h2" : ".story-shared h2";
    assert.ok(await quick.isChecked());
    const top=await quick.evaluate(e=>e.getBoundingClientRect().top+scrollY);
    const quickText=await page.locator(".desk-copy h2:visible").innerText();
    await quick.focus();
    await quick.press("ArrowRight");
    assert.ok(await fullReport.isChecked());
    assert.ok(Math.abs(await quick.evaluate(e=>e.getBoundingClientRect().top+scrollY)-top)<2);
    assert.equal(await page.locator(".story-summary").isVisible(),false);
    await visible(headline);
    await visible(".story-original .desk-source");
    await fullReport.press("ArrowLeft");
    if(illustrated) await visible(".story-takeaways h3");
    assert.equal(await page.locator(".desk-copy h2:visible").innerText(),quickText);
    assert.equal(await page.locator(".desk-findings.story-original").isVisible(),false);
    assert.ok(await quick.isChecked());
  }

  const range=page.getByRole("slider",{name:"Inspect Treasury yield by date"});
  const rect=await range.boundingBox();
  assert.ok(rect);
  const amount=page.locator(".yield-value");
  const latest=await amount.innerText();
  const x=rect.x+rect.width*.35, y=rect.y+rect.height/2;
  await page.mouse.move(x,y);
  await page.waitForFunction(before=>document.querySelector<HTMLElement>(".yield-value")?.innerText!==before,latest);
  const reading=await amount.innerText();
  await page.mouse.move(20,200);
  await page.waitForFunction(before=>document.querySelector<HTMLElement>(".yield-value")?.innerText===before,latest);
  await page.mouse.click(x,y);
  await page.mouse.move(20,200);
  await button("Back to latest reading").waitFor();
  assert.equal(await amount.innerText(),reading);
  const initialURL=page.url();
  await button("Wide view").click();
  assert.equal(await reportRows(),1);
  assert.equal(await deskLinks.count(),12);
  assert.equal(await amount.innerText(),reading);
  assert.equal(page.url(),initialURL);
  await button("Show sidebar").press("Enter");
  assert.equal(await reportRows(),6);
  assert.equal(await amount.innerText(),reading);
  const chosen=Number(await range.inputValue());
  await range.press("ArrowRight");
  assert.equal(Number(await range.inputValue()),chosen+1);
  await range.press("Escape");
  assert.equal(await amount.innerText(),latest);
  await page.getByRole("group",{name:"Treasury maturity"}).getByRole("button",{name:"30 years",exact:true}).click();
  await page.locator(".figure-source summary").click();
  const rows=page.locator(".figure-source tbody tr");
  assert.equal(await rows.count(), Number(await range.getAttribute("max"))+1);
  assert.equal(await rows.first().locator("td").innerText(),await amount.locator("strong").innerText());
  console.log("Passed skip link, all desk destinations, hover, mouse selection, keys, maturity and table.");

  await button("Wide view").click();
  await reports.getByRole("link",{name:/TLT/}).click();
  await visible('.desk-story[aria-label*="TLT"]');
  await button("Show sidebar").waitFor();
  assert.equal(await reportRows(),1);
  await tools.getByRole("link",{name:"SEC filings"}).click();
  await visible(".filing-item");
  assert.equal(await tools.locator("a[aria-current]").innerText(),"SEC filings");
  await tools.getByRole("link",{name:"News",exact:true}).click();
  await visible('.news-switch button[aria-pressed="true"]:not(:has-text("SEC filings"))');
  assert.equal(await tools.locator("a[aria-current]").innerText(),"News");
  await page.getByRole("group",{name:"News and filings"}).getByRole("button",{name:"SEC filings"}).click();
  await visible(".filing-item");
  assert.equal(await tools.locator("a[aria-current]").innerText(),"SEC filings");
  await reports.getByRole("link",{name:"Market brief"}).click();
  await visible(".yield-value");
  await button("Show sidebar").click();
  assert.equal(await reportRows(),6);
  console.log("Passed layout switching, pinned reading, wide report navigation and direct SEC filings.");

  await button("Search site").click();
  await searchBox.fill("Q");
  await searchBox.press("ArrowDown");
  await page.keyboard.type("QQ");
  assert.equal(await searchBox.inputValue(),"QQQ");
  assert.ok(await searchBox.evaluate(e=>e===document.activeElement));
  await searchBox.press("ArrowDown");
  const active=await searchBox.getAttribute("aria-activedescendant");
  assert.ok(active);
  assert.equal(await page.locator("#"+active).getAttribute("href"),desk+"?report=QQQ");
  await searchBox.press("ArrowDown");
  assert.equal(await dialog.locator("a[data-selected]").getAttribute("href"),desk+"?section=market&symbol=QQQ");
  await searchBox.press("ArrowUp");
  await searchBox.press("Enter");
  await urlIs(desk+"?report=QQQ");
  await visible('.desk-story[aria-label*="QQQ"]');
  await button("Save for later").click();
  await button("Saved reading").click();
  await dialog.getByRole("button",{name:/Remove QQQ/}).click();
  await button("Undo").click();
  await visible('dialog[open] a:focus[href$="report=QQQ"]');
  await page.keyboard.press("Escape");
  await dialog.waitFor({state:"hidden"});
  await button("Remove from saved").click();
  await page.keyboard.press("Control+k");
  await searchBox.waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({state:"hidden"});
  console.log("Passed continuing to type after arrow navigation, selection, search shortcuts, save and undo.");

  await page.keyboard.press("/");
  await searchAndOpen("Apple filings");
  await visible(".filing-item");
  const filter=page.getByRole("searchbox",{name:"Filter SEC filings"});
  assert.equal(await filter.inputValue(),"AAPL");
  const group=page.getByRole("group",{name:"Filter by company"});
  for (const name of ["Microsoft","Walmart","NVIDIA","Apple"]) {
    await group.getByRole("button",{name,exact:true}).click();
    const titles=await page.locator(".filing-item h3").allTextContents();
    assert.ok(titles.length>0 && titles.every(t=>t.includes(name)),name);
    const accessions=await page.locator(".filing-number").allTextContents();
    assert.equal(new Set(accessions).size,titles.length);
  }
  await button("All companies").click();
  const total=await page.locator(".filing-item").count();
  const reference=(await page.locator(".filing-number").first().innerText()).match(/\d{10}-\d{2}-\d{6}/)?.[0];
  assert.ok(reference);
  await filter.fill(reference);
  assert.equal(await page.locator(".filing-item").count(),1);
  await filter.fill("Apple form 4");
  const matches=await page.locator(".filing-item").allInnerTexts();
  assert.ok(matches.length && matches.every(text=>text.includes("Apple") && text.includes("Change in beneficial ownership")));
  await filter.fill("Apple proposed sale");
  const notices=await page.locator(".filing-item").allInnerTexts();
  assert.ok(notices.length && notices.every(text=>text.includes("Apple") && text.includes("144")));
  await button("Clear filters").click();
  assert.equal(await page.locator(".filing-item").count(),total);
  console.log("Passed direct company search, company filters, unique filing numbers and clear ("+total+" filings).");

  await tools.getByRole("link",{name:"Futures positioning"}).click();
  const comparison=page.locator(".contract-comparison");
  await comparison.waitFor();
  const contracts=await comparison.locator("tbody tr").count();
  assert.ok(contracts>1);
  const contractsField=page.getByRole("searchbox",{name:"Filter futures markets"});
  for (let i=0;i<contracts;i++) {
    const row=comparison.locator("tbody tr").nth(i);
    const nets=(await row.locator("td").allTextContents()).slice(0,3);
    const ticker=(await row.locator("button small").innerText()).match(/Related ETF · (\w+)/)?.[1];
    assert.ok(ticker);
    await row.locator("button").click();
    await visible(".positioning-list .positioning-card");
    assert.equal(await contractsField.inputValue(),ticker);
    assert.equal(await page.locator(".positioning-card").count(),1);
    assert.deepEqual(await page.locator(".positioning-desktop tbody tr td:last-child").allTextContents(),nets);
    await button("Show all").click();
    await comparison.waitFor();
  }
  // Slash remains a normal character in the market filter. The full
  // shortcut works from a text field, too.
  await contractsField.press("/");
  assert.equal(await contractsField.inputValue(),"/");
  await contractsField.press("Control+k");
  await searchAndOpen("TLT positioning");
  await urlIs(desk+"?section=positioning&symbol=TLT");
  await page.waitForFunction(()=>document.querySelector<HTMLInputElement>('.positioning-panel input[type="search"]')?.value==="TLT");
  assert.equal(await contractsField.inputValue(),"TLT");
  assert.equal(await page.locator(".positioning-card").count(),1);
  console.log("Passed "+contracts+" net position comparisons to their underlying contract tables and TLT direct entry.");

  await tools.getByText("Watchlist").click();
  await button("Add QQQ Nasdaq-100 to watchlist").click();
  const input=page.getByRole("textbox",{name:"Symbol to add to watchlist"});
  await input.fill("Apple");
  await button("Add symbol").click();
  await button("Remove AAPL from watchlist").waitFor();
  // The dated example must work before the hosted chart arrives and after
  // a fund change. Interrupt only this browser's chart request.
  const chartRequest="**/widgets/chart?**";
  await page.route(chartRequest, route=>route.abort("internetdisconnected"));
  await page.getByRole("link",{name:"Open QQQ chart",exact:true}).click();
  await urlIs(desk+"?section=market&symbol=QQQ");
  const charts=page.getByRole("navigation",{name:"Switch chart"});
  await charts.getByRole("link",{name:"IWM chart"}).click();
  await urlIs(desk+"?section=market&symbol=IWM");
  await page.getByRole("heading",{name:/IWM · Market view/}).waitFor();
  await charts.getByRole("link",{name:"QQQ chart"}).click();
  await urlIs(desk+"?section=market&symbol=QQQ");
  await page.getByRole("heading",{name:/QQQ · Market view/}).waitFor();
  const closing=page.getByRole("region",{name:premarket?"Published premarket returns":"Published closing returns"});
  assert.equal(await closing.count(),expectedRows.some(r=>r.symbol==="QQQ") ? 1 : 0);
  if (await closing.count()) {
    assert.equal(await closing.locator("dd").count(),3);
    assert.match(await closing.innerText(),/Nasdaq-100/);
    const example=page.getByRole("figure",{name:premarket?/QQQ premarket returns/:/QQQ closing returns/});
    await example.waitFor();
    const returns=await closing.locator("dd").allTextContents();
    const amounts=returns.map(n=>"$"+(100+Number.parseFloat(n.replace("−","-"))).toFixed(2));
    assert.deepEqual(await example.locator("dd").allTextContents(),amounts);
    assert.equal(await example.locator("time").getAttribute("datetime"),
      await closing.locator("time").getAttribute("datetime"));
    assert.equal(await example.evaluate(e=>e.scrollWidth<=e.clientWidth),true);
  } else {
    assert.equal(await page.locator(".chart-preview").count(),0);
  }
  await page.unroute(chartRequest);
  await tools.getByText("Watchlist").click();
  await page.locator(".watchlist-symbol-button").filter({hasText:"QQQ"}).click();
  await urlIs(desk+"?report=QQQ");
  await visible('.desk-story[aria-label*="QQQ"]');
  console.log("Passed company lookup, chart switching and the closing example without a hosted chart.");

  await openPage("/research");
  const archive=page.getByRole("searchbox",{name:"Search the archive"});
  const full=await page.evaluate(()=>document.documentElement.scrollHeight);
  await button("Headlines").click();
  await page.waitForFunction(()=>document.querySelector('[data-compact="true"]'));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight)<full*.7);
  await page.locator("main article").nth(30).scrollIntoViewIfNeeded();
  await archive.fill("Tensions Rising");
  await page.getByRole("heading",{name:"Tensions Rising",exact:true}).click();
  await visible("#article");
  const outline=page.getByRole("navigation",{name:"Article sections"});
  const chapter=outline.locator('a[href^="#section-"]').last();
  await chapter.click();
  await page.waitForFunction(()=>!!document.querySelector('nav a[aria-current="location"][href="'+location.hash+'"]'));
  assert.ok(await page.evaluate(()=>{
    const top=document.querySelector("header")!.getBoundingClientRect().bottom;
    const heading=document.querySelector(location.hash)!.getBoundingClientRect();
    const menu=document.querySelector('nav a[aria-current="location"]')!.getBoundingClientRect();
    return heading.top>=top && heading.top<innerHeight && menu.top>=top && menu.bottom<=innerHeight+1;
  }));
  await page.getByRole("link",{name:"Back to results"}).click();
  await archive.waitFor();
  assert.equal(await archive.inputValue(),"Tensions Rising");
  assert.equal(await button("Headlines").getAttribute("aria-pressed"),"true");
  assert.equal(await page.locator("main article").count(),1);
  console.log("Passed sticky chapter navigation, unobscured target, and return with the archive search intact.");

  await openPage("/");
  const example=page.getByRole("switch",{name:"$100 example",exact:true});
  assert.equal(await example.count(),expectedRows.length ? 1 : 0);
  if (await example.count()) {
    const periods=premarket?["4–5 a.m. ET","5–6 a.m. ET","6–7 a.m. ET"]:["1 day","5 days","20 days"];
    for(const [index,period] of periods.entries()) {
      const days=page.getByRole("group",{name:premarket?"Premarket hours":"Trading days"}).getByRole("button",{name:period,exact:true});
      await days.click();
      await page.getByRole("button",{name:period,exact:true,pressed:true}).waitFor();
      const returns=page.locator('[id^="fund-return-"]');
      const values=await returns.allTextContents();
      for (const row of expectedRows){
        const v=row.values[index];
        const shown=(v<0?"−":v>0?"+":"")+Math.abs(v).toFixed(premarket?2:1)+"%";
        assert.ok((await page.locator("#fund-return-"+row.symbol).textContent())?.startsWith(shown),row.symbol+" "+period);
      }
      await example.press("Space");
      await page.locator('[role="switch"][aria-checked="true"]').waitFor();
      const amounts=await returns.allTextContents();
      assert.equal(amounts.length,values.length);
      for(let i=0;i<amounts.length;i++){
        if (values[i]==="No data") {assert.equal(amounts[i],"No data");continue;}
        const change=parseFloat(values[i].replace("−","-"));
        assert.ok(amounts[i].includes("$"+(100+change).toFixed(2)),values[i]+" → "+amounts[i]);
      }
      await example.press("Space");
      await page.locator('[role="switch"][aria-checked="false"]').waitFor();
      assert.deepEqual(await returns.allTextContents(),values);
    }
    console.log("Passed dollar examples and exact return restoration for all funds and periods.");
  }

  // A direct visit must not remove the server-rendered results while the
  // client loads. Capture the first results node before application startup.
  await page.addInitScript(() => {
    if (location.pathname !== "/" || new URLSearchParams(location.search).get("view") !== "history") return;
    const observer = new MutationObserver(() => {
      const results = document.querySelector("#history-panel #history-results");
      if (!results) return;
      observer.disconnect();
      Object.assign(window, { initialHistoryResults: results });
    });
    observer.observe(document, { childList:true, subtree:true });
  });
  await openPage("/?view=history");
  const jumps=page.getByRole("navigation",{name:"In History"});
  await jumps.waitFor();
  assert.ok(await page.evaluate(() => {
    const initial = (window as Window & { initialHistoryResults?: Element }).initialHistoryResults;
    return initial?.isConnected && initial === document.querySelector("#history-results") &&
      initial.getBoundingClientRect().height > 0;
  }), "History replaced its initial results during startup");
  for (const anchor of await jumps.locator("a").all()) {
    const hash=await anchor.getAttribute("href");
    await anchor.click();
    await page.waitForFunction(h=>location.hash===h,hash);
    const rect=await page.locator(hash!).evaluate(element=>element.getBoundingClientRect().top);
    assert.ok(rect>=(await jumps.evaluate(el=>el.getBoundingClientRect().bottom))-1 && rect<800,"History jump "+hash+" at "+rect);
  }
  await jumps.locator("a").first().click();
  const table=page.getByRole("table",{name:/Historical tests on sessions/});
  await table.waitFor();
  for (const width of [961,1280,1440]) {
    await page.setViewportSize({width,height:760});
    await table.locator("tbody tr").nth(6).scrollIntoViewIfNeeded();
    assert.ok(await table.evaluate(t=>{
      const container=t.parentElement!;
      const header=t.querySelector("thead th")!.getBoundingClientRect();
      return container.scrollWidth<=container.clientWidth+1 &&
        header.top>=document.querySelector("header")!.getBoundingClientRect().bottom-1 &&
        header.bottom<innerHeight && [...t.querySelectorAll("td,th")].every(cell=>cell.scrollWidth<=cell.clientWidth+1);
    }),"Study columns and sticky labels at "+width);
  }
  const picker=page.getByRole("combobox",{name:"Saved edition",exact:true});
  await picker.waitFor();
  const choices=await picker.locator("option").evaluateAll(items=>items.slice(1,3).map(item=>(item as HTMLOptionElement).value));
  assert.equal(choices.length,2);
  const requests:string[]=[];
  page.on("request",request=>{
    const path=new URL(request.url()).pathname;
    if(choices.some(id=>path==="/consensus/"+id+".json")) requests.push(path);
  });
  for(const id of [...choices,choices[0]]) {
    await picker.selectOption(id);
    await page.waitForFunction(value=>{
      const field=Array.from(document.querySelectorAll("select")).find(s=>s.value===value);
      return field && !field.disabled && document.querySelector("main h1")?.textContent==="Saved edition";
    },id);
  }
  assert.equal(requests.length,2);
  console.log("Passed History at three widths and three issue changes with two file requests.");

  const oldest = await picker.locator("option").last().getAttribute("value");
  assert.ok(oldest);
  await picker.selectOption(oldest);
  await page.waitForFunction(id => {
    const field = document.querySelector<HTMLSelectElement>("#history-panel select");
    return field?.value === id && !field.disabled;
  }, oldest);
  await page.locator("#morning-tab").click();
  const flows = page.locator("details").filter({has:page.locator("summary strong", {hasText:"ETF flows and trading"})});
  await flows.locator(":scope > summary").click();
  await flows.getByText("This edition has no ETF flow or trading figures", {exact:false}).waitFor();
  await flows.getByRole("button",{name:"See latest edition"}).click();
  await page.waitForFunction(()=>document.querySelector("main h1")?.textContent==="Market briefing" && window.scrollY<40);
  await flows.getByRole("button",{name:"See latest edition"}).waitFor({state:"hidden"});
  console.log("Passed original-issue coverage message and return to the latest edition.");

  await openPage("/roadmap");
  const roadmap=page.getByRole("navigation",{name:"On this roadmap"});
  await roadmap.waitFor();
  for (const link of await roadmap.locator("a").all()) {
    const id=await link.getAttribute("href");
    await link.click();
    await page.waitForFunction(hash=>location.hash===hash,id);
    const y=await page.locator(id!).evaluate(e=>e.getBoundingClientRect().top);
    assert.ok(y>=(await roadmap.evaluate(e=>e.getBoundingClientRect().bottom))-1 && y<760,"Roadmap section "+id+" at "+y);
  }
  console.log("Passed roadmap jumps including the expandable comparison.");

  await openPage("/methodology");
  const contents=page.getByRole("navigation",{name:"On this page"});
  for(const link of await contents.locator("a").all()){
    const id=await link.getAttribute("href");
    await link.click();
    await page.waitForFunction(hash=>location.hash===hash,id);
    const top=await page.locator(id!).evaluate(e=>e.getBoundingClientRect().top);
    assert.ok(top>=68 && top<760,"Unobscured methodology section "+id);
  }
  await openPage("/community");
  await page.getByRole("navigation",{name:"Community coverage"}).getByText("QQQ").click();
  await page.getByRole("link",{name:"Read the QQQ report"}).waitFor();
  await openPage("/community/review");
  await page.getByRole("group",{name:"Choose an ETF"}).getByText("IWM").click();
  await button("Prepare permission for IWM").waitFor();
  console.log("Passed methodology links, community ticker change and contribution choices without preparing or submitting a reply.");
  assert.deepEqual(errors,[]);
  console.log(engine,"desktop browser checks passed");
} finally {
  await browser.close();
}
