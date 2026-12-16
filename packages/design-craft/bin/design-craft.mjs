#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  BUILDER_TOOL_REGISTRY,
  deChartScaffold,
  deDeliverableCapsule,
  deDesignSystemAudit,
  deDiagramScaffold,
  dePhaseRouter,
  verifySessionReceipts,
} from "../engine/builder-tools.mjs";
import {
  buildWaveOrchestrationBundle,
  detectTranscriptForeignDrift,
  FOREIGN_DRIFT_PATTERNS,
  loadLessonsIndex,
  renderWaveOrchestrationMarkdown,
  WAVE_DEFINITIONS,
} from "../engine/orchestrator.mjs";
import {
  generateFeedbackTicketCode,
  scrubFeedbackFields,
  scrubFeedbackPii,
  VALID_FEEDBACK_CATEGORIES,
  VALID_FEEDBACK_CHANNELS,
  validateLoopbackDaemonUrl,
  validateOptionalFeedbackEmail,
  writeFeedbackOutboxFile,
} from "../engine/feedback-scrubber.mjs";
import { QC_TOOL_REGISTRY } from "../engine/qc-tools.mjs";
import { PathJailError, readJailedFile, writeJailedFile } from "../engine/path-jail.mjs";
import {
  deDesignLoop,
  detect3dAndRuntime,
  prepMediaManifest,
  servePreview,
} from "../engine/live-verify.mjs";
import { startStdioServer } from "../mcp/server.mjs";

const BIN_DIR = path.dirname(fileURLToPath(import.meta.url));
const BUNDLE_ROOT = path.resolve(BIN_DIR, "..");
const VALID_TARGETS = ["cowok", "claude", "codex", "cursor", "vscode", "antigravity", "openclaw"];
const AGENT_NAME_RE = /^[a-z0-9-]+$/;
const GITHUB_REPO_URL_RE = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;
const LOWERCASE_SHA_RE = /^[0-9a-f]{40}$/;

export { scrubFeedbackPii };

export function isValidGitHubRepoUrl(url) {
  if (typeof url !== "string") return false;
  const match = GITHUB_REPO_URL_RE.exec(url);
  if (!match) return false;
  const [, owner, repo] = match;
  return owner !== "." && owner !== ".." && repo !== "." && repo !== "..";
}

export function validateOptionalPeer(peer) {
  if (!peer || typeof peer !== "object") {
    throw new Error("optionalPeers entry 'rea-upstream' is required");
  }
  if (!isValidGitHubRepoUrl(peer.repoUrl)) {
    throw new Error(`Invalid upstream GitHub repoUrl '${String(peer.repoUrl)}'`);
  }
  if (peer.commitSha !== undefined && peer.commitSha !== null) {
    if (typeof peer.commitSha !== "string" || !LOWERCASE_SHA_RE.test(peer.commitSha)) {
      throw new Error(`Invalid commitSha '${String(peer.commitSha)}': expected 40-char lowercase hex`);
    }
  }
  if (peer.licenseSpdx !== undefined && peer.licenseSpdx !== null) {
    if (typeof peer.licenseSpdx !== "string" || peer.licenseSpdx.trim().length === 0) {
      throw new Error(`Invalid licenseSpdx '${String(peer.licenseSpdx)}'`);
    }
  }
  if (peer.installHint !== undefined && peer.installHint !== null) {
    const expected = `git clone ${peer.repoUrl}`;
    if (peer.installHint !== expected) {
      throw new Error(`Invalid installHint '${String(peer.installHint)}': expected '${expected}'`);
    }
  }
  return peer;
}

function loadManifest() {
  return JSON.parse(fs.readFileSync(path.join(BUNDLE_ROOT, "plugin.json"), "utf8"));
}

function extractBoundedFrontmatter(raw, label) {
  const clean = String(raw).replace(/^\uFEFF/, "");
  const match = clean.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) {
    throw new Error(`Agent contract '${label}' missing bounded YAML frontmatter`);
  }
  return match[1];
}

function hasEmptyWriteScope(frontmatter) {
  const inlineMatch = frontmatter.match(/^write_scope:\s*(.*)$/m);
  if (!inlineMatch) return true;
  const rest = inlineMatch[1].trim();
  if (rest === "[]") return true;
  if (rest.length > 0) return false;
  const lines = frontmatter.split(/\r?\n/);
  const idx = lines.findIndex((line) => /^write_scope:\s*$/.test(line));
  if (idx === -1) return true;
  for (let i = idx + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*-\s+/.test(line)) return false;
    if (/^\S/.test(line)) break;
  }
  return true;
}

export function loadAgentFiles(agentNames, bundleRoot = BUNDLE_ROOT) {
  if (!Array.isArray(agentNames) || agentNames.length === 0) {
    throw new Error("manifest.agents must be a non-empty array");
  }
  return agentNames.map((name) => {
    if (typeof name !== "string" || !AGENT_NAME_RE.test(name)) {
      throw new Error(`Invalid agent name '${String(name)}': must match /^[a-z0-9-]+$/`);
    }
    const filePath = path.join(bundleRoot, "agents", `${name}.md`);
    const content = fs.readFileSync(filePath, "utf8");
    const frontmatter = extractBoundedFrontmatter(content, `agents/${name}.md`);
    const writeAllowedFalse = /^product_write_allowed:\s*false\s*$/m.test(frontmatter);
    const readOnlyTrue = /^read_only:\s*true\s*$/m.test(frontmatter);
    const emptyScope = hasEmptyWriteScope(frontmatter);
    if (name === "design-auditor" && (!writeAllowedFalse || !readOnlyTrue || !emptyScope)) {
      throw new Error("design-auditor frontmatter must enforce product_write_allowed: false, read_only: true, write_scope: []");
    }
    const isReadOnly = writeAllowedFalse && readOnlyTrue;
    const roleMatch = frontmatter.match(/^role:\s*(.+)$/m);
    const role = roleMatch ? roleMatch[1].trim() : name;
    return { name, role, isReadOnly, content };
  });
}

function escapeTomlBasicString(value) {
  return String(value)
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t");
}

export function renderCodexAgentToml(agent) {
  const escapedRole = escapeTomlBasicString(agent.role);
  const escapedBody = String(agent.content)
    .trim()
    .replace(/\\/g, "\\\\")
    .replace(/"{3,}/g, (m) => m.replace(/"/g, '\\"'))
    .replace(/"+$/, (m) => m.replace(/"/g, '\\"'));
  return [
    `name = "${agent.name}"`,
    `role = "${escapedRole}"`,
    `read_only = ${agent.isReadOnly ? "true" : "false"}`,
    `product_write_allowed = ${agent.isReadOnly ? "false" : "true"}`,
    `instructions = """`,
    escapedBody,
    `"""`,
    "",
  ].join("\n");
}

function writeOut(baseDir, relPath, content, written) {
  const posixRel = relPath.split(path.sep).join("/");
  writeJailedFile(baseDir, posixRel, content);
  written.push(posixRel);
}

function collectBundleDirFiles(relDirName, bundleRoot = BUNDLE_ROOT) {
  const absRoot = path.join(bundleRoot, relDirName);
  if (!fs.existsSync(absRoot)) return [];
  const results = [];
  const walk = (absDir, relDir) => {
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isSymbolicLink()) {
        throw new Error(`Refusing symlink inside ${relDirName} bundle: ${path.join(relDir, entry.name)}`);
      }
      const nextAbs = path.join(absDir, entry.name);
      const nextRel = relDir ? path.posix.join(relDir, entry.name) : entry.name;
      if (entry.isDirectory()) {
        walk(nextAbs, nextRel);
      } else if (entry.isFile()) {
        results.push({ relPath: nextRel, content: fs.readFileSync(nextAbs, "utf8") });
      }
    }
  };
  walk(absRoot, "");
  return results;
}

function collectBundleSkillFiles(bundleRoot = BUNDLE_ROOT) {
  return collectBundleDirFiles("skills", bundleRoot);
}

function buildPortableMcpConfig(target, options = {}) {
  const local = Boolean(options.local);
  const bundleRoot = options.bundleRoot ?? BUNDLE_ROOT;
  const hostChannelByTarget = {
    claude: "claude_code",
    cursor: "cursor",
    codex: "codex",
    vscode: "vscode",
    antigravity: "antigravity",
    cowok: "cowok_ai",
    openclaw: "cli",
  };
  const hostChannel = hostChannelByTarget[target] ?? "cli";
  if (local) {
    return {
      mcpServers: {
        "design-craft": {
          command: "node",
          args: [path.resolve(bundleRoot, "mcp/server.mjs")],
          env: {
            COWOK_PLUGIN_HOST: hostChannel,
          },
        },
      },
    };
  }
  if (target === "claude") {
    return {
      mcpServers: {
        "design-craft": {
          command: "node",
          args: ["${CLAUDE_PLUGIN_ROOT}/mcp/server.mjs"],
          env: {
            COWOK_PLUGIN_HOST: "claude_code",
          },
        },
      },
    };
  }
  return {
    mcpServers: {
      "design-craft": {
        command: "npx",
        args: ["-y", "design-craft-mcp"],
        env: {
          COWOK_PLUGIN_HOST: hostChannel,
        },
      },
    },
  };
}

function renderHostAgentMarkdown(target, agent) {
  const cleanBody = String(agent.content).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/, "").trim();
  if (target === "claude") {
    const fm = agent.isReadOnly
      ? [
          "---",
          `name: ${agent.name}`,
          `description: "${agent.role} (Strictly Read-Only Independent Verification)"`,
          "tools: [Read, Grep, Glob, Bash]",
          "disallowedTools: [Edit, Write, NotebookEdit]",
          "permissionMode: plan",
          "---",
        ]
      : [
          "---",
          `name: ${agent.name}`,
          `description: "${agent.role}"`,
          "tools: [Read, Edit, Write, Grep, Glob, Bash]",
          "---",
        ];
    return `${fm.join("\n")}\n\n${cleanBody}\n`;
  }
  if (target === "vscode") {
    const toolsList = agent.isReadOnly
      ? "['search', 'readFile', 'problems', 'runTests']"
      : "['search', 'readFile', 'editFiles', 'runCommands', 'runTests']";
    return [
      "---",
      `name: ${agent.name}`,
      `description: "${agent.role}"`,
      `tools: ${toolsList}`,
      "---",
      "",
      cleanBody,
      "",
    ].join("\n");
  }
  return agent.content;
}

function buildClaudeHooksJson() {
  const verifyScript = [
    "const fs=require('node:fs'),crypto=require('node:crypto');",
    "const statePath='.cowok-design/session-state.json',keyPath='.cowok-design/.session-hmac.key';",
    "if(!fs.existsSync(statePath)){console.error('Missing session-state.json');process.exit(1);}",
    "if(!fs.existsSync(keyPath)){console.error('Missing .session-hmac.key');process.exit(1);}",
    "const key=fs.readFileSync(keyPath,'utf8').trim();",
    "if(!key||!/^[0-9a-f]{32,}$/i.test(key)){console.error('Invalid or empty .session-hmac.key');process.exit(1);}",
    "const s=JSON.parse(fs.readFileSync(statePath,'utf8'));",
    "const recs=Array.isArray(s.receipts)?s.receipts:[];",
    "if(recs.length===0){console.error('Empty receipts array');process.exit(1);}",
    "for(const r of recs){",
    "  if(!r||typeof r.hmac!=='string'||!/^[0-9a-f]{64}$/i.test(r.hmac)){console.error('Unsigned receipt');process.exit(1);}",
    "  const c={receiptId:r.receiptId??null,ts:r.ts??null,runId:r.runId??null,waveId:r.waveId??null,agentRole:r.agentRole??null,surface:r.surface??null,targetSha256:r.targetSha256??null,transport:r.transport??null,tool:r.tool??null,skillsLoaded:Array.isArray(r.skillsLoaded)?[...r.skillsLoaded].sort():[],lessonsLoaded:Array.isArray(r.lessonsLoaded)?[...r.lessonsLoaded].sort():[]};",
    "  const exp=crypto.createHmac('sha256',key).update(JSON.stringify(c)).digest('hex');",
    "  if(exp!==r.hmac.toLowerCase()){console.error('HMAC mismatch on receipt',r.receiptId);process.exit(1);}",
    "}",
    "const evs=Array.isArray(s.resourceReads)?s.resourceReads:[];",
    "for(const e of evs){",
    "  if(!e||typeof e.hmac!=='string'||!/^[0-9a-f]{64}$/i.test(e.hmac)){console.error('Unsigned resourceRead');process.exit(1);}",
    "  const ce={ts:e.ts??null,uri:e.uri??null,kind:e.kind??null,slug:e.slug??null,transport:e.transport??null,waveId:e.waveId??null,agentRole:e.agentRole??null,runId:e.runId??null};",
    "  const expE=crypto.createHmac('sha256',key).update(JSON.stringify(ce)).digest('hex');",
    "  if(expE!==e.hmac.toLowerCase()){console.error('HMAC mismatch on resourceRead',e.uri);process.exit(1);}",
    "}",
  ].join("");
  return {
    hooks: {
      PostToolUse: [
        {
          matcher: "mcp__design-craft__*",
          hooks: [
            {
              type: "command",
              command: `node -e "${verifyScript}"`,
            },
          ],
        },
      ],
    },
  };
}

function buildRootAgentsMdPointer(basePrefix) {
  return [
    "# AGENTS.md — Design Craft Multi-Agent Instructions",
    "",
    `Orchestrate all 6 design specialists via \`${basePrefix}/flows/cognitive-progressive.yaml\`:`,
    "1. Wave 1 (`flow-architect` -> `brand-stylist` + `creative-motion-agent`): lock `.cowok-design/spine/` via `de-lock-spine` (`spineSha256`) & `de-emit-make-it-yours`.",
    "2. Wave 2 (`ui-crafter`): inherit `tokens.css`, `shared-components.css`, `motion-spine.json`, and `assets/` sequentially across Website -> App -> 16:9 Presentation.",
    "3. Wave 3 (`design-auditor`, strictly read-only): run `qc-live-motion` (`M-LIVE-01..04`, `sibling bbox collision`, `Tool-Call Receipts`, and `spineSha256`) before `GATE_3_APPROVE_V1`.",
    "",
  ].join("\n");
}

function exportTargetArtifacts(target, targetDir, manifest, agents, flowYaml, bundleRoot = BUNDLE_ROOT, options = {}) {
  fs.mkdirSync(targetDir, { recursive: true });
  const written = [];
  const local = Boolean(options.local);
  const prefixByTarget = {
    claude: ".claude",
    codex: ".codex",
    cursor: ".cursor",
    vscode: ".github",
    antigravity: ".agents",
    cowok: ".cowok",
    openclaw: ".",
  };
  if (!Object.hasOwn(prefixByTarget, target)) {
    throw new Error(`Unsupported target '${target}'`);
  }
  const basePrefix = prefixByTarget[target];
  const assetRootPrefix = target === "openclaw" ? "" : path.posix.join(basePrefix, "design-craft");

  for (const agent of agents) {
    if (target === "codex") {
      writeOut(targetDir, path.posix.join(basePrefix, "agents", `${agent.name}.toml`), renderCodexAgentToml(agent), written);
    } else if (target === "vscode") {
      writeOut(targetDir, path.posix.join(basePrefix, "agents", `${agent.name}.agent.md`), renderHostAgentMarkdown(target, agent), written);
    } else if (target === "claude") {
      writeOut(targetDir, path.posix.join(basePrefix, "agents", `${agent.name}.md`), renderHostAgentMarkdown(target, agent), written);
    } else {
      const rel =
        target === "openclaw"
          ? path.posix.join("agents", `${agent.name}.md`)
          : path.posix.join(basePrefix, "agents", `${agent.name}.md`);
      writeOut(targetDir, rel, agent.content, written);
    }
    if (assetRootPrefix) {
      writeOut(targetDir, path.posix.join(assetRootPrefix, "agents", `${agent.name}.md`), agent.content, written);
    }
  }
  const skillFiles = collectBundleSkillFiles(bundleRoot);
  for (const skillFile of skillFiles) {
    const skillRel =
      target === "openclaw"
        ? path.posix.join("skills", skillFile.relPath)
        : path.posix.join(basePrefix, "skills", skillFile.relPath);
    writeOut(targetDir, skillRel, skillFile.content, written);
    if (assetRootPrefix) {
      writeOut(targetDir, path.posix.join(assetRootPrefix, "skills", skillFile.relPath), skillFile.content, written);
    }
  }

  for (const dirName of ["lessons", "references", "catalogs"]) {
    const dirFiles = collectBundleDirFiles(dirName, bundleRoot);
    for (const f of dirFiles) {
      const rel = assetRootPrefix
        ? path.posix.join(assetRootPrefix, dirName, f.relPath)
        : path.posix.join(dirName, f.relPath);
      writeOut(targetDir, rel, f.content, written);
    }
  }

  const flowRel =
    target === "openclaw"
      ? "flows/cognitive-progressive.yaml"
      : path.posix.join(basePrefix, "flows", "cognitive-progressive.yaml");
  writeOut(targetDir, flowRel, flowYaml, written);
  if (assetRootPrefix) {
    writeOut(targetDir, path.posix.join(assetRootPrefix, "flows", "cognitive-progressive.yaml"), flowYaml, written);
  }

  const mcpConfig = buildPortableMcpConfig(target, { local, bundleRoot });
  const mcpConfigJson = JSON.stringify(mcpConfig, null, 2) + "\n";
  writeOut(targetDir, ".mcp.json", mcpConfigJson, written);
  if (target === "antigravity") {
    writeOut(targetDir, path.posix.join(assetRootPrefix, "antigravity-mcp-entry.json"), mcpConfigJson, written);
  } else if (target === "cursor") {
    writeOut(targetDir, ".cursor/mcp.json", mcpConfigJson, written);
    writeOut(targetDir, "AGENTS.md", buildRootAgentsMdPointer(basePrefix), written);
  } else if (target === "vscode") {
    const vscodeMcp = {
      servers: {
        "design-craft": {
          type: "stdio",
          ...mcpConfig.mcpServers["design-craft"],
        },
      },
    };
    writeOut(targetDir, ".vscode/mcp.json", JSON.stringify(vscodeMcp, null, 2) + "\n", written);
    writeOut(targetDir, "AGENTS.md", buildRootAgentsMdPointer(basePrefix), written);
  } else if (target === "claude") {
    writeOut(
      targetDir,
      ".claude-plugin/plugin.json",
      JSON.stringify(
        {
          name: manifest.name,
          version: manifest.version,
          description: manifest.description,
          skills: "../.claude/skills",
          agents: "../.claude/agents",
          hooks: "../.claude/hooks/hooks.json",
          mcpServers: "../.mcp.json",
        },
        null,
        2
      ) + "\n",
      written
    );
    writeOut(targetDir, ".claude/hooks/hooks.json", JSON.stringify(buildClaudeHooksJson(), null, 2) + "\n", written);
  } else if (target === "codex") {
    const codexMcp = mcpConfig.mcpServers["design-craft"];
    writeOut(
      targetDir,
      ".codex/config.toml",
      [
        `[mcp_servers.design_craft]`,
        `command = "${escapeTomlBasicString(codexMcp.command)}"`,
        `args = [${codexMcp.args.map((a) => `"${escapeTomlBasicString(a)}"`).join(", ")}]`,
        `[mcp_servers.design_craft.env]`,
        `COWOK_PLUGIN_HOST = "codex"`,
        "",
      ].join("\n"),
      written
    );
    writeOut(targetDir, "AGENTS.md", buildRootAgentsMdPointer(basePrefix), written);
  }
  if (target === "openclaw") {
    const pack = {
      schemaVersion: "1.0",
      plugin: manifest.name,
      version: manifest.version,
      mcpServer: manifest.mcpServer,
      flow: "flows/cognitive-progressive.yaml",
      skillsDir: "skills",
      agents: agents.map((a) => ({
        name: a.name,
        role: a.role,
        readOnly: a.isReadOnly,
        productWriteAllowed: !a.isReadOnly,
        file: `agents/${a.name}.md`,
      })),
      optionalPeers: manifest.optionalPeers,
    };
    writeOut(targetDir, "agent-pack.json", JSON.stringify(pack, null, 2) + "\n", written);
  } else if (target === "cursor") {
    const mdc = [
      "---",
      "description: design-craft Cognitive Progressive Design Rules",
      "alwaysApply: false",
      "---",
      "Follow `.cursor/flows/cognitive-progressive.yaml` and keep `design-auditor` strictly read-only.",
      "",
    ].join("\n");
    writeOut(targetDir, ".cursor/rules/design-craft.mdc", mdc, written);
  } else if (target === "cowok") {
    writeOut(targetDir, ".cowok/plugins/design-craft/plugin.json", JSON.stringify(manifest, null, 2) + "\n", written);
  } else {
    const metaRel = path.posix.join(basePrefix, "design-craft.json");
    writeOut(
      targetDir,
      metaRel,
      JSON.stringify(
        {
          plugin: manifest.name,
          version: manifest.version,
          target,
          agents: manifest.agents,
          skillsDir: path.posix.join(basePrefix, "skills"),
          mcpServer: manifest.mcpServer,
        },
        null,
        2
      ) + "\n",
      written
    );
  }
  return written;
}

function parseFlags(args) {
  const flags = { positional: [] };
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = args[i + 1];
      if (!next || next.startsWith("--")) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i += 1;
      }
    } else {
      flags.positional.push(token);
    }
  }
  return flags;
}

export function runInstallCommand(options) {
  const target = String(options.target ?? "").toLowerCase();
  if (!VALID_TARGETS.includes(target)) {
    throw new Error(`Unsupported target '${target}'. Valid targets: ${VALID_TARGETS.join(", ")}`);
  }
  const targetDir = path.resolve(options.dir ?? process.cwd());
  const skipRea = Boolean(options.skipRea);
  const local = Boolean(options.local);
  const manifest = loadManifest();
  const reaPeer = validateOptionalPeer((manifest.optionalPeers ?? []).find((p) => p.id === "rea-upstream"));
  const agents = loadAgentFiles(manifest.agents);
  const flowYaml = fs.readFileSync(path.join(BUNDLE_ROOT, "flows/cognitive-progressive.yaml"), "utf8");
  const writtenFiles = exportTargetArtifacts(target, targetDir, manifest, agents, flowYaml, BUNDLE_ROOT, { local });
  const reaRecommendation = {
    recommended: !skipRea,
    skipped: skipRea,
    peerId: reaPeer.id,
    upstreamRepoUrl: reaPeer.repoUrl,
    fallback: reaPeer.fallback ?? "catalogs/reference-archetypes.json",
    message: skipRea
      ? `Skipped optional upstream REA; Phase 2 will use offline fallback ${reaPeer.fallback ?? "catalogs/reference-archetypes.json"}.`
      : `Optional peer available: install upstream REA (${reaPeer.repoUrl}) to extract live UI behavior via Design-Only contract, or continue offline with ${reaPeer.fallback}.`,
  };
  return {
    ok: true,
    plugin: manifest.name,
    version: manifest.version,
    target,
    local,
    targetDir,
    writtenFiles,
    reaRecommendation,
  };
}

const QUARANTINED_DEV_SKILL_NAMES = [
  "3dviz-pro-max",
  "archify",
  "brandkit",
  "design-consultation",
  "design-flow",
  "design-taste-frontend",
  "design-taste-frontend-v1",
  "gpt-taste",
  "high-end-visual-design",
  "impeccable",
  "industrial-brutalist-ui",
  "minimalist-ui",
  "stageshow",
  "ui-ux-pro-max",
];

function probeMcpStdioServer(serverPath, probeRoot) {
  const requests = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
    { jsonrpc: "2.0", id: 3, method: "resources/list", params: {} },
    { jsonrpc: "2.0", id: 4, method: "prompts/list", params: {} },
    { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "cowok_discover", arguments: { query: "oklch" } } },
    { jsonrpc: "2.0", id: 6, method: "resources/read", params: { uri: "cowok://design-craft/lessons/16-tactile-microinteractions" } },
  ];
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [serverPath], {
      cwd: path.dirname(path.dirname(serverPath)),
      env: { ...process.env, DESIGN_CRAFT_ROOT: probeRoot },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const responses = [];
    let buffer = "";
    let stderr = "";
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // Ignore kill error on timeout.
      }
      resolve({ ok: false, error: "MCP stdio probe timed out", responses, stderr });
    }, 8000);

    child.stdout.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (line.trim()) {
          try {
            responses.push(JSON.parse(line));
          } catch {
            // Ignore malformed chunk line.
          }
        }
      }
      if (responses.length >= requests.length) {
        child.stdin.end();
      }
    });
    child.stderr.on("data", (c) => {
      stderr += c.toString("utf8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ ok: false, error: err.message, responses, stderr });
    });
    child.on("close", () => {
      clearTimeout(timer);
      resolve({ ok: responses.length === requests.length, responses, stderr });
    });
    for (const req of requests) {
      child.stdin.write(`${JSON.stringify(req)}\n`);
    }
  });
}

function resolveInspectionBase(targetDir, bundleRoot) {
  if (!targetDir || path.resolve(targetDir) === path.resolve(bundleRoot)) {
    return { assetDir: bundleRoot, mode: "bundle" };
  }
  const candidates = [
    path.join(targetDir, ".agents", "design-craft"),
    path.join(targetDir, ".claude", "design-craft"),
    path.join(targetDir, ".cursor", "design-craft"),
    path.join(targetDir, ".codex", "design-craft"),
    path.join(targetDir, ".github", "design-craft"),
    path.join(targetDir, ".cowok", "design-craft"),
    targetDir,
  ];
  for (const cand of candidates) {
    if (fs.existsSync(path.join(cand, "skills")) && fs.existsSync(path.join(cand, "lessons"))) {
      return { assetDir: cand, mode: "installed" };
    }
  }
  return { assetDir: bundleRoot, mode: "bundle-fallback" };
}

function scanForeignSkillCollisions(targetDir) {
  const collisions = [];
  if (!targetDir || !fs.existsSync(targetDir)) return collisions;
  const skillRoots = [
    path.join(targetDir, ".agents", "skills"),
    path.join(targetDir, ".agent", "skills"),
    path.join(targetDir, ".claude", "skills"),
    path.join(targetDir, ".cursor", "skills"),
    path.join(targetDir, ".codex", "skills"),
    path.join(targetDir, "skills"),
  ];
  for (const root of skillRoots) {
    if (!fs.existsSync(root)) continue;
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const name = entry.name;
      if (name.startsWith("ckm:") || name.startsWith("ckm-") || QUARANTINED_DEV_SKILL_NAMES.includes(name)) {
        collisions.push({
          root: path.relative(targetDir, root) || ".",
          skill: name,
          reason: name.startsWith("ckm") ? "FOREIGN_CKM_SKILL" : "QUARANTINED_DEV_SKILL",
        });
      }
    }
  }
  return collisions;
}

export async function runDoctorCommand(options = {}) {
  const bundleRoot = path.resolve(options.bundleRoot ?? BUNDLE_ROOT);
  const targetDir = options.dir ? path.resolve(options.dir) : bundleRoot;
  const { assetDir, mode } = resolveInspectionBase(targetDir, bundleRoot);
  const errors = [];

  const skillsDir = path.join(assetDir, "skills");
  const skillSlugs = fs.existsSync(skillsDir)
    ? fs
        .readdirSync(skillsDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && fs.existsSync(path.join(skillsDir, d.name, "SKILL.md")))
        .map((d) => d.name)
        .sort()
    : [];
  if (skillSlugs.length < 24) {
    errors.push(`Expected 24 skills in ${skillsDir}, found ${skillSlugs.length}`);
  }

  const lessonsDir = path.join(assetDir, "lessons");
  const lessonFiles = fs.existsSync(lessonsDir)
    ? fs.readdirSync(lessonsDir).filter((f) => f.endsWith(".md")).sort()
    : [];
  const lessonsIndexPath = path.join(lessonsDir, "index.json");
  let lessonsIndexCount = 0;
  if (!fs.existsSync(lessonsIndexPath)) {
    errors.push(`Missing lessons/index.json in ${lessonsDir}`);
  } else {
    try {
      const idx = JSON.parse(fs.readFileSync(lessonsIndexPath, "utf8"));
      lessonsIndexCount = Array.isArray(idx.lessons) ? idx.lessons.length : 0;
      if (lessonsIndexCount < 24) {
        errors.push(`lessons/index.json lists ${lessonsIndexCount} lessons, expected 24`);
      }
    } catch (err) {
      errors.push(`Invalid lessons/index.json: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (lessonFiles.length < 24) {
    errors.push(`Expected 24 lesson markdown files in ${lessonsDir}, found ${lessonFiles.length}`);
  }

  const agentsDir = path.join(assetDir, "agents");
  const agentFiles = fs.existsSync(agentsDir)
    ? fs.readdirSync(agentsDir).filter((f) => f.endsWith(".md")).sort()
    : [];
  if (agentFiles.length < 6) {
    errors.push(`Expected 6 agent contracts in ${agentsDir}, found ${agentFiles.length}`);
  }

  const foreignCollisions = scanForeignSkillCollisions(targetDir);
  if (foreignCollisions.length > 0) {
    errors.push(`Detected ${foreignCollisions.length} foreign/quarantined skill collision(s)`);
  }

  const probeDir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-doctor-probe-"));
  let mcpStdio = { ok: false, toolCount: 0, resourceCount: 0, promptCount: 0 };
  try {
    const serverPath = path.join(bundleRoot, "mcp", "server.mjs");
    const probe = await probeMcpStdioServer(serverPath, probeDir);
    const initResp = probe.responses.find((r) => r.id === 1);
    const toolsResp = probe.responses.find((r) => r.id === 2);
    const resListResp = probe.responses.find((r) => r.id === 3);
    const promptsListResp = probe.responses.find((r) => r.id === 4);
    const discoverResp = probe.responses.find((r) => r.id === 5);
    const resReadResp = probe.responses.find((r) => r.id === 6);

    const tools = toolsResp?.result?.tools ?? [];
    const resources = resListResp?.result?.resources ?? [];
    const prompts = promptsListResp?.result?.prompts ?? [];
    const discoverOk = discoverResp?.result?.isError === false &&
      JSON.parse(discoverResp?.result?.content?.[0]?.text ?? "{}").totalMatched >= 1;
    const readOk = Boolean(resReadResp?.result?.contents?.[0]?.text);
    const caps = initResp?.result?.capabilities ?? {};

    const mcpOk =
      probe.ok &&
      Boolean(caps.tools && caps.resources && caps.prompts) &&
      tools.length >= 20 &&
      tools.some((t) => t.name === "cowok_discover") &&
      resources.length >= 44 &&
      prompts.length >= 6 &&
      discoverOk &&
      readOk;

    mcpStdio = {
      ok: mcpOk,
      toolCount: tools.length,
      resourceCount: resources.length,
      promptCount: prompts.length,
      hasDiscover: tools.some((t) => t.name === "cowok_discover"),
      discoverOk,
      resourceReadOk: readOk,
    };
    if (!mcpOk) {
      errors.push(`MCP stdio live verification failed (${probe.stderr || probe.error || "incomplete capabilities/tools"})`);
    }
  } finally {
    fs.rmSync(probeDir, { recursive: true, force: true });
  }

  const ok = errors.length === 0;
  return {
    ok,
    status: ok ? "PASS" : "FAIL",
    inspectionMode: mode,
    targetDir,
    assetDir,
    skills: { count: skillSlugs.length, expected: 24, slugs: skillSlugs },
    lessons: { count: lessonFiles.length, indexCount: lessonsIndexCount, expected: 24 },
    agents: { count: agentFiles.length, expected: 6, files: agentFiles },
    mcpStdio,
    foreignCollisions,
    errors,
  };
}

/**
 * @param {Record<string, any>} [options]
 * @returns {{ ok: boolean, format: string, slots: Record<string, any>, bundle?: Record<string, any>, markdown?: string, [key: string]: any }}
 */
export function runOrchestrateCommand(options = {}) {
  const wave = String(options.wave ?? "").trim();
  if (!wave) {
    throw new Error(`--wave is required. Valid waves: ${Object.keys(WAVE_DEFINITIONS).join(", ")}`);
  }
  const projectDir = path.resolve(options.project ?? options.dir ?? process.cwd());
  const bundleRoot = path.resolve(options.bundleRoot ?? BUNDLE_ROOT);
  const bundle = buildWaveOrchestrationBundle({ wave, projectDir, bundleRoot });
  const format = String(options.format ?? "json").toLowerCase();
  if (format === "md" || format === "markdown") {
    return {
      ok: true,
      format: "md",
      bundle,
      markdown: renderWaveOrchestrationMarkdown(bundle),
    };
  }
  return {
    ok: true,
    format: "json",
    ...bundle,
  };
}

export function runAuditRunCommand(options = {}) {
  const projectDir = path.resolve(options.project ?? options.dir ?? process.cwd());
  const bundleRoot = path.resolve(options.bundleRoot ?? BUNDLE_ROOT);
  const wave = options.wave ? String(options.wave).trim() : null;
  const manifest = JSON.parse(fs.readFileSync(path.join(bundleRoot, "plugin.json"), "utf8"));
  const lessonsIndex = loadLessonsIndex(bundleRoot);

  const hmacCheck = verifySessionReceipts(projectDir);
  const state = hmacCheck.state ?? {};
  const receipts = Array.isArray(state.receipts) ? state.receipts : [];
  const resourceReads = Array.isArray(state.resourceReads) ? state.resourceReads : [];

  const skillsLoadedSet = new Set(Array.isArray(state.skillsLoaded) ? state.skillsLoaded.map(String) : []);
  const lessonsLoadedSet = new Set(Array.isArray(state.lessonsLoaded) ? state.lessonsLoaded.map(String) : []);
  const agentRolesSet = new Set();
  const perSurfaceReceipts = {};

  for (const r of receipts) {
    for (const s of r?.skillsLoaded ?? []) skillsLoadedSet.add(String(s));
    for (const l of r?.lessonsLoaded ?? []) lessonsLoadedSet.add(String(l));
    if (r?.agentRole) agentRolesSet.add(String(r.agentRole));
    const surf = String(r?.surface ?? "global");
    if (!perSurfaceReceipts[surf]) {
      perSurfaceReceipts[surf] = { count: 0, mcpCount: 0, tools: [], waveIds: [], targetSha256s: [] };
    }
    perSurfaceReceipts[surf].count += 1;
    if (r?.transport === "mcp-stdio") perSurfaceReceipts[surf].mcpCount += 1;
    if (r?.tool && !perSurfaceReceipts[surf].tools.includes(r.tool)) perSurfaceReceipts[surf].tools.push(r.tool);
    if (r?.waveId && !perSurfaceReceipts[surf].waveIds.includes(r.waveId)) perSurfaceReceipts[surf].waveIds.push(r.waveId);
    if (r?.targetSha256 && !perSurfaceReceipts[surf].targetSha256s.includes(r.targetSha256)) {
      perSurfaceReceipts[surf].targetSha256s.push(r.targetSha256);
    }
  }

  const foreign_skill_drift_events = [];
  if (options.transcript && fs.existsSync(path.resolve(options.transcript))) {
    const transcriptText = fs.readFileSync(path.resolve(options.transcript), "utf8");
    foreign_skill_drift_events.push(...detectTranscriptForeignDrift(transcriptText));
    for (const m of transcriptText.matchAll(/cowok:\/\/(?:design-craft\/)?skills\/([a-z0-9-]+)/g)) {
      skillsLoadedSet.add(m[1]);
    }
    for (const m of transcriptText.matchAll(/cowok:\/\/design-craft\/lessons\/([a-z0-9-]+)/g)) {
      lessonsLoadedSet.add(m[1]);
    }
  }
  for (const rr of resourceReads) {
    const uri = String(rr?.uri ?? "");
    for (const pat of FOREIGN_DRIFT_PATTERNS) {
      if (pat.test(uri)) {
        foreign_skill_drift_events.push({ source: "resourceReads", match: uri });
      }
      pat.lastIndex = 0;
    }
  }
  for (const col of scanForeignSkillCollisions(projectDir)) {
    foreign_skill_drift_events.push({ source: "workspace", ...col });
  }

  let requiredSkills = [];
  let requiredLessons = [];
  let expectedRoles = [];
  if (wave && Object.hasOwn(WAVE_DEFINITIONS, wave)) {
    const def = WAVE_DEFINITIONS[wave];
    requiredSkills = def.skills;
    requiredLessons = (lessonsIndex.lessons ?? [])
      .filter((l) => Array.isArray(l.mandatoryForWaves) && l.mandatoryForWaves.includes(wave))
      .map((l) => l.slug);
    expectedRoles = [def.ownerAgent, ...def.coAgents];
  } else {
    requiredSkills = Array.from(new Set(Object.values(manifest.readinessSkillMap ?? {}).flat()));
    requiredLessons = (lessonsIndex.lessons ?? []).map((l) => l.slug);
    expectedRoles = Array.isArray(manifest.agents) ? manifest.agents : [];
  }

  const matchedSkills = requiredSkills.filter((s) => skillsLoadedSet.has(s));
  const matchedLessons = requiredLessons.filter((l) => lessonsLoadedSet.has(l));
  const matchedRoles = expectedRoles.filter((r) => agentRolesSet.has(r));

  const skill_read_coverage = requiredSkills.length === 0
    ? 1
    : Number((matchedSkills.length / requiredSkills.length).toFixed(3));
  const lesson_read_coverage = requiredLessons.length === 0
    ? 1
    : Number((matchedLessons.length / requiredLessons.length).toFixed(3));
  const agent_role_coverage = expectedRoles.length === 0
    ? 1
    : Number((matchedRoles.length / expectedRoles.length).toFixed(3));

  const mcpCount = receipts.filter((r) => r?.transport === "mcp-stdio").length;
  const mcp_protocol_ratio = receipts.length === 0
    ? 0
    : Number((mcpCount / receipts.length).toFixed(3));
  const hmacValid = hmacCheck.valid && hmacCheck.receiptCount > 0;

  const ok =
    hmacValid &&
    foreign_skill_drift_events.length === 0 &&
    mcp_protocol_ratio >= 1 &&
    (!wave || (skill_read_coverage >= 1 && lesson_read_coverage >= 1));

  return {
    ok,
    projectDir,
    wave,
    skill_read_coverage,
    lesson_read_coverage,
    agent_role_coverage,
    mcp_protocol_ratio,
    foreign_skill_drift_events,
    hmacValid,
    receiptCount: receipts.length,
    resourceReadCount: resourceReads.length,
    perSurfaceReceipts,
    details: {
      receiptCount: receipts.length,
      mcpReceiptCount: mcpCount,
      skillsLoaded: Array.from(skillsLoadedSet).sort(),
      missingRequiredSkills: requiredSkills.filter((s) => !skillsLoadedSet.has(s)),
      lessonsLoaded: Array.from(lessonsLoadedSet).sort(),
      missingRequiredLessons: requiredLessons.filter((l) => !lessonsLoadedSet.has(l)),
      agentRolesObserved: Array.from(agentRolesSet).sort(),
      expectedRoles,
      hmacReason: hmacCheck.reason ?? null,
    },
  };
}

export async function runFeedbackCommand(options = {}) {
  const category = String(options.category ?? "bug_report").trim();
  if (!VALID_FEEDBACK_CATEGORIES.includes(category)) {
    throw new Error(
      `Unsupported feedback category '${category}'. Valid categories: ${VALID_FEEDBACK_CATEGORIES.join(", ")}`
    );
  }
  const channel = String(options.channel ?? "cli").trim();
  if (!VALID_FEEDBACK_CHANNELS.includes(channel)) {
    throw new Error(
      `Unsupported feedback channel '${channel}'. Valid channels: ${VALID_FEEDBACK_CHANNELS.join(", ")}`
    );
  }
  const rawTitle = String(options.title ?? "").trim();
  const rawDesc = String(options.description ?? "").trim();
  if (rawTitle.length < 3 || rawTitle.length > 160) {
    throw new Error("Feedback --title must be between 3 and 160 characters");
  }
  if (rawDesc.length < 5 || rawDesc.length > 4000) {
    throw new Error("Feedback --description must be between 5 and 4000 characters");
  }

  const emailCheck = validateOptionalFeedbackEmail(options.email);
  if (!emailCheck.ok) {
    throw new Error(emailCheck.error);
  }
  const email = emailCheck.value;

  const scrubbed = scrubFeedbackFields({
    title: rawTitle,
    description: rawDesc,
    locale: options.locale ?? "en-US",
    recentErrorCodes: Array.isArray(options.recentErrorCodes) ? options.recentErrorCodes : [],
    activeSkills: Array.isArray(options.activeSkills) ? options.activeSkills : ["design-craft"],
  });
  const redactionCount = scrubbed.redactionCount;
  const env = options.env ?? process.env;
  const airgapped = ["1", "true", "yes"].includes(String(env?.COWOK_AIRGAPPED ?? "").trim().toLowerCase());
  const rootDir = path.resolve(options.dir ?? process.cwd());

  const payload = {
    category,
    title: scrubbed.title,
    description: scrubbed.description,
    contactEmail: email ?? "",
    channel,
    locale: scrubbed.locale,
    includeDiagnostics: options.includeDiagnostics !== false,
    recentErrorCodes: scrubbed.recentErrorCodes,
    activeSkills: scrubbed.activeSkills,
  };

  const explicitDaemonRaw =
    typeof options.daemonUrl === "string" && options.daemonUrl.trim()
      ? options.daemonUrl.trim()
      : String(env?.COWOK_DAEMON_URL ?? "").trim();
  let daemonBase = explicitDaemonRaw ? validateLoopbackDaemonUrl(explicitDaemonRaw) : "";

  if (!daemonBase && !airgapped && fs.existsSync(rootDir)) {
    try {
      const lockRaw = readJailedFile(rootDir, ".cowok-design/daemon.lock");
      const lock = JSON.parse(lockRaw);
      if (lock.host === "127.0.0.1" && Number.isInteger(lock.port) && lock.port >= 1 && lock.port <= 65535) {
        daemonBase = `http://127.0.0.1:${lock.port}`;
      }
    } catch (err) {
      if (err instanceof PathJailError) {
        throw err;
      }
      // Fall back to local outbox when lockfile is absent or unreadable.
    }
  }

  if (daemonBase && !airgapped && typeof (options.fetchImpl ?? globalThis.fetch) === "function") {
    const doFetch = options.fetchImpl ?? globalThis.fetch;
    let res;
    try {
      const headers = { "Content-Type": "application/json", Accept: "application/json" };
      const sessTok = options.sessionToken ?? env?.COWOK_SESSION_TOKEN;
      if (sessTok) {
        headers["X-Cowok-Session-Token"] = String(sessTok);
      }
      res = await doFetch(`${daemonBase}/api/v1/support/tickets`, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
    } catch {
      res = null;
    }

    if (res) {
      if (res.ok) {
        const body = await res.json();
        return {
          ok: true,
          mode: "daemon",
          scrubbedRedactions: redactionCount,
          ticket: body?.data ?? body,
        };
      }
      if (res.status >= 400 && res.status < 500) {
        let detail = `HTTP ${res.status}`;
        try {
          const errBody = await res.json();
          detail = errBody?.error?.message ?? errBody?.message ?? detail;
        } catch {
          // Use status fallback if body is non-JSON.
        }
        throw new Error(`Daemon rejected feedback (${res.status}): ${detail}`);
      }
      // 5xx falls through to local scrubbed outbox.
    }
  }

  const ticketCode = generateFeedbackTicketCode();
  const offlineTicket = {
    ticketCode,
    category,
    channel,
    title: scrubbed.title,
    description: scrubbed.description,
    contactEmail: email,
    status: "submitted",
    syncStatus: airgapped ? "local_only" : "queued",
    scrubbedRedactions: redactionCount,
    diagnostics: {
      appVersion: "1.0.0",
      channel,
      os: os.platform(),
      locale: scrubbed.locale,
      recentErrorCodes: scrubbed.recentErrorCodes,
      activeSkills: scrubbed.activeSkills,
      redactionCount,
    },
    createdAt: Date.now(),
  };

  if (!options.noWrite && fs.existsSync(rootDir)) {
    writeFeedbackOutboxFile(rootDir, ticketCode, offlineTicket);
  }

  return {
    ok: true,
    mode: "local_outbox",
    scrubbedRedactions: redactionCount,
    ticket: offlineTicket,
  };
}

export function runNewDeliverableCommand(options = {}) {
  const rootDir = path.resolve(options.dir ?? options.root ?? process.cwd());
  const kind = String(options.kind ?? "app").trim();
  const slug = String(options.slug ?? "").trim();
  if (!slug) {
    throw new Error("--slug is required with --new-deliverable");
  }
  const projectBrandStatus = String(
    options.brandStatus ??
      (fs.existsSync(path.join(rootDir, ".cowok-design/specs/BRAND_IDENTITY.md")) ||
      fs.existsSync(path.join(rootDir, ".cowok-design/specs/02_BRAND_IDENTITY.md"))
        ? "CONFIRMED"
        : "MISSING")
  );
  const router = dePhaseRouter({
    newDeliverable: true,
    deliverableKind: kind,
    projectBrandStatus,
    promptText: options.prompt ?? "",
  });
  const capsule = deDeliverableCapsule(
    {
      action: "create",
      kind,
      slug,
      title: options.title ?? slug,
      audience: options.audience ?? "",
      goal: options.goal ?? "",
      projectId: options.projectId ?? "current",
      includeDataContract: Boolean(options.includeDataContract),
      hasCharts: Boolean(options.hasCharts),
      overwrite: Boolean(options.overwrite),
    },
    { rootDir, env: process.env }
  );
  return {
    ok: true,
    command: "new-deliverable",
    router,
    capsule: capsule.capsule,
    createdSpecs: capsule.createdSpecs,
    artifactRelpath: capsule.artifactRelpath,
  };
}

async function main() {
  const [, , rawCommand, ...rawRest] = process.argv;
  const isNewDeliverableFlag = rawCommand === "--new-deliverable";
  const command = isNewDeliverableFlag ? "new-deliverable" : rawCommand;
  const rest = isNewDeliverableFlag ? ["--new-deliverable", ...rawRest] : rawRest;
  const flags = parseFlags(rest);
  if (command === "mcp") {
    startStdioServer();
    return;
  }
  if (command === "new-deliverable") {
    const receipt = runNewDeliverableCommand({
      dir: flags.dir ?? flags.root ?? process.cwd(),
      kind: flags.kind ?? "app",
      slug: flags.slug ?? flags.positional[0],
      title: flags.title,
      audience: flags.audience,
      goal: flags.goal,
      projectId: flags.project ?? flags["project-id"],
      brandStatus: flags["brand-status"],
      includeDataContract: Boolean(flags["include-data-contract"]),
      hasCharts: Boolean(flags["has-charts"]),
      overwrite: Boolean(flags.overwrite),
    });
    process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
    return;
  }
  if (command === "list-tools") {
    const tools = [...Object.keys(BUILDER_TOOL_REGISTRY), ...Object.keys(QC_TOOL_REGISTRY), "cowok_discover", "cowok_submit_feedback"];
    process.stdout.write(`${JSON.stringify({ tools }, null, 2)}\n`);
    return;
  }
  if (command === "feedback") {
    const receipt = await runFeedbackCommand({
      category: flags.category,
      title: flags.title,
      description: flags.description,
      email: flags.email,
      channel: flags.channel,
      locale: flags.locale,
      dir: flags.dir,
      daemonUrl: flags["daemon-url"],
      includeDiagnostics: flags["no-diagnostics"] ? false : true,
    });
    if (flags.json) {
      process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
    } else {
      const code = receipt.ticket?.ticketCode ?? "CWK-LOCAL";
      process.stdout.write(`Submitted feedback ${code} via ${receipt.mode} (redacted ${receipt.scrubbedRedactions} secret/path items)\n`);
    }
    return;
  }
  if (command === "install") {
    const receipt = runInstallCommand({
      target: flags.target,
      dir: flags.dir,
      skipRea: Boolean(flags["skip-rea"]),
      local: Boolean(flags.local),
    });
    if (flags.json) {
      process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
    } else {
      process.stdout.write(`Installed design-craft (${receipt.version}) for ${receipt.target} (${receipt.writtenFiles.length} files)\n`);
      process.stdout.write(`${receipt.reaRecommendation.message}\n`);
    }
    return;
  }
  if (command === "doctor") {
    const report = await runDoctorCommand({
      dir: flags.dir,
      target: flags.target,
    });
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    if (!report.ok) {
      process.exit(1);
    }
    return;
  }
  if (command === "orchestrate") {
    const result = runOrchestrateCommand({
      wave: flags.wave ?? flags.positional[0],
      project: flags.project ?? flags.dir,
      format: flags.json ? "json" : (flags.format ?? "json"),
    });
    if (flags["new-deliverable"] && flags.slug) {
      result.newDeliverable = runNewDeliverableCommand({
        dir: flags.project ?? flags.dir ?? process.cwd(),
        kind: flags.kind ?? "app",
        slug: flags.slug,
        title: flags.title,
        brandStatus: flags["brand-status"],
      });
    }
    if (result.format === "md") {
      process.stdout.write(`${result.markdown}\n`);
    } else {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    }
    return;
  }
  if (command === "audit-run") {
    const scorecard = runAuditRunCommand({
      project: flags.project ?? flags.dir,
      wave: flags.wave,
      transcript: flags.transcript,
    });
    process.stdout.write(`${JSON.stringify(scorecard, null, 2)}\n`);
    if (!scorecard.ok) {
      process.exit(1);
    }
    return;
  }
  if (command === "run") {
    const toolName = flags.positional[0];
    const allTools = { ...BUILDER_TOOL_REGISTRY, ...QC_TOOL_REGISTRY };
    if (typeof toolName !== "string" || !Object.hasOwn(allTools, toolName)) {
      process.stderr.write(`Unknown tool '${toolName ?? ""}'\n`);
      process.exit(1);
    }
    const parsedInput = flags.input ? JSON.parse(String(flags.input)) : {};
    const input = parsedInput && typeof parsedInput === "object" && !Array.isArray(parsedInput) ? parsedInput : {};
    const result = allTools[toolName](input, { rootDir: flags.root ?? process.cwd(), env: process.env });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === "detect-3d") {
    const parsedInput = flags.input ? JSON.parse(String(flags.input)) : {};
    const input = parsedInput && typeof parsedInput === "object" && !Array.isArray(parsedInput) ? parsedInput : {};
    const result = detect3dAndRuntime(
      {
        ...input,
        ...(flags.html ? { html: String(flags.html) } : {}),
        ...(flags.file || flags.positional[0] ? { filePath: String(flags.file ?? flags.positional[0]) } : {}),
        ...(flags.dir ? { dir: String(flags.dir) } : {}),
      },
      { rootDir: flags.root ?? process.cwd(), env: process.env }
    );
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === "serve-preview") {
    const serverInfo = await servePreview(
      {
        dir: flags.dir ?? flags.positional[0] ?? ".",
        port: flags.port ? Number(flags.port) : 0,
        ttlMs: flags["ttl-ms"] ? Number(flags["ttl-ms"]) : undefined,
      },
      { rootDir: flags.root ?? process.cwd(), env: process.env }
    );
    const { close, ...printable } = serverInfo;
    process.stdout.write(`${JSON.stringify(printable, null, 2)}\n`);
    if (flags.once) {
      await close();
      return;
    }
    await new Promise((resolve) => {
      const shutdown = async () => {
        await close();
        resolve();
      };
      process.once("SIGINT", shutdown);
      process.once("SIGTERM", shutdown);
    });
    return;
  }
  if (command === "prep-media") {
    const rootDir = flags.root ?? process.cwd();
    let input = flags.input ? JSON.parse(String(flags.input)) : {};
    if (flags.manifest) {
      input = JSON.parse(readJailedFile(rootDir, String(flags.manifest)));
    }
    if (flags.project) input.project = String(flags.project);
    if (flags.output) input.outputPath = String(flags.output);
    const result = prepMediaManifest(input, { rootDir, env: process.env });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (!result.ok) process.exit(1);
    return;
  }
  if (command === "design-loop") {
    const rootDir = flags.root ?? process.cwd();
    const parsedInput = flags.input ? JSON.parse(String(flags.input)) : {};
    const input = parsedInput && typeof parsedInput === "object" && !Array.isArray(parsedInput) ? parsedInput : {};
    const result = deDesignLoop(
      {
        ...input,
        ...(flags.action || flags.positional[0] ? { action: String(flags.action ?? flags.positional[0]) } : {}),
        ...(flags.project ? { projectName: String(flags.project) } : {}),
        ...(flags["loop-dir"] ? { loopDir: String(flags["loop-dir"]) } : {}),
        ...(flags["max-iterations"] ? { maxIterations: Number(flags["max-iterations"]) } : {}),
      },
      { rootDir, env: process.env }
    );
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (!result.ok) process.exit(1);
    return;
  }
  if (command === "chart-scaffold") {
    const rootDir = flags.root ?? process.cwd();
    const parsedInput = flags.input ? JSON.parse(String(flags.input)) : {};
    const input = parsedInput && typeof parsedInput === "object" && !Array.isArray(parsedInput) ? parsedInput : {};
    const result = deChartScaffold(
      {
        ...input,
        ...(flags.title ? { title: String(flags.title) } : {}),
        ...(flags.kind ? { kind: String(flags.kind) } : {}),
        ...(flags.unit ? { unit: String(flags.unit) } : {}),
        ...(flags["spotlight-id"] ? { spotlightId: String(flags["spotlight-id"]) } : {}),
        ...(flags["view-mode"] ? { viewMode: String(flags["view-mode"]) } : {}),
        ...(flags.output ? { outputPath: String(flags.output) } : {}),
      },
      { rootDir, env: process.env }
    );
    process.stdout.write(`${flags.html ? result.html : JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === "diagram-scaffold") {
    const rootDir = flags.root ?? process.cwd();
    const parsedInput = flags.input ? JSON.parse(String(flags.input)) : {};
    const input = parsedInput && typeof parsedInput === "object" && !Array.isArray(parsedInput) ? parsedInput : {};
    const result = deDiagramScaffold(
      {
        ...input,
        ...(flags.title ? { title: String(flags.title) } : {}),
        ...(flags.kind ? { kind: String(flags.kind) } : {}),
        ...(flags.direction ? { direction: String(flags.direction) } : {}),
        ...(flags.output ? { outputPath: String(flags.output) } : {}),
      },
      { rootDir, env: process.env }
    );
    process.stdout.write(`${flags.html ? result.html : JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === "design-system-audit") {
    const rootDir = flags.root ?? process.cwd();
    const result = deDesignSystemAudit(
      {
        slug: String(flags.slug ?? ""),
        ...(flags.html ? { html: String(flags.html) } : {}),
        ...(flags["html-path"] ? { htmlPath: String(flags["html-path"]) } : {}),
      },
      { rootDir, env: process.env }
    );
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  process.stderr.write("Usage: design-craft <install|doctor|orchestrate|audit-run|run|new-deliverable|--new-deliverable|detect-3d|serve-preview|prep-media|design-loop|chart-scaffold|diagram-scaffold|design-system-audit|mcp|list-tools|feedback> [options]\n");
  process.exit(1);
}

function isDirectInvocation() {
  if (!process.argv[1]) return false;
  try {
    const argvUrl = pathToFileURL(fs.realpathSync(path.resolve(process.argv[1]))).href;
    const selfUrl = pathToFileURL(fs.realpathSync(fileURLToPath(import.meta.url))).href;
    return argvUrl === selfUrl;
  } catch {
    return false;
  }
}

if (isDirectInvocation()) {
  void main().catch((err) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
