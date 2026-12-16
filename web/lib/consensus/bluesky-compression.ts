import { constants, zstdDecompressSync } from "node:zlib";
import { BlueskyFailure } from "./bluesky-failure.ts";

// Jetstream v2 sends one dictionary-compressed JSON message per WebSocket frame.
// Neither the dictionary nor decoded events may enter files, errors or analytics.
const DICTIONARY_URL = "https://jetstream.us-east.bsky.network/xrpc/network.bsky.jetstream.getZstdDictionary";
const MAX_DICTIONARY = 131_072;
const MAX_EVENT = 131_072;
const WINDOW_LOG = 22;
export const MAX_DECODED_BYTES = 150_000_000;

export async function jetstreamDictionary(budget: number) {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await fetch(DICTIONARY_URL, {
      redirect: "error", credentials: "omit", signal: AbortSignal.timeout(8_000),
    });
    reader = response.body?.getReader();
    const id = Number(response.headers.get("x-zstd-dictionary-id"));
    if (response.status !== 200 || !reader || response.headers.get("content-type")?.split(";")[0].trim() !== "application/octet-stream"
      || !Number.isSafeInteger(id) || id < 1 || id > 0xffffffff) throw new BlueskyFailure("dictionary_invalid");
    const limit = Math.min(MAX_DICTIONARY, budget);
    if (Number(response.headers.get("content-length")) > limit) throw new BlueskyFailure("byte_limit");
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.length;
      if (bytes > limit) throw new BlueskyFailure("byte_limit");
      chunks.push(part.value);
    }
    const dictionary = Buffer.concat(chunks, bytes);
    if (bytes < 8 || dictionary.readUInt32LE(0) !== 0xec30a437 || dictionary.readUInt32LE(4) !== id)
      throw new BlueskyFailure("dictionary_invalid");
    return { id, dictionary };
  } catch (error) {
    if (error instanceof BlueskyFailure) throw error;
    throw new BlueskyFailure("dictionary_unavailable");
  } finally {
    await reader?.cancel().catch(() => {});
  }
}

// RFC 8878 section 3.1. A native decoder accepts concatenated frames, including an
// empty trailing frame. Reject them before decoding, along with a wrong ID.
function singleFrame(data: Buffer, id: number) {
  if (data.length < 9 || data.readUInt32LE(0) !== 0xfd2fb528) return false;
  const descriptor = data[4], singleSegment = !!(descriptor & 32);
  const idSize = [0, 1, 2, 4][descriptor & 3];
  const idStart = singleSegment ? 5 : 6;
  if (!idSize || data.length < idStart + idSize || data.readUIntLE(idStart, idSize) !== id) return false;
  let offset = idStart + idSize + [singleSegment ? 1 : 0, 2, 4, 8][descriptor >>> 6];
  while (offset + 3 <= data.length) {
    const header = data.readUIntLE(offset, 3), type = (header >>> 1) & 3;
    if (type === 3) return false;
    offset += 3 + (type === 1 ? 1 : header >>> 3);
    if (header & 1) return offset + (descriptor & 4 ? 4 : 0) === data.length;
  }
  return false;
}

export function jetstreamDecoder({ dictionary, id }: Awaited<ReturnType<typeof jetstreamDictionary>>) {
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  const options = {
    dictionary, maxOutputLength: MAX_EVENT, rejectGarbageAfterEnd: true,
    params: { [constants.ZSTD_d_windowLogMax]: WINDOW_LOG },
  };
  let decodedBytes = 0;
  return {
    get bytes() { return decodedBytes; },
    decode(data: ArrayBuffer) {
      if (data.byteLength > MAX_EVENT) throw new BlueskyFailure("decoded_limit");
      const packet = Buffer.from(data);
      if (!singleFrame(packet, id)) throw new BlueskyFailure("compressed_frame");
      try {
        const frame = zstdDecompressSync(packet, options);
        decodedBytes += frame.length;
        if (decodedBytes > MAX_DECODED_BYTES) throw new BlueskyFailure("decoded_limit");
        return utf8.decode(frame);
      } catch (error) {
        if (error instanceof BlueskyFailure) throw error;
        if ((error as NodeJS.ErrnoException)?.code === "ERR_BUFFER_TOO_LARGE") throw new BlueskyFailure("decoded_limit");
        throw new BlueskyFailure("compressed_frame");
      }
    },
  };
}
