import {
  PortalSchema,
  type CanonicalSpecKey,
  type Portal,
  type TypographyContract,
} from "@cowok-design/shared-types";

export * from "@cowok-design/shared-types";

export const SHELL_VERSION = "0.1.0";

export interface PortalShellDescriptor {
  portal: Portal;
  label: string;
  requiresDarkChrome: boolean;
}

export const PORTAL_SHELL_DESCRIPTORS: Record<Portal, PortalShellDescriptor> = {
  super_admin: { portal: "super_admin", label: "Super Admin", requiresDarkChrome: true },
  tenant_admin: { portal: "tenant_admin", label: "Tenant Admin", requiresDarkChrome: true },
  sales_app: { portal: "sales_app", label: "Sales App", requiresDarkChrome: false },
  marketing_web: { portal: "marketing_web", label: "Marketing Web", requiresDarkChrome: false },
  developer_portal: { portal: "developer_portal", label: "Developer Portal", requiresDarkChrome: true },
  presentation_studio: { portal: "presentation_studio", label: "Presentation Studio", requiresDarkChrome: true },
};

export const ORDERED_CANONICAL_SPEC_KEYS: readonly CanonicalSpecKey[] = [
  "01_PRODUCT_BRIEF.md",
  "02_BRAND_IDENTITY.md",
  "03_UX_FLOW.md",
  "04_DESIGN_TOKENS.md",
  "05_SCREEN_SPECS.md",
  "06_DATA_CONTRACT.md",
  "07_COMPONENT_REGISTRY.md",
  "08_INTERACTION_STATES.md",
  "09_QA_ACCEPTANCE.md",
] as const;

export const SPEC_KEY_TITLES: Record<CanonicalSpecKey, string> = {
  "01_PRODUCT_BRIEF.md": "Product Brief",
  "02_BRAND_IDENTITY.md": "Brand Identity",
  "03_UX_FLOW.md": "UX Flow",
  "04_DESIGN_TOKENS.md": "Design Tokens",
  "05_SCREEN_SPECS.md": "Screen Specs",
  "06_DATA_CONTRACT.md": "Data Contract",
  "07_COMPONENT_REGISTRY.md": "Component Registry",
  "08_INTERACTION_STATES.md": "Interaction States",
  "09_QA_ACCEPTANCE.md": "QA Acceptance",
};

export const DEFAULT_SHELL_TYPOGRAPHY_CONTRACT: TypographyContract = {
  allowed_font_families: ["Inter", "JetBrains Mono"],
  allowed_font_weights: [400, 500, 600, 700],
  allowed_font_sizes: ["12px", "14px", "16px", "20px", "24px"],
  min_wcag_contrast: 4.5,
};

export function resolvePortalShellDescriptor(portal: unknown): PortalShellDescriptor {
  const parsed = PortalSchema.parse(portal);
  return PORTAL_SHELL_DESCRIPTORS[parsed];
}

export function listOrderedSpecKeys(): readonly CanonicalSpecKey[] {
  return ORDERED_CANONICAL_SPEC_KEYS;
}

export const SSOT_PORTAL_IDS = [
  "SuperAdmin",
  "TenantAdmin",
  "SalesApp",
  "MarketingWeb",
  "DeveloperPortal",
  "Presentation",
] as const;

export type SsotPortalId = (typeof SSOT_PORTAL_IDS)[number];

export const APP_SHELL_LOCK_SLOTS = [
  "TopBar",
  "LeftNav",
  "MainWorkspace",
  "RightInspector",
  "StatusBar",
  "GlobalToast",
] as const;

export type AppShellLockSlot = (typeof APP_SHELL_LOCK_SLOTS)[number];

export const SSOT_UI_PATTERN_REFERENCES = {
  lockPanel: "ProjectConstraintBadge [5.10]",
  patternDrawer: "RightDrawer [5.25]",
  exportToast: "Toast [5.12]",
} as const;
