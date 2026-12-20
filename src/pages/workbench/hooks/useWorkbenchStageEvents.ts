// @story 17.11
// @implements AC-08 (Stage Brand & UI Events Bridge Hook extracted for modular WMC compliance)
import { useCallback, useEffect, useRef, useState } from "react";
import { useBrandStudioController } from "../../../features/brand-studio";
import type { useSketchPolishController } from "../../../features/sketch-polish";

export function resolveDeliverableKind(activeTabId: string): "app" | "website" | "deck" {
  if (activeTabId.includes("slide") || activeTabId.includes("deck")) return "deck";
  if (activeTabId.includes("site") || activeTabId.includes("web")) return "website";
  return "app";
}

export function useStageBrandController(opts: {
  projectId: string;
  sessionId?: string;
  screenId: string;
  portalKey?: string;
  locale: string;
  polish: ReturnType<typeof useSketchPolishController>;
  onAddQuoteChip?: (text: string) => void;
}) {
  const [appliedBrandStage, setAppliedBrandStage] = useState<{
    proposalId: string;
    modeId: string;
    cssVars: Record<string, string>;
  } | null>(null);
  useEffect(() => {
    setAppliedBrandStage(null);
  }, [opts.projectId, opts.sessionId]);
  const brandStudio = useBrandStudioController({
    projectId: opts.projectId,
    screenId: opts.screenId,
    portalKey: opts.portalKey,
    locale: opts.locale,
    initialThemeModes: opts.polish.themeModes,
    onApplyBrandTokens: (proposal, activeModeId) => {
      const mode = proposal.themeModes.find((m) => m.modeId === activeModeId) ?? proposal.themeModes[0];
      const cssVars: Record<string, string> = {
        ...(mode?.tokens ?? {}),
        "--font-heading": proposal.fontPairing.heading,
        "--font-body": proposal.fontPairing.body,
        "--font-mono": proposal.fontPairing.mono,
      };
      setAppliedBrandStage({ proposalId: proposal.id, modeId: activeModeId, cssVars });
      opts.polish.handleChangeSkin("brand-color", cssVars);
    },
    onSyncToMainChat: (summaryText) => {
      opts.onAddQuoteChip?.(summaryText);
    },
  });
  const applyPreviewTokens = useCallback(
    (cssVars: Record<string, string>, label: string) => {
      setAppliedBrandStage({ proposalId: label, modeId: "design-system", cssVars });
      opts.polish.handleChangeSkin("brand-color", cssVars);
    },
    [opts.polish],
  );
  return { appliedBrandStage, brandStudio, applyPreviewTokens };
}

const INVALIDATION_EVENT_KINDS = new Set([
  "DAG_SYNC", "DAG_UPDATED", "FLOW_UPDATED", "NAV_GRAPH_UPDATED", "SCREEN_UPDATED", "UX_PATTERNS_UPDATED", "UX_PATTERNS_LOCKED",
]);
const TOURNAMENT_EVENT_KINDS = new Set(["TOURNAMENT_OPEN", "OPEN_TOURNAMENT", "TOURNAMENT_LAUNCHED", "LAUNCH_TOURNAMENT"]);

export function handleSingleWorkbenchUiEvent(opts: {
  kind: string;
  projectId: string;
  brandStudio: ReturnType<typeof useBrandStudioController>;
  slugs?: string[];
  onOpenTournament?: () => void;
}): void {
  const { kind, projectId, brandStudio, slugs, onOpenTournament } = opts;
  if (INVALIDATION_EVENT_KINDS.has(kind)) { window.dispatchEvent(new CustomEvent("cowok:project-state-invalidated", { detail: { projectId, kind } })); return; }
  if (TOURNAMENT_EVENT_KINDS.has(kind)) { onOpenTournament?.(); return; }
  if (kind === "UX_PATTERNS_OPEN") { window.dispatchEvent(new CustomEvent("cowok:open-ux-pattern-lock")); return; }
  if (kind === "SPECS_UPDATED") { window.dispatchEvent(new CustomEvent("cowok:specs-updated", { detail: { projectId } })); return; }
  if (kind === "SPECS_OPEN") { window.dispatchEvent(new CustomEvent("cowok:open-hidden-specs")); return; }
  if (kind === "BRAND_STUDIO_OPEN") { brandStudio.openStudio(); return; }
  if (kind === "OPEN_DESIGN_SYSTEM_EXPLORER") {
    window.dispatchEvent(new CustomEvent("cowok:open-lifecycle-tab"));
    window.dispatchEvent(new CustomEvent("cowok:open-design-system-explorer", { detail: { recommendedSlugs: slugs ?? [] } }));
  }
}

export function useWorkbenchUiEventsBridge(
  projectId: string,
  brandStudio: ReturnType<typeof useBrandStudioController>,
  onOpenTournament?: () => void,
  onOpenComponentGallery?: () => void,
  sessionId?: string,
) {
  const bridgeRef = useRef({
    brandStudio,
    onOpenTournament,
    onOpenComponentGallery,
  });
  bridgeRef.current = {
    brandStudio,
    onOpenTournament,
    onOpenComponentGallery,
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onUiEvents = (ev: Event) => {
      const detail = (ev as CustomEvent<{ projectId?: string; sessionId?: string; uiEvents?: Array<{ type?: string; action?: string; kind?: unknown; slugs?: string[] }> }>).detail;
      if (detail?.projectId && detail.projectId !== projectId) return;
      if (sessionId && detail?.sessionId !== sessionId) return;
      for (const item of detail?.uiEvents ?? []) {
        const kind = String(item.type ?? item.kind ?? item.action ?? "").toUpperCase().replace(/-/g, "_");
        handleSingleWorkbenchUiEvent({
          kind,
          projectId,
          brandStudio: bridgeRef.current.brandStudio,
          slugs: item.slugs,
          onOpenTournament: bridgeRef.current.onOpenTournament,
        });
      }
    };
    const onOpenBrandStudio = () => bridgeRef.current.brandStudio.openStudio();
    const onOpenGallery = () => bridgeRef.current.onOpenComponentGallery?.();
    const onKeyDown = (ev: KeyboardEvent) => {
      if ((ev.metaKey || ev.ctrlKey) && ev.shiftKey && ev.key.toLowerCase() === "u") {
        ev.preventDefault();
        bridgeRef.current.onOpenComponentGallery?.();
      }
    };
    window.addEventListener("cowok:ui-events", onUiEvents);
    window.addEventListener("cowok:open-brand-studio", onOpenBrandStudio);
    window.addEventListener("cowok:open-components-gallery", onOpenGallery);
    window.addEventListener("cowok:open-ux-pattern-lock", onOpenGallery);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("cowok:ui-events", onUiEvents);
      window.removeEventListener("cowok:open-brand-studio", onOpenBrandStudio);
      window.removeEventListener("cowok:open-components-gallery", onOpenGallery);
      window.removeEventListener("cowok:open-ux-pattern-lock", onOpenGallery);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [projectId, sessionId]);
}
