# src/pages/settings — Scoped Operating Rules

Lazy-loaded rules for agents modifying Settings, Extensions, Plugins, MCP, or Tenant Observability UI.

1. **Canonical 7-Tab Shell + Horizontal Sub-Tabs (`DESIGN.md §5.5`):**
   - Keep sidebar top-level items fixed at the 7 canonical groups in `settings-nav-config.ts` (`general`, `ai`, `extensions`, `observability`, `privacy`, `license`, `support`).
   - Place secondary panels inside horizontal sub-tabs via `SettingsSubTabBar.tsx`; keep legacy URL normalization intact in `src/lib/validations/settings-workspace.ts`.
2. **Zero Workbench Chat Clutter:**
   - Never add telemetry/HUD pills or slide-over diagnostic drawers to `AgentChatPanel` or `AgentChatPanelRail`.
   - Route `/plugins` and `/settings?tab=telemetry` directly into `SettingsWorkspacePage`.
3. **Non-Tech Metric Guides & 9-Locale Parity:**
   - Attach `<MetricInfoPopover>` (`what`, `good`, `tip`) from `src/features/plugins/metric-guides.ts` to every user-facing KPI card.
   - Maintain 100% key parity across all 9 files in `src/i18n/locales/*.json` with non-English values distinct from English.
   - Use semantic CSS variables only (zero Tailwind `dark:` variants) and `<BrandIcon strokeWidth={1.85} />`.
4. **Clean Test Filenames (`R-META-LEAK-05`):**
   - Name tests under `src/**/__tests__/` by domain (never `story-XX-Y` or `epic-XX`; keep `// @story X.Y` in the header comment).
5. **Verification:**
   - `npx vitest run src/i18n/locales.test.ts src/pages/settings/__tests__/settings-workspace.test.tsx src/features/plugins/__tests__/tenant-harness-hud.test.tsx && node scripts/verify-harness-hygiene.mjs`
