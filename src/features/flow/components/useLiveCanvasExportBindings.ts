// @story 04.1, 05.1
// @implements AC-03, AC-04, AC-06, AC-09
import { useCallback, useMemo } from "react";
import { useTranslation } from "../../../hooks/useTranslation";
import { parseTurnManifestFiles } from "../../snapshots/utils/snapshot-engine";
import { SAFE_RELATIVE_INSTALL_ACTION_REGEX } from "../../../lib/validations/split-export";
import { buildPresentationExportHtml, useRawPreviewHtml } from "../hooks/usePreviewFixtureHtml";
import { resolveScreenPreviewData, type SlidePhaseItem } from "./companion-canvas-data";
import type { CompanionCanvasTabProps } from "./companionCanvasTypes";
import type { useCompanionWorkspaceShell } from "./useCompanionWorkspaceShell";

const MIN_SUBSTANTIAL_HTML_LENGTH = 500;

function buildSafePluginInstallUrl(installAction: string, projectId?: string): string {
  const safePath = SAFE_RELATIVE_INSTALL_ACTION_REGEX.test(installAction) ? installAction : "/plugins";
  if (!projectId) return safePath;
  const u = new URL(safePath, "http://127.0.0.1");
  u.searchParams.set("projectId", projectId);
  return `${u.pathname}${u.search}`;
}

function resolveCustomHtmlForTarget(
  customHtmlByTarget: Record<string, string>,
  activeTabId: string,
  targetKey: string,
  htmlCodeText: string
): string {
  const direct = customHtmlByTarget[targetKey]?.trim();
  if (direct) return direct;
  const entries = Object.entries(customHtmlByTarget).filter(([, v]) => Boolean(v?.trim()));
  const sameTabMatch = entries.find(([k, v]) => k.startsWith(`${activeTabId}::`) && v.trim().length > MIN_SUBSTANTIAL_HTML_LENGTH);
  if (sameTabMatch) return sameTabMatch[1].trim();
  const anyGenerated = entries.find(([, v]) => v.trim().length > MIN_SUBSTANTIAL_HTML_LENGTH) ?? entries[0];
  return anyGenerated ? anyGenerated[1].trim() : htmlCodeText.trim();
}

function useExportBundleHtml(opts: {
  isSlideLens: boolean;
  livePreviewHtml: string;
  slides: SlidePhaseItem[];
  activeSlideId?: string;
  activeTabId: string;
  effectiveCustomHtml?: string;
  customHtmlByTarget: Record<string, string>;
}): string {
  const { t, locale } = useTranslation();
  const { isSlideLens, livePreviewHtml, slides, activeSlideId, activeTabId, effectiveCustomHtml, customHtmlByTarget } = opts;
  return useMemo(() => {
    if (!isSlideLens) return livePreviewHtml;
    const customHtmlBySlideId: Record<string, string> = {};
    for (const slide of slides) {
      const slideHtml = customHtmlByTarget[`${activeTabId}::slide-cms::${slide.id}`];
      if (slideHtml) customHtmlBySlideId[slide.id] = slideHtml;
    }
    const multiSlideHtml = buildPresentationExportHtml({
      slides, activeSlideId, activeCustomHtml: effectiveCustomHtml, customHtmlBySlideId,
      labels: {
        lang: locale,
        kpi1Label: t("canvas.previewKpiLimitLabel", "Key Metric"),
        kpi2Label: t("canvas.previewKpiSecurityLabel", "Status"),
        kpi3Label: t("canvas.previewKpiLatencyLabel", "Response Time"),
      },
    });
    return multiSlideHtml || livePreviewHtml;
  }, [activeSlideId, activeTabId, customHtmlByTarget, effectiveCustomHtml, isSlideLens, livePreviewHtml, locale, slides, t]);
}

export function useLiveCanvasExportBindings(
  props: CompanionCanvasTabProps,
  s: ReturnType<typeof useCompanionWorkspaceShell>
) {
  const isSlideLens = s.effectiveInspectorFormat === "slide-cms";
  const activeSlide = s.vp.slides[s.vp.activeSlideIndex];
  const selectedNode = (props.nodes ?? []).find((n) => n.id === props.selectedNodeId) ?? null;
  const activeScreenData = useMemo(() => resolveScreenPreviewData(selectedNode, props.selectedNodeId), [props.selectedNodeId, selectedNode]);
  const targetKey = isSlideLens ? `${s.nav.activeTab.id}::slide-cms::${activeSlide?.id ?? "slide-0"}` : `${s.nav.activeTab.id}::userflow::${props.selectedNodeId ?? "default"}::screen`;
  const resolvedCustomHtml = useMemo(
    () => resolveCustomHtmlForTarget(s.vp.customHtmlByTarget, s.nav.activeTab.id, targetKey, s.vp.htmlCodeText),
    [s.nav.activeTab.id, s.vp.customHtmlByTarget, s.vp.htmlCodeText, targetKey]
  );
  const effectiveCustomHtml = s.isHistoricalReadOnly
    ? parseTurnManifestFiles(s.historicalPreviewTurn?.manifestJson ?? "").find((f) => f.path.endsWith(".html"))?.content
    : resolvedCustomHtml;
  const livePreviewHtml = useRawPreviewHtml({ structureLens: isSlideLens ? "slide-cms" : "userflow", activeSlide, activeScreenData }, s.vp.activeSubState, effectiveCustomHtml);
  const exportBundleHtml = useExportBundleHtml({ isSlideLens, livePreviewHtml, slides: s.vp.slides, activeSlideId: activeSlide?.id, activeTabId: s.nav.activeTab.id, effectiveCustomHtml, customHtmlByTarget: s.vp.customHtmlByTarget });
  const resolvedProjectTitle = (
    [props.projectTitle, isSlideLens ? activeSlide?.headline : selectedNode?.title, s.nav.activeTab.title, "Cowok Project"].find((v) => Boolean(v?.trim())) ??
    "Cowok Project"
  ).trim();
  const handleNavigatePluginInstall = useCallback((installAction: string) => {
    const navigate = props.onNavigatePluginInstall ?? ((action: string) => window.location.assign(buildSafePluginInstallUrl(action, props.projectId)));
    navigate(installAction);
  }, [props.onNavigatePluginInstall, props.projectId]);
  return { livePreviewHtml, exportBundleHtml, resolvedProjectTitle, handleNavigatePluginInstall };
}
