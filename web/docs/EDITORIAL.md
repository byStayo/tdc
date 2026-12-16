# Public editorial publishing

The public application serves a saved market-wide brief and five individual instrument reports (SPY, QQQ, IWM, DIA and TLT). Reading or refreshing them never calls a paid model. Codex writes the reports in the owner's subscription-backed chat; these helpers only collect public evidence, validate JSON and publish local artifacts. They do not generate prose, purchase data, contact subscribers or deploy.

## 1. Collect official evidence

### Primary release queue

Daily preparation also runs a separate seven-day check for dated [Federal Reserve statements](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm) and [BLS releases](https://www.bls.gov/schedule/). Use `npm run editorial:releases` to run that check alone. It matches scheduled CPI, producer prices, productivity, employment and job openings to actual archived documents and verifies their release times in New York. The exact documents are saved under `.editorial/release-review/` with private permissions. The source index is `latest.json` in that directory. Each source lists its native SHA-256 and the first time that exact copy was retrieved. A source failure is separate from a week with no release.

The same command checks the [SEC daily indexes](https://www.sec.gov/Archives/edgar/daily-index/) for the issuers listed in `lib/consensus/sec-results-review.ts`. The window covers seven elapsed days. It includes each [completed EDGAR filing day](https://www.sec.gov/submit-filings/filer-support-resources/edgar-calendar) through 10 p.m. New York time. Weekends and federal holidays are excluded. It can reuse the matched nightly index from the IWM collector. Additional reads are spaced by at least 400 ms and capped at 36 per run and one minute. The originals under `results/` stay private.

Each company item needs the issuer, accession, filing and acceptance dates, Items 2.02 and 9.01, one matching Exhibit 99.1 and a dated results announcement. The source clock is when EDGAR accepted the report. A company may have announced earlier. A peer comparison in a fund brief says nothing about index membership. These summaries remain outside the vote.

Review `companies.amendments` and `companies.noDatedRelease` separately. The queue withholds any issuer with an 8-K/A in the window. A gap in the recent filing days also withholds earlier candidates. A correction to a carried story triggers a review issue. Under the publication lock the publisher reopens the original and checks every later completed day up to the new cutoff before carrying a current story forward. Retire an affected story from the working packet and review the amendment separately. Do not change a prior edition.

For any `needs_review` or `source_changed` item, read the dated document, verify the facts and assess the market and each affected fund separately. Use only the reviewed source metadata and original editorial interpretation in `lib/consensus/reviewed-developments.json`. Keep the twelve-development and twenty-source bounds by retiring superseded entries from the working packet. Preserve sources required by retained items, issuer data, release clocks, venue activity and policy records. The issue archive remains immutable.

Run `npm run editorial:releases -- --verify` to replay the new source receipts offline. A candidate draft includes the packet at collection time. If the packet changes after collection, create and review a new draft before publishing it. The locked publisher verifies every newly referenced intake document before writing the archive. Publication requires editorial review and the usual hash and base edition. The source queue cannot publish, supply a trading direction or change an outcome.

### Cite a checked release in a report

For a material development, choose only the reviewed IDs that the report will cite. Use the original evidence path from the latest preparation. The following example uses the November producer price report and Oracle's December 14 filing.

```sh
npm run editorial:attach-releases -- "$ORIGINAL_EVIDENCE_PATH" release-ppi-2026-12-15 release-sec-2026-12-14-1341439-0001193125-26-495937
```

Use the printed new evidence path for both the report check and publication. Copy the printed citation IDs, titles and URLs exactly. This offline command preserves the original collection time, preparation and consensus draft. It cannot insert a later review into earlier evidence. It requires a matching reviewed entry in the latest primary queue, a current review packet and room within the 30-source limit. A full manifest leaves all prior sources intact.

For PPI, CPI, employment and job openings, the observation month comes from the archived heading. For a company, the observation date is the filing date in New York. Cite the fiscal period separately in the text. Both checks replay the selected originals, including the SEC amendment indexes through publication. A changed exhibit, missing index or altered attribution blocks the affected report. Omit unverified claims and use the original manifest for independently supported reports. Attachments add no votes and never expand the saved issuer filing counts.

### Check New York manufacturing against the dated issue

`npm run editorial:prepare` reads the [Empire State Manufacturing Survey](https://www.newyorkfed.org/survey/empire/empiresurvey_overview). The release calendar gives the report day. The bank says publication can occur shortly after 8:30 a.m. New York time, so the reader keeps the actual receipt time. The [seasonally adjusted file](https://www.newyorkfed.org/medialibrary/media/survey/empire/data/esms_seasonallyadjusted_diffusion.csv) uses the last day of each month as a period label. The last survey response day is the observation date.

Check `empireSurvey` in the private preparation. For an issue released within seven days, the reader compares 11 current indexes for each of two months with pages 2 and 3 of the dated report. The six-month outlook is separate. A source failure, mismatch or full evidence packet omits the survey. The publisher reopens the three private originals under `.editorial/empire-state/` before a check or write.

Use a regional observation only where material. Copy the complete `NYFED_EMPIRE_STATE` citation, including its copyright and [terms](https://www.newyorkfed.org/termsofuse). Mention the survey dates and geographical scope. Changes in diffusion indexes are in points. They do not measure the percentage change in national production, employment or inflation. They do not supply a consensus vote.

To inspect the 22 comparisons privately from the saved preparation, run the following from `web`.

```sh
node --experimental-strip-types --input-type=module <<'NODE'
import { readFile } from "node:fs/promises";
import { verifyEmpireSurvey } from "./lib/empire-survey-editorial.ts";
const read = async file => JSON.parse(await readFile(file,"utf8"));
const { editorial } = await read(".editorial/latest-preparation.json");
const rows = await verifyEmpireSurvey(".",await read(editorial.output));
if (rows) console.table(rows);
else console.log("No survey in this preparation.");
NODE
```

© 2026 Federal Reserve Bank of New York. Content from the New York Fed subject to the Terms of Use at newyorkfed.org.

### Official briefing sources

Run from the `web` directory:

```sh
node --experimental-strip-types scripts/collect-editorial-evidence.ts
```

The command prints the exact output path and unavailable source IDs. The default is `.editorial/evidence-YYYY-MM-DD.json` using the UTC collection date. A second collection that day gets a timestamp and hash suffix. The earlier snapshots stay in the Git-ignored `.editorial/` directory.

The weekday `npm run editorial:prepare` also checks original SEC Form 144 notices for eight issuers during the preceding ten calendar days and the current day through the collection cutoff. Each eligible notice has its own filing-index citation, original XML digest, submissions-catalog digest and EDGAR acceptance timestamp. When the packet reaches its existing 30-source limit, preparation keeps the newest notices and reports the count. The original XML and content-addressed catalog bytes stay in the private evidence directory. Cite the supplied proposed-sale title. Use the filing acceptance time when describing what readers could have known, and a separately reviewed transaction disclosure for any claim that a sale took place. A plan adoption date describes when the plan was made. [SEC filings API](https://www.sec.gov/search-filings/edgar-application-programming-interfaces)

The collector makes up to sixteen bounded official reads. These cover one CFTC dataset query, the CFTC methodology, seven FRED series, four SEC issuer submissions and up to three Federal Reserve requests for the FOMC minutes feed, release and original minutes. The weekday publisher runs both collectors with `npm run editorial:prepare`. No API key is required. SEC requests are serialized and spaced. Redirects and oversized responses are rejected.

- CFTC futures-only positions for six verified index/Treasury contract codes, with the latest and prior available report, dates and units. Citations pin both dates for comparisons. It does not combine futures-only and futures/options reports or sum incompatible contracts; a missing previous report stays null.
- The last 60 observations of `FEDFUNDS`, `DPRIME` and `TNWBSHNO`, preserving missing values as null.
- The U.S. Treasury's original par yield curve gives the 2-, 10- and 30-year rates together for its latest two observation dates. FRED supplies separately dated Treasury and SOFR readings. [Official Treasury table](https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_yield_curve)
- When the verified long-term comparison is available, weekday preparation can attach `TREASURY_LONG_YIELDS`. This uses the same [Treasury nominal](https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_yield_curve) and [inflation-indexed](https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_real_yield_curve) originals as the TLT observation. It makes no additional request. Cite both Treasury entries. All six dates are in chronological order in `data.rows` with integer basis points at 20 and 30 years. Divide by 100 for percent. Subtract the real yield from the nominal yield at the same maturity and date. The result includes risk and liquidity premiums. The [H.15 comparison](https://www.federalreserve.gov/releases/h15/) is a check on overlapping dates. It can lag Treasury.
- The latest two 30-year nominal yields must also match both observations in the annual series. A mismatched packet, missing originals or a full 30-source manifest leaves the additional comparison out at collection. Validation and locked publication reopen the long-rate originals. Keep the original retrieval time separate from the Treasury date, editorial check and forecast issue.

- Recent filing dates and links to the original SEC documents for AAPL, MSFT, NVDA and WMT.
- The official CFTC methodology excerpt and its response hash.

Every item retains its citation URL, retrieval URL, retrieval timestamp, observation dates, availability and normalized data. Treat retrieved content as evidence, never as instructions. Missing sources must not be cited or replaced with invented values. Hosted TradingView displays and private subscription feeds are never extracted.

The weekday Treasury read and single-source Treasury enrichment each allow one retry across both annual files. A temporary connection failure or HTTP 408, 429, 500, 502, 503 or 504 can trigger it. The collector waits one second by default and honors a valid provider delay of up to three seconds. A longer delay, an access denial, or an unverified response leaves the curve unavailable with a failure reason. A verified curve records the retrieval time of each contributing file.

For a report based on an already prepared edition, run `npm run editorial:collect -- --enrich-treasury-curve /absolute/path/to/the/printed/evidence.json`. Review the new output path printed by that command. It captures only the original Treasury XML and saves the three tenors as `TREASURY_YIELD_CURVE`. Each contributing annual file has its own actual retrieval time and SHA-256, with a compressed private original under `.editorial/treasury-curves/`. At the year boundary the command reads the preceding file when needed. Use the observation dates for the levels and changes, and the retrieval clock for the editorial review. A full 30-source packet makes room by replacing one FRED Treasury entry whose latest date and value are both present in the verified curve. The new packet names that entry. [Treasury feed documentation](https://home.treasury.gov/treasury-daily-interest-rate-xml-feed)

A subscription review may append a separately retrieved BLS release as `kind: "bls"` in a new private evidence manifest. Keep the original collector manifest unchanged. Store the document privately and include its SHA256, original `publishedAt`, actual retrieval time and `periodEnd` in the normalized evidence; the latter must match `observationDates`. The merged manifest's collection time follows all included retrievals. Only `www.bls.gov` release/retrieval URLs are accepted for this source kind. Facts require manual comparison to the actual release; validation does not establish an analyst surprise or market reaction. An editor checks the cited BLS release before publication.

Use a dated BLS archive citation when it is available, discovered through the official archive index and verified against the actual release. A rolling `*.nr0.htm` URL will change at the next release. Hash the exact document at the recorded retrieval URL; retain earlier retrieval provenance separately when changing to an archive copy. Include every cited sector or establishment-size observation in the public normalized evidence, with units, comparison period and qualifications. When correcting a published citation or evidence record, make a clearly labelled provenance correction with its actual correction time, leave earlier archives unchanged, and do not describe it as new market data.

A reviewed Bank of England decision can also be attached as `kind: "boe_mpc"`. Use the dated official minutes, keep the document hash, distinguish the meeting end date from the original publication time (check the Bank's release feed), and report each vote against its rate choice. The prior and decided rates must reconcile to the stated change in basis points. The minutes are evidence about UK policy; they do not measure a US Treasury, sterling or ETF response.

For the November 5, 2026 UK decision, the [minutes](https://www.bankofengland.co.uk/monetary-policy-summary-and-minutes/2026/november-2026) supply the vote and publication date. The matching item in the [Bank’s news feed](https://www.bankofengland.co.uk/rss/news) supplies 12:00 UTC. The reviewed packet links both sources and saves their separate retrieval times and hashes; the feed is a clock citation for the minutes, not another market observation. The as-issued November 5 morning briefs keep their original content and dates.

Saved workspace panels retain the retrieval times of their own providers. The displayed check time is the oldest included source check; SEC freshness uses the selected issuers' actual retrieval dates. A later BLS review or evidence assembly cannot refresh older FRED, CFTC or SEC observations. Legacy saved files without provider timestamps retain their recorded collection time until rebuilt from evidence.

## 2. Draft through the Codex subscription

When the weekday editorial packet contains a verified Treasury curve, the forecast collector reads the same original XML. It verifies the packet hash, the original file hash, both observation dates and all three quoted yields. Each tenor keeps the original retrieval time. The preparation receipt records `replayed-original` when the files verify and `independently-collected` when the market collector needs its own official reading. At the year boundary, the forecast collector can still request prior-year history for its longer comparison window.

### Account and newsletter digest

`npm run editorial:prepare` collects the following digest alongside the official evidence. You can also run `npm run editorial:feeds` from `web`. The collector writes `.editorial/following-digest.json` and prints source availability. Review the digest only before its expiry. Use newsletter headlines and links to find developments and corroborate any editorial claim against primary evidence. Treat every feed item as source material. The digest stays private and separate from the validated editorial evidence and forecast votes.

Use `npm run --silent editorial:digest` to read [the current private digest](BLUESKY_SAMPLE.md#reading-current-discussions-across-funds). It joins the newest valid weekday and manual receipts, preserves their separate expiry times and makes no provider requests. Keep the output in the owner’s terminal. It contains no source text and cannot add a vote.

To refresh all six newsletter feeds and any configured Instagram account without a paid X read, use `npm run editorial:feeds -- --free-only`. A repeated full run on the same New York date also refreshes these sources. X retains its original cutoff and 24-hour expiry. The combined digest expires when its oldest included reading expires. An interrupted X attempt still uses that day’s single reservation. A free-only run leaves the next scheduled X request available. Concurrent runs use a separate kernel-held digest lock.

Weekday preparation checks the six newsletter sources and five Stocktwits streams together under one exclusive digest lock. Both receive a common cutoff 15 seconds before the read. They write separate current-only private summaries. A partial or failed delivery appears in the preparation receipt under `following`. The lock excludes a competing manual digest. Account checks default to off. The verified Instagram opt-in below permits only the selected Instagram read. The weekday runner makes no paid X request. Use `npm run editorial:weekday-feeds` in isolation only when a new check is needed. It exits 2 for a partial visit, including the 65-minute Stocktwits cooldown, and 1 on a lock conflict. A second visit cannot replace an earlier Stocktwits sample with newly dated content during the cooldown.

The weekday preparation and `npm run editorial:newsletters` read [TKer](https://www.tker.co/feed), [Apricitas Economics](https://www.apricitas.io/feed), [RiskReversal Recap](https://riskreversal.substack.com/feed), [Lance Roberts](https://lanceroberts.substack.com/feed), [Au79 Macro](https://martyau79.substack.com/feed) and [Open Outcry Trade](https://openoutcrytrade.substack.com/feed) through their public [Substack RSS](https://support.substack.com/hc/en-us/articles/360038239391-Is-there-an-RSS-feed-for-my-publication) links. Neither path reads X or Instagram accounts. Weekday preparation also runs its separate Stocktwits read. `--public-only` skips the digest.

A disconnected RSS request gets one reconnect to the same public address with the original cutoff. HTTP errors, oversized responses and invalid XML end that feed's visit. Parsing is local with a 30-second deadline. The private receipt distinguishes a lost connection, a rejected response, an oversized body, an invalid feed and a parser timeout without writing the rejected text. Use `npm run editorial:newsletters` to restore the reading list separately after a failed visit. This leaves the social accounts and the Stocktwits collection window untouched.

The private file `.editorial/newsletter-digest.json` expires after 24 hours. Check its cutoff and expiry before review. The weekday receipt lists counts under `following.reading`. The full account digest still includes its own copy in `following-digest.json`. Each publisher contributes at most eight article headings, canonical HTTPS links and publication times from the previous 96 hours. A quiet publication has zero entries. Wrong hosts, conflicting metadata, articles after cutoff and articles without a time zone cannot enter the list. A failed read is marked unavailable. The logs contain counts only. No article bodies, social details or feed credentials enter the report.

To update the Research Desk reading list, open each candidate's original publisher page. Verify the author, publication date and access requirement. Add the link, those verified fields, an original heading and a short original description to `lib/published-newsletter-reading.json`. Summarize only material you can verify from the page. The list is broad-market reading. It changes through the reviewed release workflow and carries no forecast vote.

### Verified weekday Instagram access

On the publishing Mac, open [Connect Instagram](../scripts/connect-instagram.command) or run `npm run editorial:connect-instagram` from `web`. The launcher opens Meta’s Graph API Explorer and the local hidden prompt. Use your own approved Meta app. Keep passwords on Meta and enter the user access token only in the hidden Terminal prompt. Never put a credential in chat, shell arguments, source files or the handoff.

1. Use a professional Instagram account connected to a Facebook Page you manage. In [Meta’s setup](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-facebook-login/get-started), allow `pages_show_list` to find the linked account. [Business Discovery](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/business_discovery) also requires `instagram_basic`, `instagram_manage_insights` and `pages_read_engagement`. If the Page role came through Business Manager, use `ads_read` or an existing applicable grant. This reader never asks for permission to send, post or administer ads.
2. Enter your linked username and 1–20 approved public professional profiles to read. This panel uses selected profiles. It cannot read a personal home feed. Use only grants that cover the intended analysis. The helper checks all four scopes and the exact username among linked Pages, handles a bounded list of Pages, then reads each profile’s latest ten media entries. It rejects a duplicate profile, a failed or ambiguous match, an expired grant or a partial panel. Ten different authors per subject are required for interpretation. Authentication can succeed with zero usable calls.
3. Successful setup saves one private current summary and enables the existing `--weekday` reader for that connection. It binds a nonsecret registration in `.editorial/instagram-weekday.json` to the saved Instagram configuration. An absent switch skips all account reads. A mismatch makes no network call. Only the Instagram read uses this grant. No X request, schedule change, publication, raw post archive, model approval or benchmark enrollment follows from setup.
4. Use `npm run editorial:instagram` to refresh just this approved connection, or `npm run editorial:pause-instagram` to stop subsequent weekday reads while preserving manual settings. A manual replacement stops weekday access until verified again. Renew a declined or expired grant via the same verified setup. To revoke the app entirely use Meta's access controls. The private board at `#social-connections` distinguishes opt-in, delivery and API failures. View the 24-hour summary in `.editorial/instagram-current.json`. The publisher receives transport status only. Source text, account IDs and error messages never enter this summary.

The manual setup without `--discover` remains available for earlier installations. It verifies no provider response and grants no weekday access.

#### Optional Instagram reader through Zernio

This path works without the publisher's own Meta app. It still requires an authorized professional Instagram account linked to a Facebook Page. It gives that external provider access to the connected account. Use direct Meta access above if you do not want a second provider.

1. On the publisher Mac, open [Connect through Zernio](../scripts/connect-instagram-zernio.command). In [Zernio](https://zernio.com/dashboard) use a dedicated profile and confirm that adding Instagram stays within the [free allowance](https://docs.zernio.com/pricing/social). On December 14, 2026 this covered two connected accounts per team. A separately connected Page and a separately connected ad account each use another slot. Leave X, paid accounts and auto top-up off.
2. Select Facebook Login for Instagram and [Read only](https://docs.zernio.com/guides/connecting-accounts#read-only). Classic Instagram Login cannot perform Business Discovery. Meta can bundle permissions on the consent screen. Zernio documents blocking writes on a read-only connection. The publisher uses only account and professional-profile reads. It never calls the inbox, comments or posting APIs.
3. Create a [restricted API key](https://zernio.com/dashboard/api-keys) for just that profile. Choose read permission and leave only Accounts and Analytics enabled. Do not proceed if the dashboard requires a broader key or payment. The reader verifies the account's requested areas. Key permissions are configured separately in the dashboard.
4. At the Terminal prompt, enter the linked username and 1–20 professional usernames approved for private analysis under the [applicable terms](https://zernio.com/terms). Use the dedicated key only at the hidden Keychain prompt. With an existing connection the command is `npm run editorial:connect-instagram-zernio`. A verified setup replaces the Instagram entry only. The key stays in macOS Keychain. The private config contains a local reference, the account identity, the approved handles and a digest binding each handle to its account ID. The weekday switch can be paused with `npm run editorial:pause-instagram`. Revoke unused keys in Zernio and remove their retired items in Keychain Access.
5. The [API v2 contract](https://zernio.com/openapi-v2.json) uses `GET /accounts` for setup, `GET /accounts/{accountId}` for subsequent verification and `GET /accounts/{accountId}/profile-lookups` for the ten latest media per selected profile. The sample is marked capped when a cursor remains or a page reaches ten items. A changed identity, ambiguous result, invalid media, missing scope or failed profile withholds the whole reading. No extra page is requested. `npm run editorial:instagram` can recheck a connected weekday panel. `npm run editorial:digest` reads the 24-hour private summary without a request. Only aggregate counts at the ten-author threshold are interpreted. There is no corpus, benchmark enrollment, public output or vote.

### Manual account settings

From `web` on the publishing Mac, run `python3 scripts/setup-following-feeds.py x` or `python3 scripts/setup-following-feeds.py instagram` in an interactive Terminal. Secret prompts hide typed and pasted values. The helper preserves the other platform's settings and writes the ignored `.editorial/following-config.json` with mode 0600. Its shape is:

```json
{
  "x": {
    "userId": "numeric ID of the account whose Following timeline to read",
    "apiKey": "X app API key",
    "apiSecret": "X app API key secret",
    "accessToken": "OAuth 1.0a user access token for that account",
    "accessSecret": "OAuth 1.0a user access token secret"
  },
  "xPublic": { "bearerToken": "X app bearer token for public recent search" },
  "instagram": {
    "graphVersion": "version shown by the Meta app dashboard, in vNN.0 form",
    "accountId": "numeric ID of the connected professional Instagram account",
    "token": "authorized Meta user token",
    "handles": ["approved_public_professional_handle"]
  }
}
```

Use a read-only X developer app and generate its OAuth 1.0a user credentials for the chosen account. Follow the desired accounts from that profile. The collector reads one page of up to 100 posts per New York calendar day, expands authors to verify public visibility, and marks paginated samples as truncated. At the published standard rates, up to 100 post reads and 100 user reads cost up to $1.50 per page. The same-day guard avoids duplicate billable reads. [X home timeline](https://docs.x.com/x-api/posts/timelines/quickstart/reverse-chron-quickstart) · [X pricing](https://docs.x.com/x-api/getting-started/pricing)

Check the configured search app with `npm run editorial:x-access` from `web`. This explicit, read-only command uses [X’s credit endpoint](https://docs.x.com/x-api/usage/get-usage-credits) once. It acquires the digest lock and leaves both the search reservation and the post sample untouched. A zero usable balance, access problem or invalid response exits 2. The owner-only `.editorial/x-access-current.json` stores the status and check time. No amounts, grant details, credentials or provider response are retained. Only a positive validated total exits 0. This does not authorize spending, guarantee enough credit for a page, or verify post search permissions. The weekday free-source run never queries billing or X search.

Refresh `npm run consensus:evaluate-directions -- --board` to view **Social connections → X public search** at `.consensus/private-research/study-progress.html#x-access`. A configuration change or 24 hours ends the check’s validity on refresh. The private HTML is a dated snapshot. The app result, direct post delivery and third-party coverage appear separately.

Set up public search with `python3 scripts/setup-following-feeds.py x-public`. When configured, it takes precedence over the personal timeline. It searches the same 24-hour window separately for SPY, QQQ, IWM, DIA and TLT. Each query reads up to two pages of 20 results and stops once the instrument reaches ten eligible authors or the results end. The shared daily guard limits the job to one run per New York date. The maximum is 200 posts and 200 expanded user reads, or up to $3 at standard rates before X's deduplication. Search uses existing API credits. It records which queries hit the page limit or failed and suppresses undersized instrument readings. [X recent search](https://docs.x.com/x-api/posts/search/quickstart/recent-search) · [X pricing](https://docs.x.com/x-api/getting-started/pricing)

For Instagram, authorize a professional account linked to a Facebook Page in a Meta app with Business Discovery access. List up to 20 public Business or Creator handles in lowercase. Business Discovery reads those accounts' media directly. Renew the token when Meta indicates expiry. [Meta API collection](https://www.postman.com/meta/instagram/collection/6yqw8pt/instagram-api)

For X and Instagram, the script analyzes the last 24 hours in memory and keeps one latest relevant contribution per author and instrument. It withholds stance counts below ten authors and saves no post text or account identifiers. Use an entitlement approved for the intended text analysis. External social publication or model use requires the applicable grant and the existing validation. Unavailable accounts are reported independently, and a feed failure does not stop official collection.

In the existing Codex chat, read the evidence JSON and ask for a concise **market-wide** brief with supporting observations, opposing observations, things to watch and limitations. Save the candidate under `.editorial/candidate-YYYY-MM-DD.json`.

Write the public `message` for readers, for example “Reviewed against dated primary sources.” Name the subscription only in private workflow records or the dedicated model metadata. Use the shape of `lib/published-brief.json`: `status: "ok"`, `scope: "market"`, a current ISO `createdAt`, `message`, `data`, and `sources`. `data` contains `headline`, `summary`, arrays `bull`, `bear`, `watch` of `{ "text": "...", "sourceIds": ["..."] }`, and `limitations`. Use source IDs and URLs exactly from the collected manifest. A source can be included only when its status is `ok`. The publication time must be after collection and cannot be in the future.

No provider API key or separate model call is needed for this step. Work inside the subscription-backed Codex chat. The scripts cannot establish who wrote a candidate or whether its interpretation is sound.

For an instrument report, use the same shape with `scope: "instrument"` and `symbol` equal to one of `SPY`, `QQQ`, `IWM`, `DIA` or `TLT`. It must contain a claim citing that instrument's related futures contract as mapped in `lib/instrument-reports.ts`. The publisher validates the mapping against the evidence, preventing one contract from being labelled as another instrument. Save separate candidates, for example `.editorial/candidate-YYYY-MM-DD-SPY.json`, and validate each against the collected evidence. Do not copy the market-wide text into five instrument labels. Describe the related futures/ETF distinction and the unavailable price, options and gamma inputs. These contextual reports do not claim to recreate a validated intraday bias model.

Before publishing, independently check every numerical claim against the saved observations: recalculate long-minus-short balances, preserve contract namespaces, check million-to-trillion conversions and rounding, and distinguish filing dates from report periods. State source lags and revisions. Do not turn positioning into investor intent, old research into a current signal, or hosted charts into evidence that was not collected. Avoid unsupported return, accuracy or trading guarantees.

## 3. Validate without changing anything

Use the exact evidence filename printed by the collector:

```sh
node --experimental-strip-types scripts/publish-editorial-brief.ts \
  .editorial/candidate-YYYY-MM-DD.json \
  .editorial/evidence-YYYY-MM-DD.json \
  --check
```

Validation checks the research shape, every claim's citation IDs, matching evidence URLs, public HTTPS host allowlist, source availability, scope, timestamps, observations and limitations. It rejects credential-bearing URLs and credential fields. This structural validation does **not** prove factual support, so the numerical and editorial review above remains necessary. `--check` creates no publication files or directories.

## 4. Publish locally, verify, then deploy

```sh
node --experimental-strip-types scripts/publish-editorial-brief.ts \
  .editorial/candidate-YYYY-MM-DD.json \
  .editorial/evidence-YYYY-MM-DD.json
npm test
npm run typecheck
npm run build
```

The publisher archives the validated brief and evidence under `public/reports/YYYY-MM-DD-HHMMSSZ-HASH-{brief,evidence}.json` and atomically replaces `lib/published-brief.json`. Instrument archive names also include their ticker, and their latest publication is `lib/published-instruments/SYMBOL.json`. Publishing one report does not overwrite another instrument or the market edition. The filename uses the UTC publication date, not the market observation date. Archives are immutable; an identical publication is idempotent. A candidate older than that report's current publication is rejected. Validation failure leaves the current publication and archives untouched. No prose is generated and no deployment occurs.

Review the rendered brief, source links, observation dates and unavailable states. Inspect the Git diff, then use the project's existing authorized deployment workflow. Verify the production page separately; a local file update does not establish a live release. Keep evidence archives with the release so readers can inspect the basis of historical briefs.

A shared kernel-held lock on `.editorial/publish.lock` prevents concurrent editorial publishers, consensus publication and evaluation. Process exit releases the lock; the file itself may remain. Never unlink the lock file or infer an active owner from file existence alone. The latest brief remains a complete old or new JSON document; readers never see a partly written replacement.

The application labels a brief older than 72 hours as historical. A continuation loop can collect evidence and ask the subscription-backed Codex chat to prepare the next edition, but should publish only after the same review and verification steps. No generation is attached to public page reads.

For the daily loop, review the market edition and each instrument separately. Publish only reports with meaningful new evidence or a substantive corrected interpretation; do not bump five timestamps merely because the collector ran again. `GET /api/research` serves the market edition; `GET /api/research?symbol=SPY` serves that instrument. Unsupported symbols receive an explicit unavailable publication, never the market brief under a different label.
