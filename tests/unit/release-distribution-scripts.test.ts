import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { stampReleaseManifests } from "../../scripts/release-stamp-checksums.mjs";
import { emitSignedLatestManifest, signChecksumFiles } from "../../scripts/release-sign-ed25519.mjs";

const REPO_ROOT = path.resolve(__dirname, "../..");
const tempDirs: string[] = [];

function mkTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cowok-dist-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("4-channel release distribution scripts", () => {
  it("stamps real SHA-256 digests into npm and Homebrew manifests with zero placeholders", () => {
    const tmp = mkTmpDir();
    const checksumsDir = path.join(tmp, "checksums");
    fs.mkdirSync(checksumsDir, { recursive: true });

    const fakeDigests = {
      "cowok-design-v1.0.0-aarch64-apple-darwin": "a".repeat(64),
      "cowok-design-v1.0.0-x86_64-apple-darwin": "b".repeat(64),
      "cowok-design-v1.0.0-aarch64-unknown-linux-gnu": "c".repeat(64),
      "cowok-design-v1.0.0-x86_64-unknown-linux-gnu": "d".repeat(64),
      "cowok-design-v1.0.0-x86_64-pc-windows-msvc.exe": "e".repeat(64),
      "cowok-design-v1.0.0-aarch64-apple-darwin.tar.gz": "1".repeat(64),
      "cowok-design-v1.0.0-x86_64-apple-darwin.tar.gz": "2".repeat(64),
      "cowok-design-v1.0.0-aarch64-unknown-linux-gnu.tar.gz": "3".repeat(64),
      "cowok-design-v1.0.0-x86_64-unknown-linux-gnu.tar.gz": "4".repeat(64),
    };

    const sumLines = Object.entries(fakeDigests)
      .map(([name, sha]) => `${sha}  ${name}`)
      .join("\n");
    fs.writeFileSync(path.join(checksumsDir, "SHA256SUMS-all.txt"), `${sumLines}\n`, "utf8");

    const npmOut = path.join(tmp, "out", "package.json");
    const brewOut = path.join(tmp, "out", "cowok-design.rb");
    const res = stampReleaseManifests({
      checksumsDir,
      npmOutPath: npmOut,
      homebrewOutPath: brewOut,
      version: "1.0.0",
    });

    expect(res.ok).toBe(true);
    expect(res.stampedNpmTargets).toContain("win32-x64");
    const stampedNpm = JSON.parse(fs.readFileSync(npmOut, "utf8"));
    expect(stampedNpm.version).toBe("1.0.0");
    expect(stampedNpm.cowokReleaseBaseUrl).toBe(
      "https://github.com/Nam123321/cowok-design/releases/download",
    );
    expect(stampedNpm.cowokChecksums["win32-x64"].asset).toBe(
      "cowok-design-v1.0.0-x86_64-pc-windows-msvc.exe",
    );
    expect(stampedNpm.cowokChecksums["win32-x64"].sha256).toBe("e".repeat(64));

    const stampedRb = fs.readFileSync(brewOut, "utf8");
    expect(stampedRb).toContain('homepage "https://github.com/Nam123321/cowok-design"');
    expect(stampedRb).toContain(`sha256 "${"1".repeat(64)}"`);
    expect(stampedRb).not.toContain("REPLACE_WITH_RELEASE_SHA256_");
  });

  it("signs SHA256SUMS + latest.json with Ed25519 and verifies via verify-desktop-bundle.mjs (fail-closed on tamper)", () => {
    const tmp = mkTmpDir();
    const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
    const privPem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
    const pubDer = publicKey.export({ format: "der", type: "spki" });
    const rawPub32 = pubDer.subarray(pubDer.length - 32).toString("base64");

    const artifactDir = path.join(tmp, "artifacts");
    fs.mkdirSync(artifactDir, { recursive: true });
    fs.writeFileSync(path.join(artifactDir, "cowok-design-v1.0.0-aarch64-apple-darwin"), "binary-bytes");
    fs.writeFileSync(
      path.join(artifactDir, "SHA256SUMS-aarch64-apple-darwin.txt"),
      `${"a".repeat(64)}  cowok-design-v1.0.0-aarch64-apple-darwin\n`,
    );

    const sigRes = signChecksumFiles({ dir: artifactDir, rawPrivateKey: privPem });
    expect(sigRes.publicKeyBase64).toBe(rawPub32);
    expect(fs.existsSync(path.join(artifactDir, "SHA256SUMS-aarch64-apple-darwin.txt.sig"))).toBe(true);

    const manifestPath = path.join(tmp, "latest.json");
    const envelope = emitSignedLatestManifest({
      dir: artifactDir,
      outPath: manifestPath,
      rawPrivateKey: privPem,
      version: "1.0.0",
      manifestSeq: 1,
    });
    expect(envelope.publicKeyBase64).toBe(rawPub32);

    const verifierPath = path.join(REPO_ROOT, "packaging/tauri/scripts/verify-desktop-bundle.mjs");
    const okRun = spawnSync(
      "node",
      [verifierPath, "--verify-signed", manifestPath, "--pubkey", rawPub32, "--root", artifactDir],
      { encoding: "utf8" },
    );
    expect(okRun.status).toBe(0);

    // Tamper 1 byte in artifact and confirm verify-desktop-bundle.mjs fails closed
    fs.writeFileSync(path.join(artifactDir, "cowok-design-v1.0.0-aarch64-apple-darwin"), "binary-bytez");
    const tamperRun = spawnSync(
      "node",
      [verifierPath, "--verify-signed", manifestPath, "--pubkey", rawPub32, "--root", artifactDir],
      { encoding: "utf8" },
    );
    expect(tamperRun.status).not.toBe(0);
  });
});
