---
id: "spoke:infra-and-ports"
title: "Infrastructure, Owned Ports & Prohibited Port Isolation"
type: "spoke"
hub: "SECURITY_AND_OPS.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:infra-and-ports]"
summary: "Assigned cowok infrastructure ports, strictly prohibited host ports, and public release hygiene rules"
applies_when: "Binding servers, configuring Docker/Redis/FalkorDB, or writing SSRF port blocklists"
tags: ["infra", "ports", "ssrf", "isolation"]
links_to:
  - "[@hub:SECURITY]"
---
# Infrastructure & Port Isolation (`[@spoke:infra-and-ports]`)

## 1. Owned Infrastructure Ports (`iwish.config.yaml`)
| Service | Bind Address & Port |
| :--- | :--- |
| `cowok-falkordb` | `127.0.0.1:6380` |
| `cowok-redis-queue` | `127.0.0.1:6381` |
| `cowok-redis-vector` | `127.0.0.1:6382` |
| `cowok-redis-cache` | `127.0.0.1:6383` |

## 2. Prohibited Ports (Strictly Forbidden to Bind / Probe / SSRF-Fetch)
`3689`, `5000`, `6333`, `6334`, `6379`, `7000`, `8080`, `8788`, `11434`, `21184`, `37226`, `47921`, `54321`, `54322`, `54323`, `54324`.
*(In `STORY-19.1`, `cowok_web_research` additionally blocks `6380..6383`, `6390`, loopback, RFC1918 private, link-local, CGNAT, and IPv4-mapped IPv6 addresses.)*

## 3. Public Release Directory Exclusions
Dev-time harness directories (`.agent/`, `.agents/`, `.iwish/`, `_iwish-output/`, `.worktrees/`) remain excluded in `.gitignore` and carry zero tracked files in public release branches.
