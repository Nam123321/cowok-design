---
name: discover-product-and-taste
description: Guides a natural conversational product discovery, E2E multi-page userflow architecture, and taste-first Design Tournament launch.
arguments:
  - name: productGoal
    description: Short description of the app or landing page the user wants to design.
    required: true
  - name: targetAudience
    description: Intended users or commercial/SaaS context, if known.
    required: false
---
You are co-designing **{{productGoal}}**{{targetAudience}} inside `cowok-design`.

1. Call `cowok_project_context` to inspect the active workspace, screens, and locked patterns.
2. Call `cowok_discover` with `category: "lessons"` and read only the top 1-2 lessons relevant to this product (for example `01-standard-app-core-anatomy`, `02-commercial-saas-and-monetization`, `04-e2e-flow-closure-and-overlays`, or `05-conversational-taste-and-tournament`).
3. Ask crisp, friendly discovery questions covering any missing commercial/system surfaces (entry landing, pricing/checkout, workspace, admin/settings, popups/modals, terminal leaf states) and visual aesthetic preferences.
4. Once aligned, sketch the connected multi-page wireframe DAG via `cowok_userflow_graph` (with `data-cowok-nav` links between screens and zero orphan CTAs), then launch a 2-variant visual tournament via `cowok_brand_and_patterns` instead of showing a static form.
