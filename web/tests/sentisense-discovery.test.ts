import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { identities } from "../lib/consensus/etf-evidence-reader.ts";
import { checkRetainedAccess } from "../lib/consensus/sentisense-discovery.ts";
import { sentisenseCredential } from "../lib/consensus/sentisense.ts";

const funds = Object.entries(identities).map(([ticker, [kbEntityId, issuer, name]]) =>
  ({ ticker, kbEntityId, issuer, name, assetClass: ticker === "TLT" ? "Bond" : "Equity" }));
const metrics = [{ id: "test-kpi", name: "Sample", category: "example", chartType: "line" }];
const pause = async (ms: number) => { assert.equal(ms, 2600); };
const fake = "ss_live_synthetic_test";
const response = (rows: unknown, temporary = false, perMinute: number | undefined = 30) => {
  const body = Buffer.from(JSON.stringify(rows));
  return {
    body, sha256: createHash("sha256").update(body).digest("hex"),
    temporary, perMinute, retrievedAt: new Date().toISOString()
  };
};
async function setup(t: TestContext, seconds = 1800) {
  const root = await mkdtemp(join(tmpdir(), "tdc-kept-"));
  const env = process.env.SENTISENSE_API_KEY;
  delete process.env.SENTISENSE_API_KEY;
  t.after(async () => {
    if (env !== undefined) process.env.SENTISENSE_API_KEY = env;
    await rm(root, { recursive: true, force: true });
  });
  await writeFile(join(root, "temporary-access.json"), JSON.stringify({
    apiKey: fake, expiresAt: Math.floor(Date.now() / 1000) + seconds,
  }), { mode: 0o600 });
  return root;
}

test("a cached options day can recognize retention using six Discovery reads, zero monthly requests", async t => {
  const root = await setup(t), paths: string[] = [];
  const receive = async (path: string, key: unknown) => {
    assert.equal(key, fake);
    paths.push(path);
    return response(path === "etfs" ? funds : metrics);
  };
  const status = await checkRetainedAccess(root, { receive, pause });
  assert.deepEqual(status, { status: "confirmed_free", requests: 6 });
  assert.deepEqual(paths, ["etfs", ...["AAPL", "AMD", "MSFT", "NVDA", "QCOM"].map(s => "stocks/" + s + "/kpis/types")]);
  assert.equal((await sentisenseCredential(root)).access, "configured");
  assert.deepEqual(await checkRetainedAccess(root, { receive, pause }), { status: "configured", requests: 0 });
  assert.equal(paths.length, 6);
  assert.deepEqual((await readdir(root)).sort(), ["discovery-attempts", "kept-receipt.json", "temporary-access.json"]);
  assert(!JSON.stringify(status).includes(fake));
  assert(!(await readFile(join(root, "kept-receipt.json"), "utf8")).includes(fake));
});

test("a preview with cached options costs just one directory read per date", async t => {
  const root = await setup(t);
  let reads = 0;
  const receive = async () => { reads++; return response(funds, true, 10); };
  const pair = await Promise.all([checkRetainedAccess(root, { receive, pause }), checkRetainedAccess(root, { receive, pause })]);
  assert.deepEqual(pair.map(r => r.status).sort(), ["already_checked", "temporary"]);
  assert.equal(reads, 1);
  assert.equal((await sentisenseCredential(root)).access, "temporary");
});

test("expiry prevents dispatch even while a provider keep link might remain open", async t => {
  const root = await setup(t, -1);
  const result = await checkRetainedAccess(root, { receive: async () => { throw Error("Unexpected call"); }, pause });
  assert.deepEqual(result, { status: "temporary-credential-expired", requests: 0 });
  assert.deepEqual(await readdir(root), ["temporary-access.json"]);
});

for (const kind of ["missing-fund", "missing-limit", "wrong-limit", "partial", "refused", "changed", "dupe", "bad-digest"]) {
  test("directory recognition fails closed on " + kind, async t => {
    const root = await setup(t);
    let n = 0;
    const receive = async (path: string) => {
      n++;
      if (path === "etfs") {
        if (kind === "missing-fund") return response(funds.slice(1));
        if (kind === "missing-limit") return { ...response(funds), perMinute: undefined };
        if (kind === "wrong-limit") return response(funds, false, 10);
        return response(funds);
      }
      if (n === 5) {
        if (kind === "partial") return response(metrics, true);
        if (kind === "refused") throw Error("Private refusal " + fake);
        if (kind === "changed") await writeFile(join(root, "credentials.json"), JSON.stringify({ apiKey: fake + "_other" }), { mode: 0o600 });
        if (kind === "dupe") return response([...metrics, ...metrics]);
        if (kind === "bad-digest") return { ...response(metrics), sha256: "f".repeat(64) };
      }
      return response(metrics);
    };
    const result = await checkRetainedAccess(root, { receive, pause });
    assert.equal(result.status, "unconfirmed");
    assert(n <= 5);
    assert(!JSON.stringify(result).includes(fake));
    assert(!(await readdir(root)).includes("kept-receipt.json"));
    assert.equal((await checkRetainedAccess(root, { receive, pause })).requests, 0);
  });
}
