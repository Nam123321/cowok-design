#!/usr/bin/env node
// @story 15.2
// @implements AC-02
// Visual & bounding-box delta check comparing Chromium 1440x900 baseline against Figma export.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i += 1) {
    const key = argv[i];
    if (key.startsWith("--")) {
      const name = key.slice(2);
      const val = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true";
      args[name] = val;
    }
  }
  return args;
}

export function compareByteBuffers(bufA, bufB) {
  const len = Math.max(bufA.length, bufB.length);
  if (len === 0) return { byteDeltaRatio: 0, differingBytes: 0, totalBytes: 0 };
  const minLen = Math.min(bufA.length, bufB.length);
  let diff = Math.abs(bufA.length - bufB.length);
  for (let i = 0; i < minLen; i += 1) {
    if (bufA[i] !== bufB[i]) diff += 1;
  }
  return {
    byteDeltaRatio: Number((diff / len).toFixed(6)),
    differingBytes: diff,
    totalBytes: len,
  };
}

export function compareSceneBoundingBoxes(refNodes = [], figmaNodes = [], tolerancePx = 2.0) {
  const byId = new Map();
  const flatten = (nodes, out) => {
    for (const n of nodes) {
      if (n && n.id) out.set(n.id, n);
      if (Array.isArray(n?.children)) flatten(n.children, out);
    }
  };
  flatten(figmaNodes, byId);

  const refMap = new Map();
  flatten(refNodes, refMap);

  const mismatches = [];
  for (const [id, rNode] of refMap.entries()) {
    const fNode = byId.get(id);
    if (!fNode) {
      mismatches.push({ id, reason: "MISSING_IN_FIGMA" });
      continue;
    }
    const dx = Math.abs((rNode.x || 0) - (fNode.x || 0));
    const dy = Math.abs((rNode.y || 0) - (fNode.y || 0));
    const dw = Math.abs((rNode.width || 0) - (fNode.width || 0));
    const dh = Math.abs((rNode.height || 0) - (fNode.height || 0));
    if (dx > tolerancePx || dy > tolerancePx || dw > tolerancePx || dh > tolerancePx) {
      mismatches.push({ id, reason: "BBOX_DRIFT", dx, dy, dw, dh });
    }
  }
  return {
    checkedCount: refMap.size,
    mismatchCount: mismatches.length,
    mismatches,
  };
}

function resolveConfinedPath(rawPath, rootDir) {
  if (!rawPath || typeof rawPath !== "string" || rawPath.includes("\0")) {
    throw new Error(`Invalid CLI file path: ${String(rawPath)}`);
  }
  const realRoot = fs.realpathSync(path.resolve(rootDir));
  const candidate = path.resolve(realRoot, rawPath);
  const stat = fs.lstatSync(candidate);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`Refused symlink or non-regular file: ${rawPath}`);
  }
  const realTarget = fs.realpathSync(candidate);
  const rel = path.relative(realRoot, realTarget);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Path escapes allowed --root boundary: ${rawPath}`);
  }
  return realTarget;
}

const isCliEntry = (() => {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(process.argv[1]);
  } catch {
    return false;
  }
})();

if (isCliEntry) {
  const args = parseArgs(process.argv);
  const rootDir = args.root || process.cwd();
  const maxDelta = Number.parseFloat(args["max-delta"] ?? "0.05");
  const tolerancePx = Number.parseFloat(args["tolerance-px"] ?? "2.0");

  if (!args.ref || !args.figma) {
    console.error("Usage: figma-compare.mjs --ref <chromium.png> --figma <figma.png> [--root <dir>] [--scene <ref.cowok-figma.json>] [--figma-scene <figma.json>] [--max-delta 0.05]");
    process.exit(2);
  }

  const refPath = resolveConfinedPath(args.ref, rootDir);
  const figPath = resolveConfinedPath(args.figma, rootDir);
  const refBuf = fs.readFileSync(refPath);
  const figBuf = fs.readFileSync(figPath);
  const pixelReport = compareByteBuffers(refBuf, figBuf);

  let bboxReport = { checkedCount: 0, mismatchCount: 0, mismatches: [] };
  if (args.scene && args["figma-scene"]) {
    const scenePath = resolveConfinedPath(args.scene, rootDir);
    const figScenePath = resolveConfinedPath(args["figma-scene"], rootDir);
    const refScene = JSON.parse(fs.readFileSync(scenePath, "utf8"));
    const figScene = JSON.parse(fs.readFileSync(figScenePath, "utf8"));
    bboxReport = compareSceneBoundingBoxes(refScene.nodes, figScene.nodes, tolerancePx);
  }

  const passed = pixelReport.byteDeltaRatio <= maxDelta && bboxReport.mismatchCount === 0;
  const result = {
    passed,
    state: passed ? "verified-editable" : "preflight-failed",
    pixelReport,
    bboxReport,
  };
  console.log(JSON.stringify(result, null, 2));
  process.exit(passed ? 0 : 1);
}
