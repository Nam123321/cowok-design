---
name: flow-state-completer
version: 2.1.0
description: Audits E2E flows for terminal leaf closure, popup overlay separation, >=4 core states, and recovery paths.
risk_tier: 2
---

# Flow State Completer

## Primary Goal
Guarantee that every product userflow is truly end-to-end complete: multi-page coverage with clickable transitions, explicit overlay/popup nodes, zero dead-end forward actions, and >= 4 baseline interactive states per view.

## Minimum Floor, Never Maximum Ceiling
1. **Terminal Leaf Closure (`lessons/04-e2e-flow-closure-and-overlays.md`):**
   - A flow only terminates on a leaf screen with **zero unlinked forward CTAs** — containing only `Close/Dismiss` or `Back` actions.
   - Any Popup, Modal, Dialog, or Drawer with choices or form inputs MUST be modeled as its own DAG node with explicit incoming, outgoing, and dismiss edges.
2. **State Matrix (`>= 4` Core + Domain States):**
   - Cover `default`, `loading`, `empty`, and `error` on every screen, proactively adding domain states (`permission-denied`, `payment-failed`, `session-expired`, `offline-queued`) whenever the business domain demands them.
3. **E2E Multi-Page Walkthrough Synthesis:**
   - Wire `data-cowok-nav` links cleanly between screen wireframes and generate multi-page verification tests (`flow.e2e.spec.ts`) covering both happy paths and failure recovery.
