---
name: hyperframes-peer
version: 1.0.0
description: Delegates HTML-to-video timeline rendering to the unforked hyperframes CLI peer with argv-only healthchecks and CSS/DOM storyboard fallback.
risk_tier: 2
tags: [hyperframes, video, cli-peer, storyboard, fallback]
---

# HyperFrames External CLI Peer (`EXTERNAL_CLI_PEER`)

## Governance Contract
1. **Unforked Upstream Peer:** `hyperframes` remains an external CLI peer pinned to version `0.4.0` — never vendor or clone upstream source code into the workspace.
2. **Argv-Only Healthcheck (`0` Shell Wrappers):** Probe availability strictly via direct argv execution (`hyperframes --version`), never via `sh -c`.
3. **Graceful CSS/DOM Fallback:** When the `hyperframes` binary is missing on the host machine, surface status `"hyperframes CLI missing — using CSS/DOM storyboard fallback"` and fall back to the local `motion-hyperframes` CSS/DOM storyboard scrubber.
4. **Air-Gapped Safety (`COWOK_AIRGAPPED=1`):** When `COWOK_AIRGAPPED=1`, block all remote CDN or GitHub lookups and operate purely with local storyboard assets.
