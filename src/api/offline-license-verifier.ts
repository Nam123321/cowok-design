// @story 14.3
// @implements AC-04 (Browser-Safe Fail-Closed Ed25519 Offline License Verifier — Zero Node Buffer Usage)
import { z } from "zod";
import {
  type OfflineLicensePayload,
  OfflineLicensePayloadSchema,
  createSignedEnvelopeSchema,
} from "../lib/validations/distribution-ops";

const BASE64_PAD_MOD = 4;
const MS_PER_SECOND = 1000;
const ED25519_PUBLIC_KEY_BYTES = 32;
const ED25519_SIGNATURE_BYTES = 64;
const EXPECTED_MANIFEST_SCHEMA_VERSION = 1;
const SIGNATURE_PREVIEW_LEN = 20;
const LICENSE_TOKEN_PREFIX = "cwk_lic_v1.";

const SignedLicenseEnvelopeSchema = createSignedEnvelopeSchema(OfflineLicensePayloadSchema);
type SignedLicenseEnvelope = z.infer<typeof SignedLicenseEnvelopeSchema>;

export interface OfflineLicenseInspectionResult {
  validFormat: boolean;
  signatureVerified: boolean;
  expired: boolean;
  keyId?: string;
  publicKeyBase64?: string;
  signaturePreview?: string;
  payload?: OfflineLicensePayload;
  reason?: string;
}

type EnvelopeBaseMeta = Pick<
  OfflineLicenseInspectionResult,
  "validFormat" | "keyId" | "publicKeyBase64" | "signaturePreview" | "payload"
>;

function decodeBase64Bytes(raw: string): Uint8Array {
  const normalized = raw.trim().replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (BASE64_PAD_MOD - (normalized.length % BASE64_PAD_MOD)) % BASE64_PAD_MOD;
  const padded = normalized + "=".repeat(padLen);
  const binary = globalThis.atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeBase64UrlUtf8(raw: string): string {
  return new TextDecoder().decode(decodeBase64Bytes(raw));
}

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

function compareAsciiKeys(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function canonicalizeJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJsonValue);
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => compareAsciiKeys(a, b));
    const sorted: Record<string, unknown> = {};
    for (const [k, v] of entries) {
      sorted[k] = canonicalizeJsonValue(v);
    }
    return sorted;
  }
  return value;
}

function bytesEqualConstantTime(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function failFormat(reason: string): OfflineLicenseInspectionResult {
  return { validFormat: false, signatureVerified: false, expired: false, reason };
}

function failEnvelope(meta: EnvelopeBaseMeta, reason: string): OfflineLicenseInspectionResult {
  return { ...meta, signatureVerified: false, expired: false, reason };
}

function hasValidEnvelopeConstraints(parsed: SignedLicenseEnvelope): boolean {
  if (parsed.schemaVersion !== EXPECTED_MANIFEST_SCHEMA_VERSION) return false;
  if (parsed.manifestKind !== "license" || parsed.manifestSeq < 1) return false;
  if (!parsed.keyId.trim()) return false;
  return parsed.issuedAt <= parsed.expiresAt && parsed.payload.issuedAt <= parsed.payload.expiresAt;
}

function decodeEnvelopeFromToken(trimmedToken: string): SignedLicenseEnvelope | null {
  try {
    const encoded = trimmedToken.slice(LICENSE_TOKEN_PREFIX.length);
    const jsonText = decodeBase64UrlUtf8(encoded);
    return SignedLicenseEnvelopeSchema.parse(JSON.parse(jsonText));
  } catch {
    return null;
  }
}

async function verifyEnvelopeWebCrypto(
  parsed: SignedLicenseEnvelope,
  trustedB64: string,
  nowUnixSec: number,
  baseMeta: EnvelopeBaseMeta
): Promise<OfflineLicenseInspectionResult> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    return failEnvelope(baseMeta, "WEBCRYPTO_ED25519_UNAVAILABLE");
  }
  try {
    const trustedPkBytes = decodeBase64Bytes(trustedB64);
    const envelopePkBytes = decodeBase64Bytes(parsed.publicKeyBase64);
    const sigBytes = decodeBase64Bytes(parsed.signatureBase64);
    const invalidLen =
      trustedPkBytes.length !== ED25519_PUBLIC_KEY_BYTES ||
      envelopePkBytes.length !== ED25519_PUBLIC_KEY_BYTES ||
      sigBytes.length !== ED25519_SIGNATURE_BYTES;
    if (invalidLen) return failEnvelope(baseMeta, "INVALID_KEY_OR_SIGNATURE_LENGTH");
    if (!bytesEqualConstantTime(trustedPkBytes, envelopePkBytes)) {
      return failEnvelope(baseMeta, "UNTRUSTED_PUBLIC_KEY");
    }

    const signingInput = `v${parsed.schemaVersion}:${parsed.keyId}:${parsed.manifestKind}:${parsed.manifestSeq}:${parsed.issuedAt}:${parsed.expiresAt}:${parsed.payloadCanonicalJson}`;
    const msgBytes = new TextEncoder().encode(signingInput);
    const cryptoKey = await subtle.importKey(
      "raw",
      toExactArrayBuffer(trustedPkBytes),
      { name: "Ed25519" },
      false,
      ["verify"]
    );
    const signatureValid = await subtle.verify(
      "Ed25519",
      cryptoKey,
      toExactArrayBuffer(sigBytes),
      toExactArrayBuffer(msgBytes)
    );
    const expired = parsed.expiresAt <= nowUnixSec || parsed.payload.expiresAt <= nowUnixSec;
    let reason: string | undefined;
    if (!signatureValid) {
      reason = "TAMPERED_SIGNATURE";
    } else if (expired) {
      reason = "EXPIRED_LICENSE";
    }
    return { ...baseMeta, signatureVerified: signatureValid, expired, reason };
  } catch {
    return failEnvelope(baseMeta, "WEBCRYPTO_VERIFY_FAILED");
  }
}

/** Browser-safe fail-closed Ed25519 offline license verifier (zero Node Buffer usage). */
export async function inspectOfflineLicenseToken(
  token: string,
  trustedPublicKeyBase64: string,
  nowUnixSec = Math.floor(Date.now() / MS_PER_SECOND)
): Promise<OfflineLicenseInspectionResult> {
  const trimmed = token.trim();
  if (!trimmed.startsWith(LICENSE_TOKEN_PREFIX)) {
    return failFormat("MISSING_TOKEN_PREFIX");
  }
  const trustedB64 = trustedPublicKeyBase64.trim();
  if (!trustedB64) {
    return failFormat("MISSING_TRUSTED_PUBLIC_KEY");
  }
  const parsed = decodeEnvelopeFromToken(trimmed);
  if (!parsed) {
    return failFormat("MALFORMED_ENVELOPE");
  }

  const baseMeta: EnvelopeBaseMeta = {
    validFormat: true,
    keyId: parsed.keyId,
    publicKeyBase64: parsed.publicKeyBase64,
    signaturePreview: parsed.signatureBase64.slice(0, SIGNATURE_PREVIEW_LEN),
    payload: parsed.payload,
  };

  if (!hasValidEnvelopeConstraints(parsed)) {
    return failEnvelope(baseMeta, "INVALID_ENVELOPE_CONSTRAINTS");
  }
  const recomputedCanonical = JSON.stringify(canonicalizeJsonValue(parsed.payload));
  if (recomputedCanonical !== parsed.payloadCanonicalJson) {
    return failEnvelope(baseMeta, "TAMPERED_PAYLOAD_CANONICAL_JSON");
  }
  return verifyEnvelopeWebCrypto(parsed, trustedB64, nowUnixSec, baseMeta);
}
