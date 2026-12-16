// @implements Pure Deterministic 9-Spec 4-Stage Lifecycle Router & Soft-Gate Readiness Card
import React, { useCallback, useEffect, useState } from "react";
import { getProjectLifecycleStatus } from "../../../api/deliverables";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "../../../hooks/useTranslation";
import type {
  DeliverableKind,
  LifecycleStageId,
  LifecycleStageStatus,
  LifecycleStatusResponse,
} from "../../../lib/validations/deliverables";
import { useProjectLifecycleContext, type ProjectLifecycleContextValue } from "./ProjectLifecycleContext";
import { DesignSystemExplorer } from "./DesignSystemExplorer";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ICON_SM = 12;
const ICON_XS = 11;
const ICON_STROKE = 1.85;
const SEMIBOLD = 600;
const STYLE_SPEC_COUNT = 3;
const POLISH_APP_SPEC_COUNT = 3;
const STAGE_VERIFY_NUM = 4;
const STAGE_DESC_LINE_HEIGHT = 1.4;

function buildFallbackLifecycle(
  projectId: string,
  capsuleId: string | undefined,
  kind: DeliverableKind,
): LifecycleStatusResponse {
  const s3Specs =
    kind === "app"
      ? ["SURFACE_SPECS.md", "DATA_CONTRACT.md", "CRAFT_AND_INTERACTION.md"]
      : ["SURFACE_SPECS.md", "CRAFT_AND_INTERACTION.md"];
  const stages: LifecycleStageStatus[] = [
    { stageId: "sketch", tierScope: "tier1+tier2", status: "empty", presentCount: 0, requiredCount: 2, presentSpecs: [], missingSpecs: ["PROJECT_CONTEXT.md", "BLUEPRINT.md"], canProceed: false, inheritedFromProject: false },
    { stageId: "style", tierScope: "tier1", status: "empty", presentCount: 0, requiredCount: STYLE_SPEC_COUNT, presentSpecs: [], missingSpecs: ["BRAND_IDENTITY.md", "DESIGN_TOKENS.md", "PATTERN_LIBRARY.md"], canProceed: false, inheritedFromProject: false },
    { stageId: "polish", tierScope: "tier2", status: "empty", presentCount: 0, requiredCount: s3Specs.length, presentSpecs: [], missingSpecs: s3Specs, canProceed: false, inheritedFromProject: false },
    { stageId: "verify", tierScope: "tier2", status: "empty", presentCount: 0, requiredCount: 1, presentSpecs: [], missingSpecs: ["QA_AND_BINDING.md"], canProceed: false, inheritedFromProject: false },
  ];
  return {
    projectId: projectId || "local",
    capsuleId: capsuleId ?? null,
    kind,
    activeStage: "sketch",
    totalPresent: 0,
    totalRequired: stages.reduce((acc, s) => acc + s.requiredCount, 0),
    qcPassed: false,
    stages,
  };
}

const STAGE_META: Readonly<Record<LifecycleStageId, { num: number; titleKey: string; titleFallback: string; descKey: string; descFallback: string }>> = {
  sketch: { num: 1, titleKey: "lifecycle.stage1Title", titleFallback: "1. Phác thảo", descKey: "lifecycle.stage1Desc", descFallback: "Khung luồng màn hình & ngữ cảnh dự án (Sketch Note)" },
  style: { num: 2, titleKey: "lifecycle.stage2Title", titleFallback: "2. Phong cách", descKey: "lifecycle.stage2Desc", descFallback: "Nhận diện thương hiệu, bảng màu & bộ thành phần" },
  polish: { num: POLISH_APP_SPEC_COUNT, titleKey: "lifecycle.stage3Title", titleFallback: "3. Hoàn thiện", descKey: "lifecycle.stage3Desc", descFallback: "Chi tiết màn hình, hợp đồng dữ liệu & tương tác" },
  verify: { num: STAGE_VERIFY_NUM, titleKey: "lifecycle.stage4Title", titleFallback: "4. Kiểm định", descKey: "lifecycle.stage4Desc", descFallback: "Kiểm định QC, đối chiếu spec & duyệt bản v1" },
};

function badgeColorsForStatus(status: LifecycleStageStatus["status"]): { bg: string; color: string; border: string } {
  if (status === "done") return { bg: "var(--state-success-soft, var(--bg-selected))", color: "var(--state-success)", border: "var(--state-success)" };
  if (status === "partial") return { bg: "var(--state-warning-soft, var(--bg-elevated))", color: "var(--state-warning)", border: "var(--state-warning)" };
  return { bg: "var(--bg-workspace)", color: "var(--text-muted)", border: "var(--border-subtle)" };
}

const StageActionBtn: React.FC<{
  testId: string;
  icon: string;
  label: string;
  primary?: boolean;
  onClick: () => void;
}> = ({ testId, icon, label, primary, onClick }) => (
  <button
    type="button"
    data-testid={testId}
    onClick={onClick}
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: "5px",
      height: "26px",
      padding: "0 9px",
      borderRadius: "var(--radius-xs)",
      border: primary ? "1px solid var(--action-primary)" : "1px solid var(--border-default)",
      backgroundColor: primary ? "var(--action-primary)" : "var(--bg-workspace)",
      color: primary ? "var(--action-primary-fg)" : "var(--text-primary)",
      fontSize: "11px",
      fontWeight: SEMIBOLD,
      cursor: "pointer",
    }}
  >
    <BrandIcon name={icon} size={ICON_XS} strokeWidth={ICON_STROKE} color="currentColor" />
    <span>{label}</span>
  </button>
);

const StageMissingSpecsBanner: React.FC<{
  activeStage: LifecycleStageId;
  missing: string[];
  onAskAgentFill: (stageId: LifecycleStageId, missing: string[]) => void;
}> = ({ activeStage, missing, onAskAgentFill }) => {
  const { t } = useTranslation();
  if (missing.length === 0) return null;
  return (
    <div
      data-testid="lifecycle-missing-specs-banner"
      style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", flexWrap: "wrap", padding: "6px 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)", fontSize: "10.5px", color: "var(--text-secondary)" }}
    >
      <span>{`${t("lifecycle.missingPrefix", "Thiếu")}: ${missing.join(", ")}`}</span>
      <button
        type="button"
        data-testid="lifecycle-fill-missing-btn"
        onClick={() => onAskAgentFill(activeStage, missing)}
        style={{ height: "22px", padding: "0 7px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-selected)", color: "var(--action-primary)", fontSize: "10px", fontWeight: SEMIBOLD, cursor: "pointer" }}
      >
        {t("lifecycle.askAgentFillMissing", "Nhờ Agent bổ sung")}
      </button>
    </div>
  );
};

const ActiveStyleStageBody: React.FC<{
  ctx: ProjectLifecycleContextValue | null;
  recommendedSlugs?: string[];
}> = ({ ctx, recommendedSlugs }) => {
  const { t } = useTranslation();
  return (
    <>
      <DesignSystemExplorer
        projectId={ctx?.projectId ?? ""}
        recommendedSlugs={recommendedSlugs}
        selectedShowcaseSlug={ctx?.activeShowcaseEntry?.slug ?? null}
        compareSlugs={(ctx?.compareShowcaseEntries ?? []).map((e) => e.slug)}
        onSelectShowcaseEntry={ctx?.onSelectShowcaseEntry}
        onToggleCompareEntry={ctx?.onToggleCompareEntry}
        onClearCompareEntries={ctx?.onClearCompareEntries}
        onPreviewTokens={ctx?.onPreviewDesignSystemTokens}
        onQuoteToChat={ctx?.onQuoteToChat}
      />
      <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
        <StageActionBtn testId="lifecycle-open-brand-btn" icon="sparkles" label={t("lifecycle.openBrandStudio", "Studio Thương hiệu")} primary onClick={() => ctx?.onOpenBrandStudio()} />
        <StageActionBtn testId="lifecycle-open-gallery-btn" icon="data-grid" label={t("lifecycle.openComponentGallery", "Thư viện Component")} onClick={() => ctx?.onOpenComponentGallery()} />
      </div>
    </>
  );
};

const ActiveStageBodyActions: React.FC<{
  activeStage: LifecycleStageId;
  ctx: ProjectLifecycleContextValue | null;
  recommendedSlugs?: string[];
  onSwitchToolLens?: (lens: "userflow" | "slide-cms") => void;
}> = ({ activeStage, ctx, recommendedSlugs, onSwitchToolLens }) => {
  const { t } = useTranslation();
  if (activeStage === "sketch") {
    return (
      <>
        <div style={{ fontSize: "10.5px", color: "var(--text-muted)" }}>
          {`${ctx?.flowClosureSummary.screenCount ?? 0} trang · ${ctx?.flowClosureSummary.popupCount ?? 0} popup · ${ctx?.flowClosureSummary.terminalLeafCount ?? 0} lá E2E`}
        </div>
        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
          <StageActionBtn testId="lifecycle-open-flow-btn" icon="workflow" label={t("lifecycle.openFlow", "Mở Luồng người dùng")} primary onClick={() => onSwitchToolLens?.("userflow")} />
          <StageActionBtn testId="lifecycle-open-specs-btn" icon="file-text" label={t("lifecycle.openSpecs", "Đặc tả & FE")} onClick={() => ctx?.onOpenHiddenSpecs()} />
        </div>
      </>
    );
  }
  if (activeStage === "style") {
    return <ActiveStyleStageBody ctx={ctx} recommendedSlugs={recommendedSlugs} />;
  }
  if (activeStage === "polish") {
    return (
      <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
        <StageActionBtn testId="lifecycle-open-edit-btn" icon="layers" label={t("lifecycle.openEdit", "Mở Biên tập trực quan")} primary onClick={() => onSwitchToolLens?.("slide-cms")} />
        {ctx?.onOpenTournament && <StageActionBtn testId="lifecycle-open-brainstorm-btn" icon="brainstorm" label={t("lifecycle.openBrainstorm", "Brainstorm")} onClick={() => ctx.onOpenTournament?.()} />}
        <StageActionBtn testId="lifecycle-open-prep-btn" icon="image-icon" label={t("lifecycle.openImageStudio", "Xử lý ảnh")} onClick={() => ctx?.onOpenPrepLab()} />
      </div>
    );
  }
  return (
    <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
      {ctx?.onOpenVisualQc && <StageActionBtn testId="lifecycle-run-qc-btn" icon="check" label={t("lifecycle.runQc", "Kiểm định QC")} primary onClick={() => ctx.onOpenVisualQc?.()} />}
      <StageActionBtn testId="lifecycle-approve-v1-btn" icon="check-circle" label={ctx?.cognitivePhase === "approved" ? t("lifecycle.approvedDone", "Đã duyệt v1") : t("lifecycle.approveV1", "Duyệt bản v1")} onClick={() => ctx?.onApproveV1()} />
      <StageActionBtn testId="lifecycle-verify-specs-btn" icon="file-text" label={t("lifecycle.openSpecs", "Đặc tả & FE")} onClick={() => ctx?.onOpenHiddenSpecs()} />
    </div>
  );
};

const ActiveStageDetailBox: React.FC<{
  activeStage: LifecycleStageId;
  stageData?: LifecycleStageStatus;
  ctx: ProjectLifecycleContextValue | null;
  recommendedSlugs?: string[];
  onSwitchToolLens?: (lens: "userflow" | "slide-cms") => void;
  onAskAgentFill: (stageId: LifecycleStageId, missing: string[]) => void;
}> = ({ activeStage, stageData, ctx, recommendedSlugs, onSwitchToolLens, onAskAgentFill }) => {
  const { t } = useTranslation();
  const missing = stageData?.missingSpecs ?? [];
  return (
    <div data-testid={`lifecycle-detail-${activeStage}`} style={{ display: "flex", flexDirection: "column", gap: "8px", padding: "10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)" }}>
      <div style={{ fontSize: "11.5px", fontWeight: SEMIBOLD, color: "var(--text-primary)" }}>{t(STAGE_META[activeStage].titleKey, STAGE_META[activeStage].titleFallback)}</div>
      <div style={{ fontSize: "11px", color: "var(--text-secondary)", lineHeight: STAGE_DESC_LINE_HEIGHT }}>{t(STAGE_META[activeStage].descKey, STAGE_META[activeStage].descFallback)}</div>
      <StageMissingSpecsBanner activeStage={activeStage} missing={missing} onAskAgentFill={onAskAgentFill} />
      <ActiveStageBodyActions activeStage={activeStage} ctx={ctx} recommendedSlugs={recommendedSlugs} onSwitchToolLens={onSwitchToolLens} />
    </div>
  );
};

function resolveStageStatusLabel(
  status: LifecycleStageStatus["status"],
  missingCount: number,
  t: (key: string, fallback: string, opts?: Record<string, unknown>) => string,
): string {
  if (status === "done") return t("lifecycle.statusDone", "Đủ");
  if (status === "partial") return t("lifecycle.statusPartial", "Thiếu {{count}}", { count: missingCount });
  return t("lifecycle.statusEmpty", "Chưa có");
}

const LifecycleStageCardItem: React.FC<{
  stage: LifecycleStageStatus;
  idx: number;
  isSelected: boolean;
  onSelect: (idx: number) => void;
}> = ({ stage, idx, isSelected, onSelect }) => {
  const { t } = useTranslation();
  const meta = STAGE_META[stage.stageId];
  const colors = badgeColorsForStatus(stage.status);
  const statusLabel = resolveStageStatusLabel(stage.status, stage.missingSpecs.length, t);
  return (
    <button
      type="button"
      data-testid={`lifecycle-stage-${stage.stageId}`}
      aria-pressed={isSelected}
      onClick={() => onSelect(idx)}
      style={{ width: "100%", minWidth: 0, textAlign: "left", padding: "6px 8px", borderRadius: "var(--radius-sm)", border: isSelected ? "1px solid var(--action-primary)" : "1px solid var(--border-subtle)", backgroundColor: isSelected ? "var(--bg-selected)" : "var(--bg-surface)", display: "flex", flexDirection: "column", gap: "3px", cursor: "pointer" }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "4px", minWidth: 0 }}>
        <span style={{ fontSize: "11px", fontWeight: SEMIBOLD, color: "var(--text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t(meta.titleKey, meta.titleFallback)}</span>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "3px", flexShrink: 0 }}>
          {stage.inheritedFromProject && <span data-testid={`lifecycle-inherited-${stage.stageId}`} style={{ fontSize: "9.5px", fontWeight: SEMIBOLD, padding: "1px 5px", borderRadius: "var(--radius-pill)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)", color: "var(--text-secondary)", whiteSpace: "nowrap" }}>{t("lifecycle.statusInherited", "Kế thừa")}</span>}
          <span data-testid={`lifecycle-status-badge-${stage.stageId}`} style={{ fontSize: "9.5px", fontWeight: SEMIBOLD, padding: "1px 5px", borderRadius: "var(--radius-pill)", border: `1px solid ${colors.border}`, backgroundColor: colors.bg, color: colors.color, whiteSpace: "nowrap" }}>{statusLabel}</span>
        </div>
      </div>
      {stage.missingSpecs.length > 0 && <div style={{ fontSize: "9.5px", color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}>{`${stage.presentCount}/${stage.requiredCount} · ${t("lifecycle.missingPrefix", "Thiếu")}: ${stage.missingSpecs.length}`}</div>}
    </button>
  );
};

const LifecycleGapPromptBanner: React.FC<{
  gapPrompt: { targetStage: LifecycleStageId; prevStage: LifecycleStageStatus };
  onAskAgent: () => void;
  onPreviewAnyway: () => void;
}> = ({ gapPrompt, onAskAgent, onPreviewAnyway }) => {
  const { t } = useTranslation();
  return (
    <div role="alert" data-testid="lifecycle-gap-card" style={{ padding: "10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--state-warning)", backgroundColor: "var(--state-warning-soft, var(--bg-elevated))", display: "flex", flexDirection: "column", gap: "6px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "11.5px", fontWeight: SEMIBOLD, color: "var(--text-primary)" }}>
        <BrandIcon name="shield-alert" size={ICON_SM} strokeWidth={ICON_STROKE} color="var(--state-warning)" />
        <span>{t("lifecycle.gapTitle", "Bước {{step}} chưa có spec nền", { step: STAGE_META[gapPrompt.prevStage.stageId].num })}</span>
      </div>
      <div style={{ fontSize: "11px", color: "var(--text-secondary)" }}>{t("lifecycle.gapBody", "Bạn có thể nhờ Agent tạo các tài liệu còn thiếu bên dưới hoặc xem trước tự do.")}</div>
      <div style={{ fontSize: "10.5px", fontFamily: "var(--font-mono)", color: "var(--text-primary)" }}>{gapPrompt.prevStage.missingSpecs.join(", ")}</div>
      <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginTop: "2px" }}>
        <StageActionBtn testId="lifecycle-gap-ask-agent-btn" icon="sparkles" label={t("lifecycle.askAgentCreate", "Nhờ Agent tạo ngay")} primary onClick={onAskAgent} />
        <StageActionBtn testId="lifecycle-gap-preview-anyway-btn" icon="eye" label={t("lifecycle.previewAnyway", "Vẫn xem trước")} onClick={onPreviewAnyway} />
      </div>
    </div>
  );
};

function useLifecyclePaneState(initialData?: LifecycleStatusResponse) {
  const ctx = useProjectLifecycleContext();
  const projectId = ctx?.projectId ?? "";
  const capsuleId = ctx?.capsuleId;
  const kind = ctx?.kind ?? "app";
  const [statusData, setStatusData] = useState<LifecycleStatusResponse>(() => initialData ?? buildFallbackLifecycle(projectId, capsuleId, kind));
  const [selectedStage, setSelectedStage] = useState<LifecycleStageId>(() => initialData?.activeStage ?? "sketch");
  const [gapPrompt, setGapPrompt] = useState<{ targetStage: LifecycleStageId; prevStage: LifecycleStageStatus } | null>(null);
  const [bypassedGapStages, setBypassedGapStages] = useState<Set<LifecycleStageId>>(() => new Set());

  const fetchStatus = useCallback(() => {
    if (initialData) return;
    if (!projectId || !UUID_RE.test(projectId)) { setStatusData(buildFallbackLifecycle(projectId, capsuleId, kind)); return; }
    void getProjectLifecycleStatus(projectId, { capsuleId, kind }).then((res) => setStatusData(res)).catch((err) => { console.warn("lifecycle status fetch failed", err); });
  }, [capsuleId, initialData, kind, projectId]);

  useEffect(() => {
    fetchStatus();
    if (typeof window === "undefined") return undefined;
    const onInvalidate = () => fetchStatus();
    window.addEventListener("cowok:project-state-invalidated", onInvalidate);
    return () => window.removeEventListener("cowok:project-state-invalidated", onInvalidate);
  }, [fetchStatus]);

  return { ctx, kind, statusData, selectedStage, setSelectedStage, gapPrompt, setGapPrompt, bypassedGapStages, setBypassedGapStages };
}

function useLifecycleStageNavigation(s: ReturnType<typeof useLifecyclePaneState>) {
  const { t } = useTranslation();
  const [recommendedSlugs, setRecommendedSlugs] = useState<string[]>([]);
  const applyStageToCanvas = useCallback((stageId: LifecycleStageId) => {
    s.setSelectedStage(stageId);
    s.setGapPrompt(null);
    if (stageId === "sketch") { s.ctx?.onChangeSkin("sketch-paper"); s.ctx?.onSelectPhase("sketch"); return; }
    if (stageId === "style") { s.ctx?.onChangeSkin("brand-color"); if (s.ctx?.onEnterStyleStage) s.ctx.onEnterStyleStage(); else s.ctx?.onSelectPhase("style"); return; }
    s.ctx?.onChangeSkin("brand-color");
    s.ctx?.onSelectPhase(stageId === "verify" && s.ctx?.cognitivePhase === "approved" ? "approved" : "polish");
  }, [s]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onOpenExplorer = (ev: Event) => {
      const detail = (ev as CustomEvent<{ recommendedSlugs?: string[] }>).detail;
      if (Array.isArray(detail?.recommendedSlugs)) setRecommendedSlugs(detail.recommendedSlugs);
      s.setBypassedGapStages((prev) => new Set(prev).add("style"));
      applyStageToCanvas("style");
    };
    window.addEventListener("cowok:open-design-system-explorer", onOpenExplorer);
    return () => window.removeEventListener("cowok:open-design-system-explorer", onOpenExplorer);
  }, [applyStageToCanvas, s]);

  const handleStageClick = (idx: number) => {
    const target = s.statusData.stages[idx];
    if (!target) return;
    if (idx > 0) {
      const prev = s.statusData.stages[idx - 1];
      if (prev && !prev.canProceed && !s.bypassedGapStages.has(target.stageId)) { s.setGapPrompt({ targetStage: target.stageId, prevStage: prev }); return; }
    }
    applyStageToCanvas(target.stageId);
  };

  const askAgentForSpecs = (stageId: LifecycleStageId, missingSpecs: string[]) => {
    const meta = STAGE_META[stageId];
    s.ctx?.onQuoteToChat?.(`[Quy trình · ${t(meta.titleKey, meta.titleFallback)}] Hãy hoàn thiện các spec còn thiếu cho ${s.kind}: ${missingSpecs.join(", ")}`);
  };

  return { recommendedSlugs, applyStageToCanvas, handleStageClick, askAgentForSpecs };
}

export const ProjectLifecyclePane: React.FC<{
  onSwitchToolLens?: (lens: "userflow" | "slide-cms") => void;
  initialData?: LifecycleStatusResponse;
}> = ({ onSwitchToolLens, initialData }) => {
  const { t } = useTranslation();
  const s = useLifecyclePaneState(initialData);
  const nav = useLifecycleStageNavigation(s);
  const activeStageObj = s.statusData.stages.find((st) => st.stageId === s.selectedStage) ?? s.statusData.stages[0];

  return (
    <div data-testid="project-lifecycle-pane" style={{ height: "100%", overflowY: "auto", padding: "10px", display: "flex", flexDirection: "column", gap: "8px", backgroundColor: "var(--bg-canvas)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", padding: "0 2px" }}>
        <span style={{ fontSize: "11px", fontWeight: SEMIBOLD, color: "var(--text-secondary)" }}>{t("lifecycle.overallLabel", "Tiến độ 9 Spec")}</span>
        <span data-testid="lifecycle-total-progress" style={{ fontSize: "11px", fontFamily: "var(--font-mono)", fontWeight: SEMIBOLD, color: "var(--action-primary)" }}>{`${s.statusData.totalPresent}/${s.statusData.totalRequired}`}</span>
      </div>
      <div data-testid="lifecycle-stages-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: "6px" }}>
        {s.statusData.stages.map((stage, idx) => <LifecycleStageCardItem key={stage.stageId} stage={stage} idx={idx} isSelected={s.selectedStage === stage.stageId} onSelect={nav.handleStageClick} />)}
      </div>
      {s.gapPrompt && (
        <LifecycleGapPromptBanner
          gapPrompt={s.gapPrompt}
          onAskAgent={() => { nav.askAgentForSpecs(s.gapPrompt!.prevStage.stageId, s.gapPrompt!.prevStage.missingSpecs); s.setGapPrompt(null); }}
          onPreviewAnyway={() => { s.setBypassedGapStages((prev) => new Set(prev).add(s.gapPrompt!.targetStage)); nav.applyStageToCanvas(s.gapPrompt!.targetStage); }}
        />
      )}
      <ActiveStageDetailBox activeStage={s.selectedStage} stageData={activeStageObj} ctx={s.ctx} recommendedSlugs={nav.recommendedSlugs} onSwitchToolLens={onSwitchToolLens} onAskAgentFill={nav.askAgentForSpecs} />
      <div style={{ fontSize: "10.5px", color: "var(--text-muted)", padding: "0 2px" }}>
        {s.ctx?.stageSkin === "sketch-paper" ? t("lifecycle.sketchModeActive", "Canvas đang ở chế độ Phác thảo (độc lập Night Mode)") : t("lifecycle.polishModeActive", "Canvas đang ở chế độ Giao diện hoàn thiện")}
      </div>
    </div>
  );
};
