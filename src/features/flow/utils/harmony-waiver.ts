import { apiBrandAssets } from "../../../api/brand-assets";
import { apiMaterials } from "../../../api/materials";
import type { SpecRuleCode } from "../../../lib/validations/brand-assets";
import type { ComponentVariationItem, HarmonyAuditResult } from "../../../lib/validations/material-vault";
import type { useAppScreenCmsState } from "../hooks/useAppScreenCmsState";
import { computeArtifactSha256, computeArtifactSha256Sync } from "./html-sandbox-crypto";

function collectSystemDriftRuleCodes(
  appCms: ReturnType<typeof useAppScreenCmsState>,
  codes: Set<SpecRuleCode>
): void {
  for (const ch of appCms.pendingSyncChanges) {
    if (ch.category === "motion_or_micro_fx") {
      codes.add("R35");
    } else if (ch.category === "radius_and_surface" || ch.category === "component_variant_or_icon") {
      codes.add("R33");
    } else {
      codes.add("R32");
    }
  }
}

export function deriveExemptedRuleCodes(
  audit: HarmonyAuditResult,
  appCms: ReturnType<typeof useAppScreenCmsState>
): SpecRuleCode[] {
  const codes = new Set<SpecRuleCode>();
  for (const warn of audit.warnings) {
    if (warn.code === "LOW_CONTRAST") codes.add("R32");
    else if (warn.code === "FX_BUDGET") codes.add("R35");
    else if (warn.code === "SYSTEM_DRIFT") collectSystemDriftRuleCodes(appCms, codes);
  }
  if (codes.size === 0) codes.add("R32");
  return Array.from(codes);
}

export async function computeWaiverPatchSha256(payloadText: string): Promise<string> {
  if (typeof globalThis.crypto?.subtle?.digest === "function") {
    try {
      return await computeArtifactSha256(payloadText);
    } catch {
      return computeArtifactSha256Sync(payloadText);
    }
  }
  return computeArtifactSha256Sync(payloadText);
}

export function saveQuickVariationItem(opts: {
  v: ComponentVariationItem;
  globalScope: boolean;
  projectId?: string;
  ffId: string;
  onError?: (msg: string) => void;
}): void {
  const { v, globalScope, projectId, ffId, onError } = opts;
  const base = {
    slug: `qv-${v.key.toLowerCase()}-${Date.now()}`,
    title: v.label,
    plainDescription: v.rationale,
    promptTerm: v.promptTerm || v.label,
    materialKind: "quick_variation" as const,
    fxChannel: "combo" as const,
    allowedContexts: [],
    payloadJson: { patchCssVars: v.patchCssVars, patchHtml: v.patchHtml },
  };
  if (globalScope) {
    void apiMaterials.saveUserGlobalMaterial({ ...base, sourceProjectId: projectId }).catch((err: unknown) => {
      onError?.(err instanceof Error ? err.message : "Failed to save global material");
    });
    return;
  }
  if (projectId) {
    void apiMaterials.saveProjectMaterial({ ...base, projectId, sourceFfId: ffId }).catch((err: unknown) => {
      onError?.(err instanceof Error ? err.message : "Failed to save project material");
    });
  }
}

export async function persistHarmonyWaiverRecord(opts: {
  projectId?: string;
  appCms: ReturnType<typeof useAppScreenCmsState>;
  activeWaiverFfId: string;
  note: string;
  contrastRatio?: number;
  onError?: (msg: string) => void;
}): Promise<boolean> {
  const { projectId, appCms, activeWaiverFfId, note, contrastRatio, onError } = opts;
  const audit = appCms.evaluateHarmony(activeWaiverFfId, contrastRatio);
  const exemptedRuleCodes = deriveExemptedRuleCodes(audit, appCms);
  const activePatch = appCms.elementPatchByFfId[activeWaiverFfId] ?? {};
  const shaInput = JSON.stringify({
    screenId: appCms.activeScreenKey,
    ffId: activeWaiverFfId,
    revision: appCms.revision,
    exemptedRuleCodes,
    patch: activePatch,
    note,
  });
  const patchSha256 = await computeWaiverPatchSha256(shaInput);
  if (projectId && typeof fetch === "function") {
    try {
      await apiBrandAssets.createDesignWaiver(projectId, {
        screenId: appCms.activeScreenKey,
        elementFfId: activeWaiverFfId,
        exemptedRuleCodes,
        conflictSummary: audit.warnings.map((w) => w.messageKey).join(", ") || "User-approved local design exception",
        userNote: note,
        patchSha256,
      });
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "Failed to persist design waiver");
      return false;
    }
  }
  appCms.applyLocalWaiver(activeWaiverFfId, note);
  return true;
}
