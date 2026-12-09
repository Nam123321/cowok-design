#!/usr/bin/env node
/**
 * Real Ed25519 Release Checksum Signer & SignedManifestEnvelope Generator
 * (Zero external dependencies, compatible with `verify-desktop-bundle.mjs --verify-signed`
 * and Rust `harness_daemon::tauri_trust`).
 *
 * Usage:
 *   node scripts/release-sign-ed25519.mjs --sign-checksums --key-env COWOK_RELEASE_ED25519_PRIVATE_KEY --dir <dir>
 *   node scripts/release-sign-ed25519.mjs --emit-latest-manifest --key-env COWOK_RELEASE_ED25519_PRIVATE_KEY --version <ver> --seq <int> --dir <dir> --out <path> [--key-id <id>] [--ttl-seconds <sec>]
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

export function canonicalizeJson(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJson);
  }
  if (value !== null && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = canonicalizeJson(value[key]);
    }
    return out;
  }
  return value;
}

export function loadEd25519PrivateKey(rawInput) {
  const trimmed = String(rawInput ?? "").trim();
  if (!trimmed) {
    throw new Error("MISSING_SIGNING_KEY: Ed25519 private key is empty");
  }
  let privateKey;
  if (trimmed.includes("BEGIN PRIVATE KEY")) {
    privateKey = crypto.createPrivateKey({ key: trimmed, format: "pem" });
  } else {
    const raw = Buffer.from(trimmed, "base64");
    if (raw.length === 32) {
      privateKey = crypto.createPrivateKey({
        key: Buffer.concat([PKCS8_ED25519_PREFIX, raw]),
        format: "der",
        type: "pkcs8",
      });
    } else if (raw.length === 64) {
      privateKey = crypto.createPrivateKey({
        key: Buffer.concat([PKCS8_ED25519_PREFIX, raw.subarray(0, 32)]),
        format: "der",
        type: "pkcs8",
      });
    } else {
      privateKey = crypto.createPrivateKey({ key: raw, format: "der", type: "pkcs8" });
    }
  }
  const pubSpki = crypto.createPublicKey(privateKey).export({ format: "der", type: "spki" });
  const rawPub32 = pubSpki.subarray(pubSpki.length - 32);
  return {
    privateKey,
    publicKeyBase64: rawPub32.toString("base64"),
  };
}

export function signChecksumFiles({ dir, rawPrivateKey }) {
  const { privateKey, publicKeyBase64 } = loadEd25519PrivateKey(rawPrivateKey);
  const absDir = path.resolve(dir);
  const signed = [];
  for (const name of fs.readdirSync(absDir)) {
    if (!/^SHA256SUMS.*\.txt$/i.test(name)) continue;
    const full = path.join(absDir, name);
    if (!fs.statSync(full).isFile()) continue;
    const payload = fs.readFileSync(full);
    const sig = crypto.sign(null, payload, privateKey);
    const sigPath = `${full}.sig`;
    fs.writeFileSync(sigPath, `${sig.toString("base64")}\n`, "utf8");
    signed.push({ file: name, sigFile: `${name}.sig` });
  }
  if (signed.length === 0) {
    throw new Error(`No SHA256SUMS*.txt files found under ${absDir}`);
  }
  return { ok: true, publicKeyBase64, signed };
}

function collectReleaseArtifacts(rootDir) {
  const artifacts = [];
  const stack = [rootDir];
  while (stack.length > 0) {
    const cur = stack.pop();
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
        continue;
      }
      if (!entry.isFile()) continue;
      if (
        entry.name.endsWith(".sig") ||
        /^SHA256SUMS.*\.txt$/i.test(entry.name) ||
        entry.name === "latest.json"
      ) {
        continue;
      }
      const stat = fs.statSync(full);
      if (stat.size <= 0) continue;
      const sha256 = crypto.createHash("sha256").update(fs.readFileSync(full)).digest("hex");
      const relPath = path.relative(rootDir, full).split(path.sep).join("/");
      artifacts.push({
        artifactId: entry.name,
        relativePath: relPath,
        byteSize: stat.size,
        sha256,
      });
    }
  }
  artifacts.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  return artifacts;
}

export function emitSignedLatestManifest({
  dir,
  outPath,
  rawPrivateKey,
  version,
  manifestSeq,
  keyId = "cowok-release-ed25519-v1",
  channel = "desktop",
  ttlSeconds = 365 * 24 * 3600,
}) {
  if (!Number.isInteger(manifestSeq) || manifestSeq < 1) {
    throw new Error(`Invalid manifestSeq: ${manifestSeq}`);
  }
  const absDir = path.resolve(dir);
  const artifacts = collectReleaseArtifacts(absDir);
  if (artifacts.length === 0) {
    throw new Error(`No non-empty release artifacts found under ${absDir}`);
  }

  const { privateKey, publicKeyBase64 } = loadEd25519PrivateKey(rawPrivateKey);
  const issuedAt = Math.floor(Date.now() / 1000);
  const expiresAt = issuedAt + ttlSeconds;
  const payload = {
    channel,
    version,
    releaseSeq: manifestSeq,
    artifacts,
  };
  const payloadCanonicalJson = JSON.stringify(canonicalizeJson(payload));
  const schemaVersion = 1;
  const manifestKind = "desktop_sidecar_integrity";
  const signingInput = `v${schemaVersion}:${keyId}:${manifestKind}:${manifestSeq}:${issuedAt}:${expiresAt}:${payloadCanonicalJson}`;
  const signatureBase64 = crypto
    .sign(null, Buffer.from(signingInput, "utf8"), privateKey)
    .toString("base64");

  const envelope = {
    schemaVersion,
    keyId,
    manifestKind,
    manifestSeq,
    issuedAt,
    expiresAt,
    publicKeyBase64,
    payload,
    payloadCanonicalJson,
    signatureBase64,
  };

  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(envelope, null, 2)}\n`, "utf8");
  return envelope;
}

function getArg(args, flag) {
  const idx = args.indexOf(flag);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : "";
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  try {
    return (
      pathToFileURL(fs.realpathSync(path.resolve(process.argv[1]))).href ===
      pathToFileURL(fs.realpathSync(__filename)).href
    );
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  const args = process.argv.slice(2);
  const keyEnv = getArg(args, "--key-env") || "COWOK_RELEASE_ED25519_PRIVATE_KEY";
  const rawPrivateKey = process.env[keyEnv] || "";

  if (args.includes("--sign-checksums")) {
    const dir = getArg(args, "--dir");
    if (!dir) {
      console.error("--dir <dir> required with --sign-checksums");
      process.exit(2);
    }
    const res = signChecksumFiles({ dir, rawPrivateKey });
    console.log(JSON.stringify(res, null, 2));
  } else if (args.includes("--emit-latest-manifest")) {
    const dir = getArg(args, "--dir");
    const outPath = getArg(args, "--out");
    const version = getArg(args, "--version");
    const seq = Number(getArg(args, "--seq") || "1");
    const keyId = getArg(args, "--key-id") || undefined;
    const channel = getArg(args, "--channel") || "desktop";
    if (!dir || !outPath || !version) {
      console.error("--dir, --out, and --version required with --emit-latest-manifest");
      process.exit(2);
    }
    const env = emitSignedLatestManifest({
      dir,
      outPath,
      rawPrivateKey,
      version,
      manifestSeq: seq,
      keyId,
      channel,
    });
    console.log(
      JSON.stringify(
        {
          ok: true,
          outPath,
          manifestSeq: env.manifestSeq,
          publicKeyBase64: env.publicKeyBase64,
          artifactsCount: env.payload.artifacts.length,
        },
        null,
        2,
      ),
    );
  } else {
    console.error("Specify --sign-checksums or --emit-latest-manifest");
    process.exit(2);
  }
}
