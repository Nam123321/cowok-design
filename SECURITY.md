# Security Policy

## Supported Versions

Security updates are maintained for the active `1.x` release line of `cowok-design` and `design-craft`.

---

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues.

1. Use GitHub Private Vulnerability Reporting (**Security** tab -> **Report a vulnerability**) on the repository, or contact the maintainers directly through the security advisory channel.
2. Include a clear description of the issue, reproduction steps, affected crate/module or MCP tool, and any suggested remediation.
3. We acknowledge receipt within **72 hours** and aim to publish a verified fix or mitigation advisory promptly.

---

## Core Security Architecture & Guarantees

`cowok-design` enforces defense-in-depth across its Rust daemon, browser sandbox, and plugin ecosystem:

1. **Zero-Trust Path Jail (`O_NOFOLLOW`):**
   - All workspace file reads and writes inside the Rust daemon and `design-craft` MCP server enforce strict canonical root confinement, rejecting directory traversal (`..`), backslash/UNC/drive escapes, shell metacharacters, and symlink/dangling-symlink escapes.
2. **Offline-First & Strict Preview CSP:**
   - The Live HTML Preview Sandbox runs isolated with strict Content-Security-Policy controls; network egress is disabled by default (`connect-src 'none'`).
3. **Air-Gap & Zero-PII Guarantees:**
   - Setting `COWOK_AIRGAPPED=1` or `COWOK_TELEMETRY=0` hard-locks the daemon into `local_only` mode with zero outbound telemetry.
   - All diagnostic and support exports pass through deterministic secret/path scrubbing (`telemetry_pii.rs` / `feedback-scrubber.mjs`) to strip API keys, JWTs, bearer tokens, and local home directory paths before persistence.
4. **4-Gate Plugin RBAC (`CapabilityEnforcer`) & Strict 40-Char Commit SHA Pinning:**
   - Every plugin, skill, slash command, MCP tool, and external CLI peer invocation passes `NotQuarantined ∩ LicenseTier ∩ WorkspaceRBAC ∩ CapabilityLease` (fail-closed `403 CAPABILITY_FORBIDDEN`).
   - External GitHub repository pins require exact 40-character lowercase hexadecimal Git commit SHAs (`^[0-9a-f]{40}$`); mutable tags and uppercase hex are rejected fail-closed.
5. **Compile-Time SuperAdmin Plane 2 Stripping:**
   - Public client releases build with `VITE_ENABLE_CLOUD_ADMIN=false` and Cargo default features (`cloud-control-plane` disabled).
   - CI enforces `node scripts/verify-release-no-superadmin.mjs --check-binary` to guarantee zero SuperAdmin UI symbols or admin route literals exist in `dist/` or release binaries.
