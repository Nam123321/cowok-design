#!/usr/bin/env node
/**
 * Isolated Plane 2 SuperAdmin Portal Trigger (`admin.cowok.design` / `/admin`)
 *
 * Launches an isolated `harness-daemon` built with `--features cloud-control-plane`
 * alongside a Vite frontend server with `VITE_ENABLE_CLOUD_ADMIN=true`.
 *
 * Public desktop/client builds remain completely stripped of Plane 2 SuperAdmin
 * (`VITE_ENABLE_CLOUD_ADMIN=false`, default Cargo features).
 */
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, "..");

export const DEFAULT_ADMIN_PORT = 4390;
export const DEFAULT_ADMIN_DAEMON_PORT = 4391;
export const DEFAULT_DEV_MFA_CODE = "314159";
export const DEFAULT_ADMIN_ALLOWLIST = "ops-admin@cowok.design=SUPER_ADMIN,admin@cowok.design=SUPER_ADMIN";

export const PROHIBITED_PORTS = new Set([
  3689, 5000, 6333, 6334, 6379, 6380, 6381, 6382, 6383, 7000, 11434, 54321, 54322, 54323, 54324,
]);

function parsePortValue(raw, label) {
  const trimmed = String(raw ?? "").trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid ${label}: "${trimmed}" (must be an integer TCP port 1024-65535)`);
  }
  const num = Number(trimmed);
  if (!Number.isInteger(num) || num < 1024 || num > 65535) {
    throw new Error(`Out-of-range ${label}: ${num} (must be between 1024 and 65535)`);
  }
  if (PROHIBITED_PORTS.has(num)) {
    throw new Error(`Prohibited ${label}: ${num} is reserved/blocked by workspace port policy`);
  }
  return num;
}

function readNextArg(argv, idx, flag) {
  const val = argv[idx + 1];
  if (!val || val.startsWith("--")) {
    throw new Error(`Missing value after ${flag}`);
  }
  return val;
}

function normalizeEmailAllowlist(extraEmail, envAllowlist) {
  const entries = [DEFAULT_ADMIN_ALLOWLIST];
  if (envAllowlist && envAllowlist.trim()) entries.push(envAllowlist.trim());
  if (extraEmail && extraEmail.trim()) {
    const cleanEmail = extraEmail.trim().toLowerCase();
    if (!cleanEmail.includes("@")) {
      throw new Error(`Invalid --email operator address: "${extraEmail}"`);
    }
    entries.push(`${cleanEmail}=SUPER_ADMIN`);
  }
  return entries.join(",");
}

export function resolveDefaultAdminWorkspace(env = process.env) {
  const configured = env.COWOK_ADMIN_WORKSPACE?.trim();
  if (configured) return path.resolve(configured);
  return path.join(os.homedir(), ".cowok-design", "admin-portal");
}

export function parseLaunchArgs(argv = [], env = process.env) {
  let portRaw = env.COWOK_ADMIN_PORT?.trim() || String(DEFAULT_ADMIN_PORT);
  let daemonPortRaw = env.COWOK_ADMIN_DAEMON_PORT?.trim() || String(DEFAULT_ADMIN_DAEMON_PORT);
  let workspaceRaw = resolveDefaultAdminWorkspace(env);
  let operatorEmail = "";
  let mfaCode = env.COWOK_CLOUD_ADMIN_MFA_CODE?.trim() || DEFAULT_DEV_MFA_CODE;
  let openBrowser = false;
  let skipBuild = false;
  let checkOnly = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--open") {
      openBrowser = true;
    } else if (arg === "--skip-build") {
      skipBuild = true;
    } else if (arg === "--check-only") {
      checkOnly = true;
    } else if (arg === "--port") {
      portRaw = readNextArg(argv, i, "--port");
      i += 1;
    } else if (arg.startsWith("--port=")) {
      portRaw = arg.slice("--port=".length);
    } else if (arg === "--daemon-port") {
      daemonPortRaw = readNextArg(argv, i, "--daemon-port");
      i += 1;
    } else if (arg.startsWith("--daemon-port=")) {
      daemonPortRaw = arg.slice("--daemon-port=".length);
    } else if (arg === "--workspace") {
      workspaceRaw = path.resolve(readNextArg(argv, i, "--workspace"));
      i += 1;
    } else if (arg.startsWith("--workspace=")) {
      workspaceRaw = path.resolve(arg.slice("--workspace=".length));
    } else if (arg === "--email") {
      operatorEmail = readNextArg(argv, i, "--email");
      i += 1;
    } else if (arg.startsWith("--email=")) {
      operatorEmail = arg.slice("--email=".length);
    } else if (arg === "--mfa") {
      mfaCode = readNextArg(argv, i, "--mfa");
      i += 1;
    } else if (arg.startsWith("--mfa=")) {
      mfaCode = arg.slice("--mfa=".length);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  const port = parsePortValue(portRaw, "--port");
  const daemonPort = parsePortValue(daemonPortRaw, "--daemon-port");
  if (port === daemonPort) {
    throw new Error(`--port (${port}) and --daemon-port (${daemonPort}) must be different ports`);
  }
  const cleanMfa = String(mfaCode).trim();
  if (!/^\d{6}$/.test(cleanMfa)) {
    throw new Error(`Invalid --mfa code "${cleanMfa}" (must be exactly 6 digits)`);
  }

  const allowlist = normalizeEmailAllowlist(operatorEmail, env.COWOK_CLOUD_ADMIN_ROLE_ALLOWLIST);
  const primaryEmail = operatorEmail.trim() || "ops-admin@cowok.design";

  return {
    port,
    daemonPort,
    workspace: workspaceRaw,
    operatorEmail: primaryEmail,
    allowlist,
    mfaCode: cleanMfa,
    openBrowser,
    skipBuild,
    checkOnly,
    help,
    portalUrl: `http://127.0.0.1:${port}/admin`,
  };
}

function getNewestMtimeMs(dirPath) {
  if (!fs.existsSync(dirPath)) return 0;
  let newest = 0;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      newest = Math.max(newest, getNewestMtimeMs(full));
    } else if (entry.isFile()) {
      newest = Math.max(newest, fs.statSync(full).mtimeMs);
    }
  }
  return newest;
}

function ensureAdminDaemonBinary(workspace, skipBuild) {
  const binDir = path.join(workspace, "bin");
  fs.mkdirSync(binDir, { recursive: true });
  const exeSuffix = process.platform === "win32" ? ".exe" : "";
  const adminBinPath = path.join(binDir, `harness-daemon-cloud-admin${exeSuffix}`);

  if (skipBuild && fs.existsSync(adminBinPath)) {
    return adminBinPath;
  }

  const binMtime = fs.existsSync(adminBinPath) ? fs.statSync(adminBinPath).mtimeMs : 0;
  const newestSrcMtime = Math.max(
    getNewestMtimeMs(path.join(REPO_ROOT, "crates", "harness-daemon", "src")),
    getNewestMtimeMs(path.join(REPO_ROOT, "crates", "spec-registry", "src")),
    getNewestMtimeMs(path.join(REPO_ROOT, "crates", "spec-registry", "migrations"))
  );

  if (skipBuild || (binMtime > 0 && binMtime >= newestSrcMtime)) {
    if (fs.existsSync(adminBinPath)) return adminBinPath;
  }

  console.log("[superadmin-portal] Building isolated harness-daemon (--features cloud-control-plane)...");
  const buildRes = spawnSync(
    "cargo",
    ["build", "-p", "harness-daemon", "--bin", "harness-daemon", "--features", "cloud-control-plane"],
    { cwd: REPO_ROOT, stdio: "inherit" }
  );
  if (buildRes.status !== 0) {
    throw new Error(`cargo build for cloud-control-plane daemon failed (exit ${buildRes.status ?? 1})`);
  }

  const builtBin = path.join(REPO_ROOT, "target", "debug", `harness-daemon${exeSuffix}`);
  if (!fs.existsSync(builtBin)) {
    throw new Error(`Expected daemon binary missing at ${builtBin}`);
  }
  fs.copyFileSync(builtBin, adminBinPath);
  if (process.platform !== "win32") {
    fs.chmodSync(adminBinPath, 0o755);
  }
  return adminBinPath;
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function clearStaleLockIfDead(workspace) {
  const lockPath = path.join(workspace, ".cowok-design", "daemon.lock");
  if (!fs.existsSync(lockPath)) return;
  try {
    const parsed = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    if (!isPidAlive(parsed?.pid)) {
      fs.rmSync(lockPath, { force: true });
    }
  } catch {
    fs.rmSync(lockPath, { force: true });
  }
}

async function waitForHttpOk(url, timeoutMs, proc, label) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (proc && proc.exitCode !== null) {
      throw new Error(`${label} exited prematurely with code ${proc.exitCode}`);
    }
    try {
      const resp = await fetch(url);
      if (resp.ok) return;
    } catch {
      // retry until deadline
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${label} at ${url}`);
}

function openSystemBrowser(url) {
  if (process.platform === "darwin") {
    spawn("open", [url], { stdio: "ignore", detached: true }).unref();
  } else if (process.platform === "win32") {
    spawn("cmd", ["/c", "start", "", url], { stdio: "ignore", detached: true }).unref();
  } else {
    spawn("xdg-open", [url], { stdio: "ignore", detached: true }).unref();
  }
}

function printHelp() {
  console.log(`Usage: pnpm run admin:portal -- [options]
  --port <N>          Frontend Vite port (default: ${DEFAULT_ADMIN_PORT})
  --daemon-port <N>   SuperAdmin Rust daemon port (default: ${DEFAULT_ADMIN_DAEMON_PORT})
  --workspace <dir>   Isolated SuperAdmin data dir (default: ~/.cowok-design/admin-portal)
  --email <addr>      Operator email to allow as SUPER_ADMIN
  --mfa <6-digits>    MFA code override (default dev code: ${DEFAULT_DEV_MFA_CODE})
  --open              Open browser to http://127.0.0.1:<port>/admin automatically
  --skip-build        Reuse cached cloud-control-plane binary without cargo rebuild
  --check-only        Validate arguments and exit without starting servers`);
}

async function main() {
  const opts = parseLaunchArgs(process.argv.slice(2), process.env);
  if (opts.help) {
    printHelp();
    return;
  }

  fs.mkdirSync(opts.workspace, { recursive: true });
  const workspaceReal = fs.realpathSync(opts.workspace);

  if (opts.checkOnly) {
    console.log(JSON.stringify({ ok: true, ...opts, workspace: workspaceReal }, null, 2));
    return;
  }

  clearStaleLockIfDead(workspaceReal);
  const adminBin = ensureAdminDaemonBinary(workspaceReal, opts.skipBuild);
  const humanSecret =
    process.env.COWOK_WORKBENCH_HUMAN_SECRET?.trim() || crypto.randomBytes(32).toString("hex");
  const childEnv = {
    ...process.env,
    UXUI_OS_WORKSPACE_ROOT: workspaceReal,
    UXUI_OS_DAEMON_PORT: String(opts.daemonPort),
    UXUI_OS_DAEMON_BIN: adminBin,
    COWOK_WORKBENCH_HUMAN_SECRET: humanSecret,
    COWOK_CLOUD_ADMIN_ROLE_ALLOWLIST: opts.allowlist,
    COWOK_CLOUD_ADMIN_MFA_CODE: opts.mfaCode,
    VITE_ENABLE_CLOUD_ADMIN: "true",
  };

  console.log(`[superadmin-portal] Starting SuperAdmin daemon on 127.0.0.1:${opts.daemonPort}...`);
  const daemonProc = spawn(adminBin, [], {
    cwd: workspaceReal,
    env: childEnv,
    stdio: "inherit",
  });

  await waitForHttpOk(
    `http://127.0.0.1:${opts.daemonPort}/api/v1/health`,
    25_000,
    daemonProc,
    "SuperAdmin daemon"
  );

  console.log(`[superadmin-portal] Starting SuperAdmin UI on ${opts.portalUrl}...`);
  const viteBin = process.platform === "win32" ? "npx.cmd" : "npx";
  const viteProc = spawn(
    viteBin,
    ["vite", "--host", "127.0.0.1", "--port", String(opts.port), "--strictPort"],
    {
      cwd: REPO_ROOT,
      env: childEnv,
      stdio: "inherit",
    }
  );

  let cleaningUp = false;
  const cleanup = (signal = "SIGTERM") => {
    if (cleaningUp) return;
    cleaningUp = true;
    for (const child of [viteProc, daemonProc]) {
      if (child && child.exitCode === null) {
        try {
          child.kill(signal);
        } catch {
          // ignore
        }
      }
    }
    setTimeout(() => {
      for (const child of [viteProc, daemonProc]) {
        if (child && child.exitCode === null) {
          try {
            child.kill("SIGKILL");
          } catch {
            // ignore
          }
        }
      }
      process.exit(0);
    }, 1500).unref();
  };

  process.on("SIGINT", () => cleanup("SIGINT"));
  process.on("SIGTERM", () => cleanup("SIGTERM"));
  viteProc.on("exit", (code) => {
    if (!cleaningUp) {
      console.error(`[superadmin-portal] Vite UI exited unexpectedly (code=${code})`);
      cleanup("SIGTERM");
    }
  });
  daemonProc.on("exit", (code) => {
    if (!cleaningUp) {
      console.error(`[superadmin-portal] SuperAdmin daemon exited unexpectedly (code=${code})`);
      cleanup("SIGTERM");
    }
  });

  await waitForHttpOk(opts.portalUrl, 30_000, viteProc, "SuperAdmin Vite UI");

  console.log("");
  console.log("================================================================");
  console.log("  Cowok Design — Cổng Quản Trị SuperAdmin (Isolated Plane 2)");
  console.log(`  URL       : ${opts.portalUrl}`);
  console.log(`  Email     : ${opts.operatorEmail} (SUPER_ADMIN)`);
  console.log(`  MFA (Dev) : ${opts.mfaCode}`);
  console.log(`  Workspace : ${workspaceReal}`);
  console.log("  Press Ctrl+C to shut down both Vite UI & SuperAdmin daemon.");
  console.log("================================================================");
  console.log("");

  if (opts.openBrowser) {
    openSystemBrowser(opts.portalUrl);
  }
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isEntrypoint) {
  main().catch((err) => {
    console.error("[superadmin-portal] Error:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
