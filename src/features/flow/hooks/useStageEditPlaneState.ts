// @story 17.2
// @implements AC-01, AC-05 (Stage Harmony, Project Sync & Quick Variations Overlay State)
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { apiMaterials } from "../../../api/materials";
import type {
  ComponentArchetype,
  ComponentVariationItem,
  ComponentVariationMode,
} from "../../../lib/validations/material-vault";
import type { useAppScreenCmsState } from "./useAppScreenCmsState";
import { useProjectSyncExecutionState, type SyncExecutionContext } from "./useProjectSyncExecutionState";
import type { VariationSelectionKey } from "../components/InlineQuickVariationsBar";

const MAX_OUTER_HTML_CHARS = 4000;

const OFFLINE_FALLBACK_VARIATIONS: readonly ComponentVariationItem[] = [
  { key: "A", label: "Crisp Border", rationale: "Clean semantic accent border with balanced elevation.", fxChannels: ["border_glow"], patchCssVars: { "--fx-ring-shadow": "0 0 0 1px var(--action-primary)" }, patchHtml: "", promptTerm: "glow-border" },
  { key: "B", label: "Soft Surface", rationale: "Subtle elevated surface for visual depth without clutter.", fxChannels: ["hover"], patchCssVars: { "--fx-elev-shadow": "var(--shadow-md)" }, patchHtml: "", promptTerm: "hover-lift" },
  { key: "C", label: "Editorial Glass", rationale: "Translucent backdrop sheen preserving contrast legibility.", fxChannels: ["border_glow"], patchCssVars: { "--cowok-glass-blur": "12px" }, patchHtml: "", promptTerm: "glass-refract" },
];

export function extractElementOuterHtmlByFfId(html: string | undefined, ffId: string): string {
  if (!html || !ffId || typeof DOMParser === "undefined") return "";
  try {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const candidates = doc.querySelectorAll("[data-ff-id]");
    for (let i = 0; i < candidates.length; i += 1) {
      const el = candidates[i];
      if (el?.getAttribute("data-ff-id") === ffId) {
        return el.outerHTML.slice(0, MAX_OUTER_HTML_CHARS);
      }
    }
    return "";
  } catch {
    return "";
  }
}

function useQuickVariationsOverlayState(latestRef: MutableRefObject<SyncExecutionContext & { activeHtml?: string }>) {
  const [qv, setQv] = useState<{ open: boolean; ffId: string; variants: ComponentVariationItem[]; selected: VariationSelectionKey; isLoading: boolean; fallbackMode?: "deterministic_offline_presets" }>({ open: false, ffId: "", variants: [], selected: "original", isLoading: false });
  const openQuickVariations = useCallback(async (ffId: string, mode: ComponentVariationMode = "layout", archetype: ComponentArchetype = "card") => {
    setQv({ open: true, ffId, variants: [], selected: "original", isLoading: true });
    const { projectId: pid, appCms: cms, activeHtml } = latestRef.current;
    const componentOuterHtml = extractElementOuterHtmlByFfId(activeHtml, ffId);
    try {
      const res = await apiMaterials.generateComponentVariations({ projectId: pid || "default-proj", screenId: cms.activeScreenKey, elementFfId: ffId, componentArchetype: archetype, componentOuterHtml, intent: "", mode });
      setQv({ open: true, ffId, variants: res.data.variants, selected: "original", isLoading: false, fallbackMode: res.data.fallbackMode });
    } catch {
      setQv({ open: true, ffId, variants: [...OFFLINE_FALLBACK_VARIATIONS], selected: "original", isLoading: false, fallbackMode: "deterministic_offline_presets" });
    }
  }, [latestRef]);
  return { qv, setQv, openQuickVariations };
}

export function useStageSyncAndVariationState(
  projectId: string | undefined,
  appCms: ReturnType<typeof useAppScreenCmsState>,
  onBaseSave: (opts?: { skipEditSnapshot?: boolean }) => Promise<void> | void,
  contextOpts?: {
    selectedElementFfId?: string;
    activeHtml?: string;
    activeDeliverableKind?: "app" | "website" | "deck";
    activeCapsuleId?: string;
  },
) {
  const [harmonyOpen, setHarmonyOpen] = useState(false);
  const latestRef = useRef({
    projectId,
    appCms,
    onBaseSave,
    selectedElementFfId: contextOpts?.selectedElementFfId,
    activeHtml: contextOpts?.activeHtml,
    activeDeliverableKind: contextOpts?.activeDeliverableKind,
    activeCapsuleId: contextOpts?.activeCapsuleId,
  });
  latestRef.current = {
    projectId,
    appCms,
    onBaseSave,
    selectedElementFfId: contextOpts?.selectedElementFfId,
    activeHtml: contextOpts?.activeHtml,
    activeDeliverableKind: contextOpts?.activeDeliverableKind,
    activeCapsuleId: contextOpts?.activeCapsuleId,
  };
  const qvState = useQuickVariationsOverlayState(latestRef);
  const syncState = useProjectSyncExecutionState(latestRef, setHarmonyOpen);

  useEffect(() => {
    const onSync = (ev: Event) => {
      const detail = (ev as CustomEvent<{ sourceFfId?: string }>).detail;
      void syncState.openSyncReview(detail?.sourceFfId);
    };
    const onQv = (ev: Event) => {
      const detail = (ev as CustomEvent<{ ffId?: string; mode?: ComponentVariationMode; archetype?: ComponentArchetype }>).detail;
      void qvState.openQuickVariations(detail?.ffId || "ff-selected", detail?.mode || "layout", detail?.archetype || "card");
    };
    window.addEventListener("cowok:open-project-sync", onSync);
    window.addEventListener("cowok:open-quick-variations", onQv);
    return () => { window.removeEventListener("cowok:open-project-sync", onSync); window.removeEventListener("cowok:open-quick-variations", onQv); };
  }, [qvState.openQuickVariations, syncState.openSyncReview]);

  return { harmonyOpen, setHarmonyOpen, ...syncState, ...qvState };
}
