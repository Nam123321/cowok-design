# Security Policy

## Security Boundaries Enforced by `design-craft`
1. **Zero-Trust Path Jail (`engine/path-jail.mjs`):** All file reads and writes reject path traversal (`..`), backslashes, drive-letter/UNC paths, shell metacharacters, and symlink escapes (`O_NOFOLLOW`).
2. **Zero External Network Egress:** Builder and QC engine modules never initiate outbound network requests; `fetchUrl` inputs are blocked fail-closed.
3. **Read-Only Auditor Separation (`agents/design-auditor.md`):** `design-auditor` strictly enforces `product_write_allowed: false`, `read_only: true`, and `write_scope: []` in bounded YAML frontmatter.
4. **Strict MCP Tool Schemas (`mcp/server.mjs`):** Every MCP tool declares explicit typed `properties` with `additionalProperties: false` and enforces a `1 MiB` stdio line limit.
5. **Zero-PII Feedback Scrubbing (`engine/feedback-scrubber.mjs`):** User feedback payloads scrub tokens, secrets, emails, and absolute local paths before writing local outbox files or forwarding to loopback daemons.
6. **40-Char Lowercase SHA Pinning:** Upstream GitHub peers must specify lowercase 40-character commit SHAs (`^[0-9a-f]{40}$`) and valid SPDX licenses.

## Reporting a Vulnerability
Please report suspected security issues privately via GitHub Security Advisories on the repository rather than opening a public issue. Include reproduction steps and affected version (`plugin.json`).
