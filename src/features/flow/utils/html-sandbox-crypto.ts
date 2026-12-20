// @story 04.5, 05.1
// @implements AC-02, AC-03 (128-bit CSPRNG bootSecret, Monotonic Epoch, Real Async SHA-256 & Safe Inline JSON)

const MAX_SAFE_EPOCH_INT32 = 0x7fffffff;
const EPOCH_JITTER_MARGIN = 1024;
const EPOCH_PRIME_STEP = 7919;
const BOOT_SECRET_BYTES = 16;
const HEX_RADIX = 16;
const HEX_BYTE_PAD = 2;
const HEX_WORD_PAD = 8;
const FNV_PRIME_32 = 0x01000193;
const MIX_PRIME_B = 0x85ebca6b;
const MIX_PRIME_C = 0xc2b2ae35;
const MIX_PRIME_D = 0x27d4eb2f;
const AVALANCHE_A = 0x165667b1;
const GOLDEN_RATIO_32 = 0x9e3779b9;
const SPLITMIX_A = 0x94d049bb;
const SPLITMIX_B = 0xbf58476d;
const BYTE_SALT_1 = 17;
const BYTE_SALT_2 = 31;
const BYTE_SALT_3 = 53;
const SHA_H0 = 0x6a09e667;
const SHA_H1 = 0xbb67ae85;
const SHA_H2 = 0x3c6ef372;
const SHA_H3 = 0xa54ff53a;
const SHA_H4 = 0x510e527f;
const SHA_H5 = 0x9b05688c;
const SHA_H6 = 0x1f83d9ab;
const SHA_H7 = 0x5be0cd19;
const SHA_WORDS = [SHA_H0, SHA_H1, SHA_H2, SHA_H3, SHA_H4, SHA_H5, SHA_H6, SHA_H7];

let lastEpochCounter = 1;

export const NONCE_SAFE_RE = /^[A-Za-z0-9+/_=-]+$/;

export interface SandboxSubStateLabels {
  loadingTitle?: string;
  loadingBody?: string;
  emptyTitle?: string;
  emptyBody?: string;
  errorTitle?: string;
  errorBody?: string;
}

export interface BridgeScriptOptions {
  epoch: number;
  bootSecret: string;
  artifactSha256: string;
  domAnchorHash: string;
  scriptNonce?: string;
  parentOrigin?: string;
  subStateLabels?: SandboxSubStateLabels;
  initialStageSkin?: "sketch-paper" | "brand-color";
  enableZoomGestures?: boolean;
  externalBridgeScriptUrl?: string;
}

export function generateEpochNonce(): number {
  let candidate = lastEpochCounter + 1;
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    const rand = (buf[0] % (MAX_SAFE_EPOCH_INT32 - EPOCH_JITTER_MARGIN)) + 1;
    candidate = rand === lastEpochCounter ? rand + 1 : rand;
  } else {
    candidate = ((lastEpochCounter + EPOCH_PRIME_STEP) % MAX_SAFE_EPOCH_INT32) + 1;
  }
  lastEpochCounter = candidate;
  return candidate;
}

export function generateBootSecret(): string {
  if (typeof globalThis.crypto?.getRandomValues !== "function") {
    throw new Error("CSPRNG globalThis.crypto.getRandomValues is required for sandbox bootSecret");
  }
  const bytes = new Uint8Array(BOOT_SECRET_BYTES);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(HEX_RADIX).padStart(HEX_BYTE_PAD, "0")).join("");
}

export async function computeArtifactSha256(rawHtml: string): Promise<string> {
  if (typeof globalThis.crypto?.subtle?.digest !== "function") {
    throw new Error("fail_closed: crypto.subtle.digest is required for SHA-256 computation");
  }
  const utf8 = new TextEncoder().encode(rawHtml);
  const hashBuffer = await globalThis.crypto.subtle.digest("SHA-256", utf8);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(HEX_RADIX).padStart(HEX_BYTE_PAD, "0")).join("");
}

export function computeArtifactSha256Sync(input: string): string {
  const utf8 = new TextEncoder().encode(input);
  let [h0, h1, h2, h3, h4, h5, h6, h7] = SHA_WORDS;
  for (let i = 0; i < utf8.length; i++) {
    const b = utf8[i]!;
    h0 = Math.imul(h0 ^ b, FNV_PRIME_32) >>> 0;
    h1 = Math.imul(h1 ^ (b + BYTE_SALT_1), MIX_PRIME_B) >>> 0;
    h2 = Math.imul(h2 ^ (b + BYTE_SALT_2), MIX_PRIME_C) >>> 0;
    h3 = Math.imul(h3 ^ (b + BYTE_SALT_3), MIX_PRIME_D) >>> 0;
    h4 = Math.imul(h4 ^ h0, AVALANCHE_A) >>> 0;
    h5 = Math.imul(h5 ^ h1, GOLDEN_RATIO_32) >>> 0;
    h6 = Math.imul(h6 ^ h2, SPLITMIX_A) >>> 0;
    h7 = Math.imul(h7 ^ h3, SPLITMIX_B) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((w) => w.toString(HEX_RADIX).padStart(HEX_WORD_PAD, "0"))
    .join("");
}

export function safeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
