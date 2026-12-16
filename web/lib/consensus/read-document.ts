import { execFile, type ExecFileException } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

// These readers use stdin only. Never pass a fetcher, a credential or a
// publisher to the retry loop. Each child must exit before another can run.
const parsers = {
  fundOptions: { file: new URL("../../scripts/read-fund-options.py", import.meta.url), timeout: 90_000, maxBuffer: 16384 },
  federal: { file: new URL("../../scripts/read-federal-transfers.py", import.meta.url), timeout: 210_000, maxBuffer: 65536 },
  manager: { file: new URL("../../scripts/manager_funds.py", import.meta.url), timeout: 90_000, maxBuffer: 8192 },
  irish: { file: new URL("../../scripts/read_irish_holdings.py", import.meta.url), timeout: 90_000, maxBuffer: 4096 },
};
export class DocumentReadTimeout extends Error {
  constructor() { super("Local document check exceeded its time limit"); }
}

export function documentError(err: ExecFileException) {
  // 75 is the federal reader's explicit timeout for a local PDF or OCR tool.
  // A process refusal, external stop, bad file or overlong response is final.
  if (err.code === 75 || (err.killed && err.signal === "SIGTERM" && err.code == null))
    return new DocumentReadTimeout();
  return Error("Local document reader could not reconcile the original");
}

export async function retryDocumentOnce(read: () => Promise<string>) {
  try {
    return await read();
  } catch (error) {
    if (!(error instanceof DocumentReadTimeout)) throw error;
    return read();
  }
}

// One read-only review first builds the panel and then verifies it. Both
// stages still open and hash their own originals. Cache only successful parser
// output for the exact stdin, arguments and local program in this process.
export function documentReviewCache() {
  const parsed = new Map<string, string>();
  return async (args: readonly string[], program: Buffer, stdin: string | Buffer, parse: () => Promise<string>) => {
    const key = createHash("sha256").update(JSON.stringify([
      args, createHash("sha256").update(program).digest("hex"),
    ])).update("\0").update(stdin).digest("hex");
    const result = parsed.get(key);
    if (result !== undefined) return result;
    const text = await parse();
    if (parsed.size < 24 && text.length > 0 && text.length <= 65536) parsed.set(key, text);
    return text;
  };
}

let preview: ReturnType<typeof documentReviewCache> | undefined;

export function startReadOnlyReview() {
  preview = documentReviewCache();
}

type DocumentInput =
  | { report: "fundOptions"; data: Buffer }
  | { report: "federal"; data: string }
  | { report: "manager"; header: string; cover: Buffer; table: Buffer }
  | { report: "irish"; data: Buffer; end: string };

export async function readDocument(input: DocumentInput) {
  const { file, timeout, maxBuffer } = parsers[input.report];
  const args = ["-B", fileURLToPath(file)];
  if (input.report === "irish") args.push(input.end);
  // Serialize once before either attempt. A retry can only read the same
  // bytes with the same date, never a fresher or older delivery.
  const data = input.report === "manager" ?
    Buffer.concat([Buffer.from(input.header), input.cover, input.table]) : input.report === "federal" ?
    input.data : Buffer.from(input.data);
  const parse = () => retryDocumentOnce(() => new Promise<string>((resolve, reject) => {
    let brokenPipe = false;
    const child = execFile("python3", args, { timeout, maxBuffer, encoding: "utf8" }, (error, out) => {
      if (error) reject(documentError(error));
      else if (brokenPipe) reject(Error("Incomplete document input"));
      else resolve(out);
    });
    child.stdin!.on("error", () => { brokenPipe = true; });
    child.stdin!.end(data);
  }));
  if (!preview) return parse();
  const program = readFileSync(file);
  // N-PORT also uses the shared SEC listing, identity and time checks.
  const fingerprint = input.report === "fundOptions" ?
    Buffer.concat([program,Buffer.from([0]),readFileSync(new URL("../../scripts/collect-sec-etf-flows.py",import.meta.url))]) : program;
  return preview(args, fingerprint, data, parse);
}
