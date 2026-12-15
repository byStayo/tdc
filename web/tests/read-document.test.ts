import assert from "node:assert/strict";
import test from "node:test";
import { DocumentReadTimeout, documentError, readDocument, retryDocumentOnce, documentReviewCache } from "../lib/consensus/read-document.ts";

test("the second local read starts only after a timeout", async () => {
  for (const details of [{code:75}, {killed:true,signal:"SIGTERM" as const}]) {
    let attempts = 0;
    const error = documentError(Object.assign(Error("private text"), details));
    assert.ok(error instanceof DocumentReadTimeout);
    assert.doesNotMatch(error.message, /private/);
    const result = await retryDocumentOnce(async () => {
      if (++attempts === 1) throw error;
      return "parsed";
    });
    assert.equal(result, "parsed");
    assert.equal(attempts, 2);
    attempts = 0;
    await assert.rejects(retryDocumentOnce(async () => {
      attempts++;
      throw error;
    }), DocumentReadTimeout);
    assert.equal(attempts, 2);
  }
});

test("a failed original, refusal, external stop or excessive output is final", async () => {
  for (const details of [{code:1}, {code:124}, {code:"ENOENT"}, {killed:false, signal:"SIGTERM" as const},
    {code:"ERR_CHILD_PROCESS_STDIO_MAXBUFFER", killed:true, signal:"SIGTERM" as const}]) {
    let attempts = 0;
    const error = documentError(Object.assign(Error("private text"), details));
    assert.doesNotMatch(error.message, /private/);
    assert.ok(!(error instanceof DocumentReadTimeout));
    await assert.rejects(retryDocumentOnce(async () => { attempts++; throw error; }));
    assert.equal(attempts, 1);
  }
});

test("a read-only review reuses a parse only for identical inputs in the same run", async () => {
  const args = ["-B", "file.py", "2026-03-31"];
  const parser = Buffer.from("version 1"), input = Buffer.from("first");
  const run = documentReviewCache();
  let calls = 0;
  const parse = async () => String(++calls);
  assert.equal(await run(args,parser,input,parse),"1");
  assert.equal(await run([...args],Buffer.from(parser),"first",parse),"1");
  assert.equal(await run([...args,"--flag"],parser,input,parse),"2");
  assert.equal(await run(args,Buffer.from("version 2"),input,parse),"3");
  input[0]++;
  assert.equal(await run(args,parser,input,parse),"4");
  assert.equal(await documentReviewCache()(args,parser,input,parse),"5");
  await assert.rejects(run(args,parser,"new",async()=>{throw new DocumentReadTimeout();}),DocumentReadTimeout);
  assert.equal(await run(args,parser,"new",parse),"6");
  for(let n=0;n<24;n++) await run(args,parser,String(n),parse);
  assert.equal(await run(args,parser,"extra",parse),"31");
  assert.equal(await run(args,parser,"extra",parse),"32");
});

test("the document readers reject malformed originals without logging their contents", async () => {
  const value = "private only";
  await assert.rejects(readDocument({report:"manager",header:value,cover:Buffer.from(value),table:Buffer.from(value)}),
    /^Error: Local document reader could not reconcile the original$/);
  await assert.rejects(readDocument({report:"federal", data:value}), /^Error: Local document reader could not reconcile the original$/);
  await assert.rejects(readDocument({report:"irish", data:Buffer.from(value), end:"2026-03-31"}), /^Error: Local document reader could not reconcile the original$/);
});
