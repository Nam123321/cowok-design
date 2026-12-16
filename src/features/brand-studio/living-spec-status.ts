// @story 05.6, 17.9
// @implements SSOT 4-State Living Spec Classifier & 2-Tier Descriptor Registry (4 Tier-1 + 5 Tier-2)
import type { HiddenSpecKey } from "../../lib/validations/cognitive-studio";
import type { DeliverableKind } from "../../lib/validations/deliverables";

export type LivingSpecStatus = "missing" | "generating" | "draft" | "confirmed";

export const TIER1_LIVING_SPECS: ReadonlyArray<{
  canonicalKey: string;
  legacyKey: HiddenSpecKey;
  filename: string;
}> = [
  { canonicalKey: "PROJECT_CONTEXT", legacyKey: "01_PRODUCT_BRIEF", filename: "PROJECT_CONTEXT.md" },
  { canonicalKey: "BRAND_IDENTITY", legacyKey: "02_BRAND_IDENTITY", filename: "BRAND_IDENTITY.md" },
  { canonicalKey: "DESIGN_TOKENS", legacyKey: "04_DESIGN_TOKENS", filename: "DESIGN_TOKENS.md" },
  { canonicalKey: "PATTERN_LIBRARY", legacyKey: "07_COMPONENT_REGISTRY", filename: "PATTERN_LIBRARY.md" },
];

export const TIER2_LIVING_SPECS: ReadonlyArray<{
  canonicalKey: string;
  legacyKey: HiddenSpecKey;
  filename: string;
  requiredForKinds: ReadonlyArray<DeliverableKind>;
}> = [
  { canonicalKey: "BLUEPRINT", legacyKey: "03_UX_FLOW", filename: "BLUEPRINT.md", requiredForKinds: ["app", "website", "deck"] },
  { canonicalKey: "SURFACE_SPECS", legacyKey: "05_SCREEN_SPECS", filename: "SURFACE_SPECS.md", requiredForKinds: ["app", "website", "deck"] },
  { canonicalKey: "DATA_CONTRACT", legacyKey: "06_DATA_CONTRACT", filename: "DATA_CONTRACT.md", requiredForKinds: ["app"] },
  { canonicalKey: "CRAFT_AND_INTERACTION", legacyKey: "08_INTERACTION_STATES", filename: "CRAFT_AND_INTERACTION.md", requiredForKinds: ["app", "website", "deck"] },
  { canonicalKey: "QA_AND_BINDING", legacyKey: "09_QA_ACCEPTANCE", filename: "QA_AND_BINDING.md", requiredForKinds: ["app", "website", "deck"] },
];

const SCAFFOLD_BOILERPLATE_RE =
  /(starter_fallback\s*=\s*true|Run Stage 2 Taste Discovery|Tài liệu đang trống|No content yet|Tournament Explorations Recorded:\s*0|^#?\s*0[1-9]\s*·)/im;
const CONFIRMED_MARKER_RE = /(\[CONFIRMED\]|status:\s*confirmed|Đã chốt)/i;

export function classifyLivingSpecStatus(
  doc: { revision?: number; contentMarkdown?: string; updatedAt?: number } | undefined | null,
  isGenerating = false
): LivingSpecStatus {
  if (isGenerating) return "generating";
  const md = doc?.contentMarkdown?.trim() ?? "";
  if (!doc || !md) return "missing";
  const rev = doc.revision ?? 0;
  if (rev === 0 && (doc.updatedAt === 0 || SCAFFOLD_BOILERPLATE_RE.test(md))) {
    return "missing";
  }
  if (rev >= 1 && CONFIRMED_MARKER_RE.test(md)) {
    return "confirmed";
  }
  return "draft";
}

export interface LivingSpecStatusPresentation {
  labelKey: string;
  defaultLabel: string;
  color: string;
  bg: string;
  border: string;
  dimmed: boolean;
}

export const LIVING_SPEC_STATUS_META: Readonly<Record<LivingSpecStatus, LivingSpecStatusPresentation>> = {
  missing: {
    labelKey: "specs.status.missing",
    defaultLabel: "Chưa tạo",
    color: "var(--text-muted)",
    bg: "var(--bg-subtle)",
    border: "var(--border-subtle)",
    dimmed: true,
  },
  generating: {
    labelKey: "specs.status.generating",
    defaultLabel: "Đang tạo",
    color: "var(--action-primary)",
    bg: "var(--bg-selected)",
    border: "var(--border-focus)",
    dimmed: false,
  },
  draft: {
    labelKey: "specs.status.draft",
    defaultLabel: "Bản nháp",
    color: "var(--text-secondary)",
    bg: "var(--bg-surface)",
    border: "var(--border-default)",
    dimmed: false,
  },
  confirmed: {
    labelKey: "specs.status.confirmed",
    defaultLabel: "Đã chốt",
    color: "var(--state-success)",
    bg: "var(--bg-surface)",
    border: "var(--state-success)",
    dimmed: false,
  },
};
