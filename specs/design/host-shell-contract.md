---
id: "spoke:host-shell-contract"
title: "Multi-Portal Host Shell Contract (app + superadmin)"
type: "spoke"
hub: "DESIGN.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:host-shell-contract]"
summary: "Authoritative router entries, shell wrappers, and compile-time isolation between app and superadmin portals"
applies_when: "Adding routes, modifying App.jsx, WorkbenchShell, or SuperAdminPortalApp"
tags: ["host-shell", "portals", "routing", "superadmin"]
links_to:
  - "[@hub:DESIGN]"
  - "[@hub:SECURITY]"
---
# Host Shell Contract (`[@spoke:host-shell-contract]`)

| Portal ID | Router Entry | Shell Wrapper | Routes | Build Guard |
| :--- | :--- | :--- | :--- | :--- |
| **`app`** | `src/App.jsx` | `WorkbenchShell` (`src/pages/workbench/WorkbenchShell.*`) | `/`, `/plugins`, `/settings`, `/presenter/:deckId` | Always included |
| **`superadmin`** | `src/portals/superadmin/SuperAdminPortalApp.tsx` | `SuperAdminShell` | `/admin/*` | `import.meta.env.VITE_ENABLE_CLOUD_ADMIN === "true"` (lazy-loaded & stripped in public builds) |

- Global theme/font-size/density sync listens to `cowok:settings-changed` and `storage` events in `src/App.jsx`.
- Presenter console renders standalone at `/presenter/:deckId` via `PresenterConsoleWindow`.
- Settings workspace renders as a dedicated full-tab page at `/settings` (`SettingsWorkspacePage` + `SettingsStudioPanes.tsx`).
