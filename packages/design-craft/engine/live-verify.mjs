import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {
  assertNoShellInjection,
  assertSafePath,
  PathJailError,
  readJailedFile,
  writeJailedFile,
} from "./path-jail.mjs";

export const PROHIBITED_PORTS = Object.freeze([
  3689, 5000, 6333, 6334, 6379, 6380, 6381, 6382, 6383, 6390, 7000, 11434, 54321, 54322, 54323, 54324,
]);
const PROHIBITED_PORT_SET = new Set(PROHIBITED_PORTS);

export const HARNESS_VERIFY_PRECEDENCE = Object.freeze([
  "Native Browser",
  "chrome-devtools-mcp",
  "CLI fallback",
]);

export const MEDIA_KINDS = Object.freeze([
  "photorealistic-human",
  "product-studio",
  "optical-layers",
  "abstract-shader",
  "ui-mockup",
]);

export const MEDIA_PROVENANCES = Object.freeze([
  "user-supplied",
  "ai-generated",
  "procedural-code",
  "shader-realtime",
]);

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".txt": "text/plain; charset=utf-8",
  ".webm": "video/webm",
};

const TEXT_SCAN_EXTENSIONS = new Set([".html", ".htm", ".js", ".mjs", ".ts", ".tsx", ".jsx", ".glsl", ".frag", ".vert"]);
const SEVERITY_RANK = { critical: 0, high: 1, medium: 2, low: 3 };

function resolveRootedDir(dirInput, ctx = {}) {
  const rawDir = typeof dirInput === "string" && dirInput.trim() ? dirInput.trim() : ".";
  if (ctx.rootDir) {
    const absRoot = path.resolve(ctx.rootDir);
    if (rawDir === "." || path.resolve(absRoot, rawDir) === absRoot) {
      return fs.realpathSync(absRoot);
    }
    const rel = path.isAbsolute(rawDir)
      ? path.relative(absRoot, path.resolve(rawDir)).split(path.sep).join("/")
      : rawDir;
    return assertSafePath(ctx.rootDir, rel);
  }
  assertNoShellInjection(rawDir, "dir");
  const abs = path.resolve(rawDir);
  const stat = fs.lstatSync(abs);
  if (stat.isSymbolicLink()) {
    throw new PathJailError("SYMLINK_BLOCKED", `Symlink directory rejected: '${rawDir}'`);
  }
  if (!stat.isDirectory()) {
    throw new PathJailError("NOT_A_DIRECTORY", `Expected directory at '${rawDir}'`);
  }
  return fs.realpathSync(abs);
}

function collectScannableFiles(dirPath, limit = 64) {
  const results = [];
  const walk = (absDir, relDir) => {
    if (results.length >= limit) return;
    let entries = [];
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return;
    }
    for (const entry of entries) {
      if (results.length >= limit) break;
      if (entry.name === ".git" || entry.name === "node_modules" || entry.isSymbolicLink()) continue;
      const nextAbs = path.join(absDir, entry.name);
      const nextRel = relDir ? path.posix.join(relDir, entry.name) : entry.name;
      if (entry.isDirectory()) {
        walk(nextAbs, nextRel);
      } else if (entry.isFile()) {
        results.push({ rel: nextRel, abs: nextAbs });
      }
    }
  };
  walk(dirPath, "");
  return results;
}

function scanTextSignals(text, signalsSet) {
  if (!text) return;
  if (/getContext\s*\(\s*["']webgl2?["']/i.test(text) || /\bWebGL2?RenderingContext\b/.test(text)) {
    signalsSet.add("webgl-context");
  }
  if (/\bTHREE\./.test(text) || /\bimport\s+(?:\*\s+as\s+)?THREE\b/.test(text) || /\bfrom\s+["']three(?:\/[^"']*)?["']/.test(text)) {
    signalsSet.add("three-namespace");
  }
  if (/["']@react-three\/(?:fiber|drei)["']/.test(text)) {
    signalsSet.add("react-three-fiber");
  }
  if (/\bgl_FragColor\b|\bgl_Position\b/.test(text)) {
    signalsSet.add("glsl-shader");
  }
  if (/<script\b[^>]*type\s*=\s*["']module["']/i.test(text)) {
    signalsSet.add("es-module-script");
  }
  if (/\.(?:glb|gltf|wasm)(?:["'\s?#)]|$)/i.test(text)) {
    signalsSet.add("3d-or-wasm-asset");
  }
  if (/\.(?:glb|gltf)(?:["'\s?#)]|$)/i.test(text)) {
    signalsSet.add("3d-model-asset");
  }
  if (/\bfetch\s*\(\s*["']\.\.?\//i.test(text)) {
    signalsSet.add("local-relative-fetch");
  }
}

export function detect3dAndRuntime(input = {}, ctx = {}) {
  const signalsSet = new Set();

  if (typeof input.html === "string") {
    scanTextSignals(input.html, signalsSet);
  }
  if (typeof input.code === "string") {
    scanTextSignals(input.code, signalsSet);
  }
  if (typeof input.filePath === "string" && input.filePath.trim()) {
    const root = ctx.rootDir ?? process.cwd();
    const content = readJailedFile(root, input.filePath.trim());
    scanTextSignals(content, signalsSet);
    scanTextSignals(input.filePath, signalsSet);
  }
  if (Array.isArray(input.files)) {
    for (const fileRef of input.files) {
      const f = String(fileRef ?? "").trim();
      if (!f) continue;
      if (/\.(?:glb|gltf)$/i.test(f)) {
        signalsSet.add("3d-model-asset");
        signalsSet.add("3d-or-wasm-asset");
      } else if (/\.wasm$/i.test(f)) {
        signalsSet.add("3d-or-wasm-asset");
      }
      if (ctx.rootDir && TEXT_SCAN_EXTENSIONS.has(path.extname(f).toLowerCase())) {
        try {
          const content = readJailedFile(ctx.rootDir, f);
          scanTextSignals(content, signalsSet);
        } catch (err) {
          if (err instanceof PathJailError) throw err;
        }
      }
    }
  }
  if (typeof input.dir === "string" && input.dir.trim()) {
    const safeDir = resolveRootedDir(input.dir, ctx);
    for (const item of collectScannableFiles(safeDir)) {
      const ext = path.extname(item.rel).toLowerCase();
      if (ext === ".glb" || ext === ".gltf") {
        signalsSet.add("3d-model-asset");
        signalsSet.add("3d-or-wasm-asset");
      } else if (ext === ".wasm") {
        signalsSet.add("3d-or-wasm-asset");
      } else if (TEXT_SCAN_EXTENSIONS.has(ext)) {
        const text = fs.readFileSync(item.abs, "utf8");
        scanTextSignals(text, signalsSet);
      }
    }
  }

  const signals = Array.from(signalsSet).sort();
  const has3dFx =
    signalsSet.has("webgl-context") ||
    signalsSet.has("three-namespace") ||
    signalsSet.has("react-three-fiber") ||
    signalsSet.has("glsl-shader") ||
    signalsSet.has("3d-model-asset");
  const requiresLocalHttp =
    signalsSet.has("es-module-script") ||
    signalsSet.has("3d-or-wasm-asset") ||
    signalsSet.has("3d-model-asset") ||
    signalsSet.has("local-relative-fetch");

  let modeHint = "inline-2d";
  if (requiresLocalHttp) {
    modeHint = "3d-http-preview";
  } else if (has3dFx) {
    modeHint = "webgl-inline";
  }

  return {
    ok: true,
    tool: "de-detect-3d",
    has3dFx,
    requiresLocalHttp,
    signals,
    modeHint,
    verifyPrecedence: [...HARNESS_VERIFY_PRECEDENCE],
  };
}

function assertAllowedLoopbackPort(port) {
  if (port === undefined || port === null || port === 0 || port === "0") {
    return 0;
  }
  const num = Number(port);
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    throw new PathJailError("INVALID_PORT", `Invalid TCP port '${String(port)}'`);
  }
  if (PROHIBITED_PORT_SET.has(num)) {
    throw new PathJailError(
      "PROHIBITED_PORT",
      `Port ${num} is strictly prohibited by infrastructure port isolation policy`
    );
  }
  return num;
}

function listenOnSafePort(server, requestedPort) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.removeListener("listening", onListening);
      reject(err);
    };
    const onListening = () => {
      server.removeListener("error", onError);
      const addr = server.address();
      const assigned = typeof addr === "object" && addr ? addr.port : requestedPort;
      resolve(assigned);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(requestedPort, "127.0.0.1");
  });
}

export async function servePreview(options = {}, ctx = {}) {
  const requestedPort = assertAllowedLoopbackPort(options.port ?? 0);
  const ttlMs = Number.isFinite(Number(options.ttlMs))
    ? Math.max(250, Math.min(3_600_000, Math.trunc(Number(options.ttlMs))))
    : 1_800_000;
  const resolvedDir = resolveRootedDir(options.dir ?? ".", ctx);

  const createConfiguredServer = () =>
    http.createServer((req, res) => {
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Method Not Allowed");
        return;
      }
      const rawUrl = req.url ?? "/";
      const pathname = rawUrl.split("?")[0].split("#")[0];
      let decodedPath;
      try {
        decodedPath = decodeURIComponent(pathname);
      } catch {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Bad Request");
        return;
      }
      let rel = decodedPath.replace(/^\/+/, "");
      if (!rel || rel.endsWith("/")) {
        rel = `${rel}index.html`;
      }
      let safeFile;
      try {
        safeFile = assertSafePath(resolvedDir, rel);
        let stat = fs.lstatSync(safeFile);
        if (stat.isDirectory()) {
          safeFile = assertSafePath(resolvedDir, `${rel.replace(/\/+$/, "")}/index.html`);
          stat = fs.lstatSync(safeFile);
        }
        if (stat.isSymbolicLink() || !stat.isFile()) {
          res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Forbidden");
          return;
        }
      } catch (err) {
        if (err && err.code === "ENOENT") {
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Not Found");
          return;
        }
        const status = err instanceof PathJailError ? 403 : 500;
        res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(status === 403 ? "Forbidden" : "Internal Server Error");
        return;
      }

      const ext = path.extname(safeFile).toLowerCase();
      const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
      const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
      try {
        const fd = fs.openSync(safeFile, flags);
        try {
          const buf = fs.readFileSync(fd);
          res.writeHead(200, {
            "Content-Type": contentType,
            "Content-Length": String(buf.length),
            "Cache-Control": "no-store",
          });
          if (req.method === "HEAD") {
            res.end();
          } else {
            res.end(buf);
          }
        } finally {
          fs.closeSync(fd);
        }
      } catch {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Read Error");
      }
    });

  let server = null;
  let assignedPort = 0;
  const maxAttempts = requestedPort === 0 ? 12 : 1;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    server = createConfiguredServer();
    assignedPort = await listenOnSafePort(server, requestedPort);
    if (!PROHIBITED_PORT_SET.has(assignedPort)) {
      break;
    }
    await new Promise((resolve) => server.close(resolve));
    server = null;
  }
  if (!server || PROHIBITED_PORT_SET.has(assignedPort)) {
    throw new PathJailError("PROHIBITED_PORT", "Unable to bind a non-prohibited loopback port");
  }

  let closed = false;
  const close = () =>
    new Promise((resolve) => {
      if (closed) {
        resolve();
        return;
      }
      closed = true;
      clearTimeout(ttlTimer);
      server.close(() => resolve());
    });

  const ttlTimer = setTimeout(() => {
    void close();
  }, ttlMs);
  if (typeof ttlTimer.unref === "function") {
    ttlTimer.unref();
  }

  return {
    ok: true,
    tool: "de-serve-preview",
    host: "127.0.0.1",
    port: assignedPort,
    url: `http://127.0.0.1:${assignedPort}/`,
    dir: resolvedDir,
    ttlMs,
    verifyPrecedence: [...HARNESS_VERIFY_PRECEDENCE],
    prohibitedPortsSkipped: [...PROHIBITED_PORTS],
    close,
  };
}

export function deServePreviewDescriptor(args = {}, ctx = {}) {
  const requestedPort = assertAllowedLoopbackPort(args.port ?? 0);
  const ttlMs = Number.isFinite(Number(args.ttlMs))
    ? Math.max(250, Math.min(3_600_000, Math.trunc(Number(args.ttlMs))))
    : 1_800_000;
  const resolvedDir = resolveRootedDir(args.dir ?? ".", ctx);
  const runtimeInfo = detect3dAndRuntime({ dir: resolvedDir }, {});
  return {
    ok: true,
    tool: "de-serve-preview",
    mode: "loopback-http-plan",
    host: "127.0.0.1",
    requestedPort,
    dir: resolvedDir,
    ttlMs,
    cliCommand: `npx design-craft serve-preview --dir "${args.dir ?? "."}"${requestedPort > 0 ? ` --port ${requestedPort}` : ""}`,
    verifyPrecedence: [...HARNESS_VERIFY_PRECEDENCE],
    prohibitedPortsBlocked: [...PROHIBITED_PORTS],
    detection: runtimeInfo,
  };
}

function normalizeFocalAnchor(raw) {
  if (!raw || typeof raw !== "object") {
    return { x: 0.5, y: 0.5, radius: 0.25 };
  }
  const xRaw = Number(raw.x);
  const yRaw = Number(raw.y);
  const x = Number.isFinite(xRaw) ? Math.min(1, Math.max(0, xRaw)) : 0.5;
  const y = Number.isFinite(yRaw) ? Math.min(1, Math.max(0, yRaw)) : 0.5;
  const radiusRaw = Number(raw.radius ?? raw.r);
  const radius = Number.isFinite(radiusRaw) ? Math.min(1, Math.max(0.05, radiusRaw)) : 0.25;
  return { x, y, radius };
}

function assertSafeManifestAssetPath(assetPath, ctx = {}) {
  assertNoShellInjection(assetPath, "assetPath");
  const trimmed = String(assetPath).trim();
  if (!trimmed) {
    throw new PathJailError("INVALID_PARAMS", "assetPath must not be empty");
  }
  if (trimmed.startsWith("//") || trimmed.includes("\\")) {
    throw new PathJailError("BACKSLASH_BLOCKED", `Backslash or UNC path rejected in '${assetPath}'`);
  }
  if (/^[A-Za-z]:/.test(trimmed)) {
    throw new PathJailError("DRIVE_PATH_BLOCKED", `Drive-letter path rejected in '${assetPath}'`);
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    throw new PathJailError("URL_SCHEME_BLOCKED", `URL scheme rejected in '${assetPath}'`);
  }
  if (trimmed.startsWith("/")) {
    throw new PathJailError("ABSOLUTE_ESCAPE", `Leading '/' rejected in '${assetPath}'`);
  }
  const lower = trimmed.toLowerCase();
  if (trimmed.split("/").includes("..") || lower.includes("..") || lower.includes("%2e%2e")) {
    throw new PathJailError("TRAVERSAL_BLOCKED", `Path traversal '..' rejected in '${assetPath}'`);
  }
  if (ctx.rootDir && fs.existsSync(ctx.rootDir)) {
    assertSafePath(ctx.rootDir, trimmed);
  }
}

export function prepMediaManifest(opts = {}, ctx = {}) {
  const project = assertNoShellInjection(String(opts.project ?? opts.projectName ?? "untitled-project").trim() || "untitled-project", "project");
  const rawSlots = Array.isArray(opts.slots) ? opts.slots : [];
  if (rawSlots.length === 0) {
    throw new PathJailError("INVALID_PARAMS", "prep-media requires non-empty slots[] array");
  }

  const normalizedSlots = [];
  const violations = [];
  const warnings = [];

  for (let i = 0; i < rawSlots.length; i += 1) {
    const slot = rawSlots[i] ?? {};
    const slotId = assertNoShellInjection(String(slot.slotId ?? `slot-${i + 1}`).trim(), "slotId");
    const kind = String(slot.kind ?? "").trim();
    const provenance = String(slot.provenance ?? "").trim();

    if (!MEDIA_KINDS.includes(kind)) {
      throw new PathJailError("INVALID_MEDIA_KIND", `Slot '${slotId}' has unsupported kind '${kind}'. Allowed: ${MEDIA_KINDS.join(", ")}`);
    }
    if (!MEDIA_PROVENANCES.includes(provenance)) {
      throw new PathJailError(
        "INVALID_MEDIA_PROVENANCE",
        `Slot '${slotId}' has unsupported provenance '${provenance}'. Allowed: ${MEDIA_PROVENANCES.join(", ")}`
      );
    }

    const assetPath = String(slot.assetPath ?? "").trim();
    if (!assetPath) {
      throw new PathJailError("INVALID_PARAMS", `Slot '${slotId}' requires a non-empty assetPath`);
    }
    assertSafeManifestAssetPath(assetPath, ctx);

    if ((provenance === "procedural-code" || provenance === "shader-realtime") && kind === "photorealistic-human") {
      violations.push({
        ruleId: "PHOTOREALISM_BOUNDARY_VIOLATION",
        severity: "error",
        slotId,
        kind,
        provenance,
        message: `Slot '${slotId}' cannot use '${provenance}' for '${kind}'; prompt user for 'user-supplied' or 'ai-generated' portrait asset.`,
      });
    } else if (provenance === "procedural-code" && kind === "product-studio" && !slot.userConfirmed) {
      warnings.push({
        ruleId: "PHOTOREALISM_ADVISORY",
        severity: "warning",
        slotId,
        kind,
        provenance,
        message: `Slot '${slotId}' uses procedural-code for '${kind}'; verify geometric/optical intent or switch to user-supplied / ai-generated.`,
      });
    }

    normalizedSlots.push({
      slotId,
      kind,
      provenance,
      assetPath,
      width: Number.isFinite(Number(slot.width)) && Number(slot.width) > 0 ? Math.trunc(Number(slot.width)) : 1200,
      height: Number.isFinite(Number(slot.height)) && Number(slot.height) > 0 ? Math.trunc(Number(slot.height)) : 800,
      format: String(slot.format ?? (path.extname(assetPath).replace(/^\./, "") || "webp")).toLowerCase(),
      focalAnchor: normalizeFocalAnchor(slot.focalAnchor),
      ...(typeof slot.prepMode === "string" && slot.prepMode.trim() ? { prepMode: slot.prepMode.trim().toLowerCase() } : {}),
      ...(typeof slot.producerKind === "string" && slot.producerKind.trim() ? { producerKind: slot.producerKind.trim() } : {}),
      ...(typeof slot.outputSha256 === "string" && slot.outputSha256.trim() ? { outputSha256: slot.outputSha256.trim() } : {}),
    });
  }

  const rel = String(opts.outputPath ?? ".cowok-design/media-manifest.json").trim();
  let mergedSlots = normalizedSlots;
  if (ctx.rootDir && fs.existsSync(ctx.rootDir)) {
    const existingAbs = assertSafePath(ctx.rootDir, rel);
    if (fs.existsSync(existingAbs)) {
      const existingRaw = readJailedFile(ctx.rootDir, rel);
      const parsed = JSON.parse(existingRaw);
      if (parsed && Array.isArray(parsed.slots)) {
        const byId = new Map(parsed.slots.filter((s) => s && typeof s.slotId === "string").map((s) => [s.slotId, s]));
        for (const nextSlot of normalizedSlots) {
          byId.set(nextSlot.slotId, nextSlot);
        }
        mergedSlots = Array.from(byId.values());
      }
    }
  }

  const manifest = {
    schemaVersion: "1.0",
    project,
    generatedAt: new Date().toISOString(),
    slots: mergedSlots,
  };

  if (violations.length > 0) {
    return {
      ok: false,
      tool: "de-prep-media",
      errorCode: "PHOTOREALISM_BOUNDARY_VIOLATION",
      message: violations.map((v) => v.message).join("; "),
      violations,
      warnings,
      manifest,
    };
  }

  let outputPath = null;
  if (opts.writeFile !== false && ctx.rootDir && fs.existsSync(ctx.rootDir)) {
    writeJailedFile(ctx.rootDir, rel, JSON.stringify(manifest, null, 2) + "\n");
    outputPath = rel;
  }

  return {
    ok: true,
    tool: "de-prep-media",
    slotCount: mergedSlots.length,
    outputPath,
    warnings,
    manifest,
  };
}

function resolveLoopStorage(opts = {}, ctx = {}) {
  const hasRoot = typeof ctx.rootDir === "string" && ctx.rootDir.trim().length > 0;
  if (hasRoot) {
    const absRoot = path.resolve(ctx.rootDir.trim());
    fs.mkdirSync(absRoot, { recursive: true });
    const rawLoop = typeof opts.loopDir === "string" ? opts.loopDir.trim() : "";
    let relPrefix = ".cowok-design/design-loop";
    if (rawLoop) {
      if (path.isAbsolute(rawLoop)) {
        const resolvedLoop = path.resolve(rawLoop);
        const rel = path.relative(absRoot, resolvedLoop);
        if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
          throw new PathJailError("PATH_OUTSIDE_ROOT", `loopDir '${rawLoop}' escapes ctx.rootDir`);
        }
        relPrefix = rel.replace(/\/+$/, "");
      } else {
        relPrefix = rawLoop.replace(/\/+$/, "");
      }
    }
    assertSafePath(absRoot, `${relPrefix}/LOOP_STATE.json`);
    return { jailRoot: absRoot, prefix: relPrefix || "." };
  }
  if (typeof opts.loopDir === "string" && opts.loopDir.trim()) {
    const rawLoop = opts.loopDir.trim();
    if (path.isAbsolute(rawLoop)) {
      throw new PathJailError("ROOT_REQUIRED", "Absolute loopDir requires explicit ctx.rootDir containment");
    }
    const cwdRoot = path.resolve(process.cwd());
    const relPrefix = rawLoop.replace(/\/+$/, "");
    assertSafePath(cwdRoot, `${relPrefix}/LOOP_STATE.json`);
    return { jailRoot: cwdRoot, prefix: relPrefix || "." };
  }
  return null;
}

function loopFileRel(prefix, fileName) {
  return prefix === "." ? fileName : `${prefix}/${fileName}`;
}

export function initDesignLoop(opts = {}, ctx = {}) {
  const projectName = assertNoShellInjection(String(opts.projectName ?? "design-project").trim() || "design-project", "projectName");
  const rawMax = Number(opts.maxIterations ?? 3);
  const maxIterations = Number.isFinite(rawMax) ? Math.max(1, Math.min(3, Math.trunc(rawMax))) : 3;
  const builderAgent = String(opts.builderAgent ?? "ui-crafter").trim();
  const criticAgent = String(opts.criticAgent ?? "design-auditor").trim();
  if (builderAgent === criticAgent) {
    return {
      ok: false,
      tool: "de-design-loop",
      errorCode: "BUILDER_CRITIC_COLLISION",
      message: "Bounded design loop requires builderAgent !== criticAgent",
    };
  }

  const requiredVisualStates = Array.isArray(opts.requiredVisualStates)
    ? Array.from(new Set(opts.requiredVisualStates.map((s) => String(s ?? "").trim()).filter(Boolean)))
    : [];

  const qualityBar = {
    schemaVersion: "1.0",
    projectName,
    requiredVisualStates,
    thresholds: {
      openCriticalMax: 0,
      openHighMax: 0,
      minScore: Number.isFinite(Number(opts.minScore)) ? Number(opts.minScore) : 8.5,
      shannonEntropyMin: 2.5,
      overflowPxMax: 0,
    },
    criteria: Array.isArray(opts.criteria) && opts.criteria.length > 0
      ? opts.criteria
      : [
          "Zero critical/high layout, contrast, or interactive control defects",
          "Live frame Shannon entropy >= 2.5 and horizontal overflow === 0",
          "Builder != Critic separation verified across every iteration",
        ],
  };

  const issues = {
    schemaVersion: "1.0",
    items: [],
  };

  const loopState = {
    schemaVersion: "1.0",
    runId: String(opts.runId ?? crypto.randomUUID()),
    projectName,
    maxIterations,
    currentIteration: 0,
    status: "INIT",
    builderAgent,
    criticAgent,
    visualStatesReviewed: [],
    history: [],
  };

  const storage = resolveLoopStorage(opts, ctx);
  const writtenPaths = [];
  if (opts.writeFiles !== false && storage) {
    const files = [
      { rel: loopFileRel(storage.prefix, "QUALITY_BAR.json"), data: qualityBar },
      { rel: loopFileRel(storage.prefix, "ISSUES.json"), data: issues },
      { rel: loopFileRel(storage.prefix, "LOOP_STATE.json"), data: loopState },
    ];
    for (const f of files) {
      writeJailedFile(storage.jailRoot, f.rel, JSON.stringify(f.data, null, 2) + "\n");
      writtenPaths.push(f.rel);
    }
  }

  return {
    ok: true,
    tool: "de-design-loop",
    action: "init",
    decision: "INIT",
    qualityBar,
    issues,
    loopState,
    writtenPaths,
  };
}

function prioritizeIssues(items) {
  return [...items].sort((a, b) => {
    const ra = SEVERITY_RANK[a.severity] ?? 9;
    const rb = SEVERITY_RANK[b.severity] ?? 9;
    if (ra !== rb) return ra - rb;
    return String(a.id).localeCompare(String(b.id));
  });
}

export function recordDesignLoopIteration(opts = {}, ctx = {}) {
  const storage = resolveLoopStorage(opts, ctx);
  let qualityBar = opts.qualityBar ?? null;
  let existingIssues = opts.existingIssues ?? null;
  let loopState = opts.loopState ?? null;

  if (storage) {
    try {
      qualityBar = qualityBar ?? JSON.parse(readJailedFile(storage.jailRoot, loopFileRel(storage.prefix, "QUALITY_BAR.json")));
      existingIssues = existingIssues ?? JSON.parse(readJailedFile(storage.jailRoot, loopFileRel(storage.prefix, "ISSUES.json")));
      loopState = loopState ?? JSON.parse(readJailedFile(storage.jailRoot, loopFileRel(storage.prefix, "LOOP_STATE.json")));
    } catch (err) {
      if (err instanceof PathJailError) throw err;
      if (err && err.code !== "ENOENT") throw err;
    }
  }

  if (!loopState || !qualityBar || !existingIssues) {
    const initialized = initDesignLoop(opts, ctx);
    if (!initialized.ok) return initialized;
    qualityBar = qualityBar ?? initialized.qualityBar;
    existingIssues = existingIssues ?? initialized.issues;
    loopState = loopState ?? initialized.loopState;
  }

  const builderAgent = String(opts.builderAgent ?? loopState.builderAgent ?? "ui-crafter").trim();
  const criticAgent = String(opts.criticAgent ?? loopState.criticAgent ?? "design-auditor").trim();
  if (builderAgent === criticAgent) {
    return {
      ok: false,
      tool: "de-design-loop",
      errorCode: "BUILDER_CRITIC_COLLISION",
      message: "Bounded design loop requires builderAgent !== criticAgent",
    };
  }

  if (loopState.status === "ACCEPTED") {
    const requiredStates = Array.isArray(qualityBar.requiredVisualStates)
      ? qualityBar.requiredVisualStates
      : [];
    const reviewedSet = new Set(Array.isArray(loopState.visualStatesReviewed) ? loopState.visualStatesReviewed : []);
    return {
      ok: true,
      tool: "de-design-loop",
      action: "record",
      decision: "ACCEPT",
      regressionDetected: false,
      missingVisualStates: requiredStates.filter((s) => !reviewedSet.has(s)),
      qualityBar,
      issues: existingIssues,
      loopState,
      topImpactIssues: prioritizeIssues((existingIssues.items ?? []).filter((i) => i.status !== "fixed")),
      writtenPaths: [],
    };
  }

  if (loopState.currentIteration >= loopState.maxIterations) {
    loopState.status = "HALTED_MAX_ITERATIONS";
    const requiredStates = Array.isArray(qualityBar.requiredVisualStates)
      ? qualityBar.requiredVisualStates
      : [];
    const reviewedSet = new Set(Array.isArray(loopState.visualStatesReviewed) ? loopState.visualStatesReviewed : []);
    const writtenPaths = [];
    if (opts.writeFiles !== false && storage) {
      writeJailedFile(storage.jailRoot, loopFileRel(storage.prefix, "LOOP_STATE.json"), JSON.stringify(loopState, null, 2) + "\n");
      writtenPaths.push(loopFileRel(storage.prefix, "LOOP_STATE.json"));
    }
    return {
      ok: true,
      tool: "de-design-loop",
      action: "record",
      decision: "HALT_MAX_ITERATIONS",
      regressionDetected: false,
      missingVisualStates: requiredStates.filter((s) => !reviewedSet.has(s)),
      qualityBar,
      issues: existingIssues,
      loopState,
      topImpactIssues: prioritizeIssues((existingIssues.items ?? []).filter((i) => i.status !== "fixed")),
      writtenPaths,
    };
  }

  const nextIteration = loopState.currentIteration + 1;
  const incomingRaw = Array.isArray(opts.issues) ? opts.issues : [];
  const incomingNormalized = incomingRaw.map((item, idx) => ({
    id: String(item.id ?? `issue-${nextIteration}-${idx + 1}`),
    iteration: Number(item.iteration ?? nextIteration),
    severity: ["critical", "high", "medium", "low"].includes(item.severity) ? item.severity : "medium",
    category: String(item.category ?? "visual"),
    surface: String(item.surface ?? "website"),
    target: String(item.target ?? "body"),
    symptom: String(item.symptom ?? "Unspecified visual issue"),
    evidence: String(item.evidence ?? ""),
    status: ["open", "fixed", "regressed"].includes(item.status) ? item.status : "open",
  }));

  const mergedById = new Map((existingIssues.items ?? []).map((item) => [item.id, item]));
  for (const item of incomingNormalized) {
    const prev = mergedById.get(item.id);
    if (prev && prev.status === "fixed" && item.status === "open") {
      item.status = "regressed";
    }
    mergedById.set(item.id, item);
  }
  const allItems = Array.from(mergedById.values());
  const openItems = allItems.filter((i) => i.status === "open" || i.status === "regressed");
  const openCritical = openItems.filter((i) => i.severity === "critical").length;
  const openHigh = openItems.filter((i) => i.severity === "high").length;
  const hasRegressedItem = incomingNormalized.some((i) => i.status === "regressed") || openItems.some((i) => i.status === "regressed");

  const metrics = opts.metrics && typeof opts.metrics === "object" ? opts.metrics : {};
  const prevHistory = Array.isArray(loopState.history) && loopState.history.length > 0
    ? loopState.history[loopState.history.length - 1]
    : null;

  const scoreVal = metrics.score;
  const scoreDropped =
    prevHistory &&
    typeof prevHistory.metrics?.score === "number" &&
    Number.isFinite(prevHistory.metrics.score) &&
    typeof scoreVal === "number" &&
    Number.isFinite(scoreVal) &&
    scoreVal < prevHistory.metrics.score - 0.25;
  const criticalIncreased = prevHistory && openCritical > prevHistory.openCritical;
  const regressionDetected = Boolean(hasRegressedItem || criticalIncreased || scoreDropped);

  const minScore = Number(qualityBar.thresholds?.minScore ?? 8.5);
  const meetsScore =
    typeof scoreVal === "number" && Number.isFinite(scoreVal) && scoreVal >= minScore;

  const incomingVisualStates = Array.isArray(opts.visualStatesReviewed)
    ? opts.visualStatesReviewed.map((s) => String(s ?? "").trim()).filter(Boolean)
    : [];
  const reviewedSet = new Set([
    ...(Array.isArray(loopState.visualStatesReviewed) ? loopState.visualStatesReviewed : []),
    ...incomingVisualStates,
  ]);
  const visualStatesReviewed = Array.from(reviewedSet);
  const requiredVisualStates = Array.isArray(qualityBar.requiredVisualStates)
    ? qualityBar.requiredVisualStates
    : [];
  const missingVisualStates = requiredVisualStates.filter((s) => !reviewedSet.has(s));
  const artDirectionCritique =
    typeof opts.artDirectionCritique === "string" && opts.artDirectionCritique.trim()
      ? opts.artDirectionCritique.trim()
      : null;

  let decision = "ITERATE";
  let nextStatus = "ITERATING";
  if (regressionDetected) {
    decision = "REGRESSION_DETECTED";
    nextStatus = nextIteration >= loopState.maxIterations ? "HALTED_MAX_ITERATIONS" : "ITERATING";
  } else if (
    openCritical <= Number(qualityBar.thresholds?.openCriticalMax ?? 0) &&
    openHigh <= Number(qualityBar.thresholds?.openHighMax ?? 0) &&
    meetsScore &&
    missingVisualStates.length === 0
  ) {
    decision = "ACCEPT";
    nextStatus = "ACCEPTED";
  } else if (nextIteration >= loopState.maxIterations) {
    decision = "HALT_MAX_ITERATIONS";
    nextStatus = "HALTED_MAX_ITERATIONS";
  }

  loopState.currentIteration = nextIteration;
  loopState.status = nextStatus;
  loopState.builderAgent = builderAgent;
  loopState.criticAgent = criticAgent;
  loopState.visualStatesReviewed = visualStatesReviewed;
  loopState.history.push({
    iteration: nextIteration,
    openCritical,
    openHigh,
    metrics,
    visualStatesReviewed,
    missingVisualStates,
    ...(artDirectionCritique ? { artDirectionCritique } : {}),
    outcome: decision,
  });

  const updatedIssues = { schemaVersion: "1.0", items: allItems };
  const topImpactIssues = prioritizeIssues(openItems);

  const writtenPaths = [];
  if (opts.writeFiles !== false && storage) {
    writeJailedFile(storage.jailRoot, loopFileRel(storage.prefix, "ISSUES.json"), JSON.stringify(updatedIssues, null, 2) + "\n");
    writeJailedFile(storage.jailRoot, loopFileRel(storage.prefix, "LOOP_STATE.json"), JSON.stringify(loopState, null, 2) + "\n");
    writtenPaths.push(loopFileRel(storage.prefix, "ISSUES.json"), loopFileRel(storage.prefix, "LOOP_STATE.json"));
  }

  return {
    ok: true,
    tool: "de-design-loop",
    action: "record",
    decision,
    regressionDetected,
    missingVisualStates,
    qualityBar,
    issues: updatedIssues,
    loopState,
    topImpactIssues,
    writtenPaths,
  };
}

export function deDesignLoop(args = {}, ctx = {}) {
  const hasRecordFields =
    Array.isArray(args.issues) ||
    Boolean(args.metrics) ||
    Array.isArray(args.visualStatesReviewed) ||
    (typeof args.artDirectionCritique === "string" && args.artDirectionCritique.trim().length > 0);
  const action = String(args.action ?? (hasRecordFields ? "record" : "init")).trim().toLowerCase();
  if (action === "init") {
    return initDesignLoop(args, ctx);
  }
  if (action === "record") {
    return recordDesignLoopIteration(args, ctx);
  }
  if (action === "status") {
    const storage = resolveLoopStorage(args, ctx);
    if (!storage) {
      throw new PathJailError("ROOT_REQUIRED", "design-loop status requires ctx.rootDir or loopDir");
    }
    const qualityBar = JSON.parse(readJailedFile(storage.jailRoot, loopFileRel(storage.prefix, "QUALITY_BAR.json")));
    const issues = JSON.parse(readJailedFile(storage.jailRoot, loopFileRel(storage.prefix, "ISSUES.json")));
    const loopState = JSON.parse(readJailedFile(storage.jailRoot, loopFileRel(storage.prefix, "LOOP_STATE.json")));
    return {
      ok: true,
      tool: "de-design-loop",
      action: "status",
      decision: loopState.status,
      missingVisualStates: (qualityBar.requiredVisualStates ?? []).filter(
        (s) => !(loopState.visualStatesReviewed ?? []).includes(s)
      ),
      qualityBar,
      issues,
      loopState,
      topImpactIssues: prioritizeIssues((issues.items ?? []).filter((i) => i.status !== "fixed")),
    };
  }
  throw new PathJailError("INVALID_PARAMS", `Unsupported design-loop action '${action}'. Allowed: init, record, status`);
}
