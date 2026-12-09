// @story 04.1, 05.1
// @implements AC-03, AC-04, AC-06, AC-09
import { useCallback, useEffect, useMemo, useState } from "react";
import { apiDeliverables } from "../../../api/deliverables";
import type { DeliverableCapsuleDto } from "../../../lib/validations/deliverables";
import type { CanvasTabItem, CompanionCanvasTabProps } from "./companionCanvasTypes";
import type { useCompanionWorkspaceShell } from "./useCompanionWorkspaceShell";

const UUID_PREFIX_RE = /^[0-9a-f]{8}-/i;
const SLIDE_CODE_PAD = 2;

function findMatchingCapsule(capsules: DeliverableCapsuleDto[], tab: CanvasTabItem): DeliverableCapsuleDto | undefined {
  return capsules.find(
    (c) =>
      (tab.capsuleId && c.id === tab.capsuleId) ||
      (tab.deckId && c.deckId === tab.deckId) ||
      (tab.filePath && c.htmlRelpath === tab.filePath) ||
      c.htmlRelpath.endsWith(`/${tab.title}`) ||
      c.htmlRelpath === tab.title
  );
}

function useBlueprintRevisionFetch(projectId?: string, activeCapsuleId?: string) {
  const [blueprintRevByCapsule, setBlueprintRevByCapsule] = useState<Record<string, number>>({});
  const [blueprintLoadError, setBlueprintLoadError] = useState<string | null>(null);
  useEffect(() => {
    if (!projectId || !activeCapsuleId || !UUID_PREFIX_RE.test(projectId)) return;
    let cancelled = false;
    apiDeliverables
      .getDeliverableSpec(projectId, activeCapsuleId, "BLUEPRINT")
      .then((res) => { if (!cancelled) setBlueprintRevByCapsule((prev) => ({ ...prev, [activeCapsuleId]: res.spec.revision })); })
      .catch((err) => { if (!cancelled) setBlueprintLoadError(err instanceof Error ? err.message : "Failed to load blueprint"); });
    return () => { cancelled = true; };
  }, [activeCapsuleId, projectId]);
  return { blueprintRevByCapsule, setBlueprintRevByCapsule, blueprintLoadError };
}

export function useMatchedCapsuleAndBlueprint(
  props: CompanionCanvasTabProps,
  s: ReturnType<typeof useCompanionWorkspaceShell>
) {
  const matchedCapsule = useMemo(() => findMatchingCapsule(s.nav.capsules, s.nav.activeTab), [s.nav.activeTab, s.nav.capsules]);
  const activeCapsuleId = s.nav.activeTab.capsuleId ?? matchedCapsule?.id;
  const activeDeliverableKind: "app" | "website" | "deck" =
    matchedCapsule?.kind ?? s.nav.activeTab.deliverableKind ?? (s.effectiveInspectorFormat === "slide-cms" ? "deck" : "app");
  const activeBlueprintRelpath = s.nav.activeTab.blueprintRelpath ?? matchedCapsule?.blueprintRelpath;
  const { blueprintRevByCapsule, setBlueprintRevByCapsule, blueprintLoadError } = useBlueprintRevisionFetch(props.projectId, activeCapsuleId);
  const { onActiveCapsuleIdChange } = props;
  useEffect(() => {
    onActiveCapsuleIdChange?.(activeCapsuleId);
  }, [activeCapsuleId, onActiveCapsuleIdChange]);

  const handleOpenBlueprint = useCallback(() => {
    const tabTitle = s.nav.activeTab.title;
    const rows = s.effectiveInspectorFormat === "slide-cms"
      ? s.vp.slides.map((sl, i) => `## SLD-${String(i + 1).padStart(SLIDE_CODE_PAD, "0")}: ${sl.headline || sl.title}\n- ${sl.subtitle || ""}`)
      : (props.nodes ?? []).map((n) => `## ${n.screenKey}: ${n.title}\n- Route: \`${n.routePath || "/"}\``);
    const fallbackMd = [`# BLUEPRINT — ${tabTitle}`, "", `- **Path:** \`${activeBlueprintRelpath || ".cowok-design/deliverables/BLUEPRINT.md"}\``, ...rows].join("\n");
    const openTab = (md: string) => s.nav.openDeliverableBlueprintTab({ capsuleId: activeCapsuleId, title: tabTitle, blueprintRelpath: activeBlueprintRelpath, markdownContent: md });
    if (props.projectId && activeCapsuleId) {
      apiDeliverables.getDeliverableSpec(props.projectId, activeCapsuleId, "BLUEPRINT").then((res) => openTab(res.spec.contentMarkdown || fallbackMd)).catch(() => openTab(fallbackMd));
      return;
    }
    openTab(fallbackMd);
  }, [activeBlueprintRelpath, activeCapsuleId, props.nodes, props.projectId, s.effectiveInspectorFormat, s.nav, s.vp.slides]);

  return {
    activeCapsuleId, activeDeliverableKind,
    activeBlueprintRevision: activeCapsuleId ? (blueprintRevByCapsule[activeCapsuleId] ?? 1) : 1,
    hasActiveCapsule: Boolean(activeCapsuleId || activeBlueprintRelpath),
    blueprintLoadError, setBlueprintRevByCapsule, handleOpenBlueprint,
  };
}
