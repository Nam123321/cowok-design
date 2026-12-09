// @story 07.1, 17.3, 17.5
// @implements AC-01, AC-02, AC-03, AC-04 (Project Readiness Modal Facade)
import React, { useEffect, useState } from "react";
import { useTranslation } from "../../hooks/useTranslation";
import type { DeclaredDisplayMode, DesignExceptionWaiver, SpecQcRuleEvaluation } from "../../lib/validations/brand-assets";
import type { QcIssue, QcRunResponseData } from "../../lib/validations/visual-qc";
import { ReadinessFooterActions, ReadinessIssueList } from "./ReadinessIssueSections";
import {
  FlowCompletenessSection,
  ReadinessHeader,
  ReadinessMetricsGrid,
  SpecCompiledLayer2Section,
  UnverifiedBrowserBanner,
} from "./ReadinessSpecSections";
import {
  LAYER2_RULE_PREFIX,
  dispatchQcCommentToAgent,
  localizeSpecRuleMessage,
  resolveIssueCopy,
} from "./readiness-rule-copy";

const MODAL_Z_INDEX = 9999;

export interface ProjectReadinessModalProps {
  open: boolean;
  projectId?: string;
  runResult: QcRunResponseData | null;
  isRunning: boolean;
  onClose: () => void;
  onRunQc: () => void;
  onDeterministicFix: () => void;
  declaredModes?: DeclaredDisplayMode[];
  specRuleEvaluations?: SpecQcRuleEvaluation[];
  activeWaivers?: DesignExceptionWaiver[];
  onOpenAuditTrail?: (auditPath: string, waiverId?: string) => void;
}

function useEscapeClose(open: boolean, onClose: () => void): void {
  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);
}

/** Displays Layer 1 Runtime/FX QC (R01..R54) and Layer 2 Spec-Compiled checks inside a theme-safe dialog. */
export const ProjectReadinessModal: React.FC<ProjectReadinessModalProps> = (props) => {
  const { t } = useTranslation();
  const [addedCommentIds, setAddedCommentIds] = useState<Record<string, boolean>>({});
  useEscapeClose(props.open, props.onClose);
  useEffect(() => {
    if (!props.open) setAddedCommentIds({});
  }, [props.open, props.runResult?.qcRunId]);
  if (!props.open) return null;

  const allIssues = props.runResult?.issues ?? [];
  const layer1Issues = allIssues.filter((i) => !LAYER2_RULE_PREFIX.test(i.ruleId));
  const deterministicCount = allIssues.filter((i) => i.deterministicFixable).length;
  const activeWaivers = (props.activeWaivers ?? []).filter((w) => w.status === "ACTIVE");
  const resolvedProjectId = props.projectId ?? props.runResult?.projectId;

  const handleAddRuleComment = (rowKey: string, item: SpecQcRuleEvaluation) => {
    dispatchQcCommentToAgent({
      id: rowKey, ruleCode: item.ruleCode, title: `${item.modeId} · ${item.sourceSpecKey}`,
      detail: `${item.ruleCode} (${item.modeId}): ${localizeSpecRuleMessage(item, t)}`, projectId: resolvedProjectId,
    });
    setAddedCommentIds((prev) => ({ ...prev, [rowKey]: true }));
  };

  const handleAddIssueComment = (issue: QcIssue) => {
    const copy = resolveIssueCopy(issue.ruleId, t);
    dispatchQcCommentToAgent({
      id: issue.id, ruleCode: issue.ruleId, title: copy.title,
      detail: `${issue.ruleId}: ${copy.title}. ${copy.hint}`, targetFfId: issue.ffId || issue.targetNodeId || undefined, projectId: resolvedProjectId,
    });
    setAddedCommentIds((prev) => ({ ...prev, [`l1:${issue.id}`]: true }));
  };

  return (
    <div data-testid="project-readiness-backdrop" onClick={(e) => { if (e.target === e.currentTarget) props.onClose(); }} style={{ position: "fixed", inset: 0, zIndex: MODAL_Z_INDEX, backgroundColor: "var(--bg-overlay)", display: "flex", alignItems: "center", justifyContent: "center", padding: "16px" }}>
      <div role="dialog" aria-modal="true" aria-label={t("visualQc.readinessTitle", "Kiểm tra sẵn sàng dự án")} data-ff-id="project-readiness-panel" data-testid="project-readiness-panel" style={{ display: "flex", flexDirection: "column", gap: "12px", padding: "16px", borderRadius: "var(--radius-md)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)", maxWidth: "680px", width: "100%", maxHeight: "90vh", overflowY: "auto" }}>
        <ReadinessHeader onClose={props.onClose} />
        {props.runResult?.verdict === "UNVERIFIED_NO_BROWSER" && <UnverifiedBrowserBanner />}
        <ReadinessMetricsGrid runResult={props.runResult} specRuleEvaluations={props.specRuleEvaluations ?? []} />
        {props.runResult?.flowCompleteness && <FlowCompletenessSection report={props.runResult.flowCompleteness} />}
        <SpecCompiledLayer2Section declaredModes={props.declaredModes ?? []} evaluations={props.specRuleEvaluations ?? []} activeWaivers={activeWaivers} addedCommentIds={addedCommentIds} onAddRuleComment={handleAddRuleComment} onCloseModal={props.onClose} onOpenAuditTrail={props.onOpenAuditTrail} />
        <ReadinessIssueList hasRun={Boolean(props.runResult)} issues={layer1Issues} addedCommentIds={addedCommentIds} onAddIssueComment={handleAddIssueComment} onRunQc={props.onRunQc} onDeterministicFix={props.onDeterministicFix} />
        <ReadinessFooterActions isRunning={props.isRunning} deterministicCount={deterministicCount} onRunQc={props.onRunQc} onDeterministicFix={props.onDeterministicFix} />
      </div>
    </div>
  );
};
