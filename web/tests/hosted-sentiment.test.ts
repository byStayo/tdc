import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { INSTRUMENTS } from "../lib/consensus/types.ts";
import { fundChannels, hostedQuery, hostedSize, hostedSources, parseHostedView, sentimentSandbox } from "../lib/hosted-sentiment.ts";
import { sentimentResponse } from "../lib/hosted-sentiment-frame.ts";

test("all five funds expose exactly the intended hosted components in each theme", async () => {
  const seen = new Set<string>();
  for (const theme of ["light", "dark"] as const) for (const fund of INSTRUMENTS) {
    for (const channel of (fund === "MARKET" ? ["market"] as const : fundChannels)) {
      const q = hostedQuery({ fund, channel, theme });
      assert.deepEqual(parseHostedView(q), { fund, channel, theme });
      const res = sentimentResponse(q);
      assert.equal(res.status, 200);
      const body = await res.text();
      assert.equal((body.match(/<script[^>]+src=/g) ?? []).length, 1);
      assert.equal((body.match(/<adanos-/g) ?? []).length, 1);
      assert.ok(body.includes(`href="${hostedSources[channel].url}" target="_blank" rel="noopener noreferrer">by Adanos</a>`));
      assert.equal(body.includes(' theme="dark"'), theme === "dark");
      if (channel === "market") {
        assert.match(body, /<adanos-retail-gauge/);
        assert.doesNotMatch(body, /ticker=|source=/);
      } else {
        assert.match(body, /<adanos-stock-sentiment/);
        assert.ok(body.includes(`ticker="${fund}"`));
        if (channel === "reddit") assert.doesNotMatch(body, /source=/);
        else assert.ok(body.includes(`source="${channel}"`));
      }
      assert.doesNotMatch(body, /shadowRoot|innerText|textContent|XMLHttpRequest|fetch\(|api[_-]?key|cookie|localStorage|IndexedDB/i);
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.equal(res.headers.get("referrer-policy"), "no-referrer");
      assert.equal(res.headers.get("x-frame-options"), "SAMEORIGIN");
      assert.ok(body.includes('<meta name="referrer" content="no-referrer">'));
      const csp = res.headers.get("content-security-policy")!.split("; ");
      const inline = body.match(/<script>([\s\S]+?)<\/script>/)![1];
      const hash = createHash("sha256").update(inline).digest("base64");
      assert.ok(csp.includes(`script-src 'sha256-${hash}' https://adanos.com/embed/adanos-widgets.js`));
      assert.ok(csp.includes("sandbox " + sentimentSandbox));
      assert.ok(csp.includes("connect-src https://adanos.com"));
      assert.ok(csp.includes("default-src 'none'") && csp.includes("frame-ancestors 'self'"));
      assert.doesNotMatch(csp.join("; "), /allow-same-origin|allow-top-navigation|unsafe-eval|\*|api\.adanos/);
      seen.add(q);
    }
  }
  assert.equal(seen.size, 42);
});

test("reject unexpected funds, channel mismatches, query injection and duplicate parameters", async () => {
  const ok = "fund=SPY&channel=x&theme=light";
  for (const q of ["", ok + "&to=abc", ok + "&fund=QQQ", ok + "&channel=x", ok + "&theme=light",
    ok.replace("SPY", "MARKET"), ok.replace("SPY", "TSLA"), ok.replace("SPY", 'SPY%22%3Ex'),
    ok.replace("=x", "=market"), ok.replace("=x", "=__proto__"), ok.replace("=x", "=constructor"),
    ok.replace("=x", "=reddit%2Bnews"), ok.replace("light", "auto"), ok.replace("theme=", "")]) {
    const res = sentimentResponse(q);
    assert.equal(res.status, 400);
    assert.doesNotMatch(await res.text(), /adanos|script|iframe/i);
  }
});

test("a hosted reader cannot send inputs or resize another frame", () => {
  const source = {} as MessageEventSource, origin = "null";
  const data = { type: "tdc-hosted-size", version: 1, height: 338 };
  const event = { origin, source, data };
  assert.equal(hostedSize(event, source), 338);
  assert.equal(hostedSize(event, {} as MessageEventSource), null);
  assert.equal(hostedSize(event, null), null);
  assert.equal(hostedSize({ ...event, origin: "https://adanos.com" }, source), null);
  for (const invalid of [null, "", {}, { ...data, type: "other" }, { ...data, score: 1 }, { ...data, version: 2 },
    ...["338", null, 99, 721, 220.9, NaN, Infinity].map(height => ({ ...data, height }))])
    assert.equal(hostedSize({ ...event, data: invalid }, source), null);
});
