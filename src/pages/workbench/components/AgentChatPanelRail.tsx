// @story 04.1, 04.4
// @implements AC-02, AC-04 (Left-Open Chat Drawer Header, Collapsed Rail & Scope Chips)
import React from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";

export interface ScopeNodeChip {
  id: string;
  screenKey: string;
  title: string;
}

export interface ChatProposalControls {
  selectedNodeId?: string | null;
  selectedNodeKey?: string | null;
  proposalsCount: number;
  isDesignerTalkOpen: boolean;
  isDrawerOpen: boolean;
  onToggleDesignerTalk: () => void;
  onToggleDrawer: () => void;
}

const RAIL_ICON_SIZE = 14;
const CLOSE_ICON_SIZE = 10;
const STROKE_DEFAULT = 1.85;
const WEIGHT_BOLD = 700;
const COLLAPSED_RAIL_Z_INDEX = 4;

const CollapsedProposalRailActions: React.FC<{ proposalControls: ChatProposalControls }> = ({ proposalControls }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const talkLabel = `${t("proposals.suggestionLabel", "Gợi ý")} (T)`;
  const propLabel = `${t("proposals.proposalLabel", "Đề xuất")} (${formatNumber(proposalControls.proposalsCount)})`;
  const showTalk = proposalControls.isDesignerTalkOpen;
  const showProposals = proposalControls.proposalsCount > 0 || proposalControls.isDrawerOpen;
  if (!showTalk && !showProposals) return null;

  return (
    <>
      {showTalk && (
        <button type="button" data-testid="toggle-designer-talk-btn" aria-pressed={proposalControls.isDesignerTalkOpen} title={talkLabel} aria-label={talkLabel} onClick={proposalControls.onToggleDesignerTalk} style={{ width: "28px", height: "28px", padding: 0, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-selected)", color: "var(--text-primary)", cursor: "pointer" }}>
          <BrandIcon name="message-square" size={RAIL_ICON_SIZE} strokeWidth={STROKE_DEFAULT} color="currentColor" />
        </button>
      )}
      {showProposals && (
        <button type="button" data-testid="toggle-change-proposal-drawer-btn" aria-pressed={proposalControls.isDrawerOpen} title={propLabel} aria-label={propLabel} onClick={proposalControls.onToggleDrawer} style={{ position: "relative", width: "28px", height: "28px", padding: 0, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: "var(--radius-xs)", border: proposalControls.isDrawerOpen ? "1px solid var(--action-primary)" : "1px solid var(--border-subtle)", backgroundColor: proposalControls.isDrawerOpen ? "var(--bg-selected)" : "var(--bg-surface)", color: proposalControls.isDrawerOpen ? "var(--text-primary)" : "var(--text-secondary)", cursor: "pointer" }}>
          <BrandIcon name="layers" size={RAIL_ICON_SIZE} strokeWidth={STROKE_DEFAULT} color="currentColor" />
          <span style={{ position: "absolute", top: "-4px", right: "-4px", minWidth: "14px", height: "14px", padding: "0 3px", borderRadius: "var(--radius-pill)", backgroundColor: proposalControls.proposalsCount > 0 ? "var(--action-primary)" : "var(--bg-elevated)", color: proposalControls.proposalsCount > 0 ? "var(--action-primary-fg)" : "var(--text-secondary)", border: "1px solid var(--border-default)", fontSize: "9px", fontWeight: WEIGHT_BOLD, display: "inline-flex", alignItems: "center", justifyContent: "center", lineHeight: 1 }}>
            {formatNumber(proposalControls.proposalsCount)}
          </span>
        </button>
      )}
    </>
  );
};

export const ChatCollapsedRail: React.FC<{
  onToggleShorten: () => void;
  proposalControls?: ChatProposalControls;
  attachmentsCount?: number;
}> = ({ onToggleShorten, proposalControls, attachmentsCount = 0 }) => {
  const { t } = useTranslation();
  const expandLabel = t("chat.expandChat", "Mở rộng khung Chat");
  return (
    <aside className="workbench-chat-panel-shortened" data-testid="chat-collapsed-rail" aria-label={t("chat.shortenChat", "Khung trò chuyện thu gọn")} style={{ width: "40px", minWidth: "40px", height: "100%", display: "flex", flexDirection: "column", alignItems: "center", gap: "6px", backgroundColor: "var(--bg-workspace)", borderRight: "1px solid var(--border-subtle)", boxSizing: "border-box", flexShrink: 0, padding: "8px 0", zIndex: COLLAPSED_RAIL_Z_INDEX }}>
      <button type="button" onClick={onToggleShorten} title={expandLabel} aria-label={expandLabel} className="btn-shorten-chat cowok-btn cowok-btn-ghost" style={{ position: "relative", width: "28px", height: "28px", padding: 0, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-secondary)", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)" }}>
        <BrandIcon name="panel-left-open" size={RAIL_ICON_SIZE} strokeWidth={STROKE_DEFAULT} color="currentColor" />
        {attachmentsCount > 0 && (
          <span data-testid="chat-collapsed-attachments-badge" style={{ position: "absolute", top: "-5px", right: "-5px", minWidth: "15px", height: "15px", padding: "0 4px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "9px", fontWeight: WEIGHT_BOLD, display: "inline-flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box" }}>
            {attachmentsCount}
          </span>
        )}
      </button>
      {proposalControls && <CollapsedProposalRailActions proposalControls={proposalControls} />}
      <div onClick={onToggleShorten} style={{ writingMode: "vertical-rl", transform: "rotate(180deg)", marginTop: "8px", fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-muted)", letterSpacing: "0.04em", userSelect: "none", cursor: "pointer" }}>
        {t("chat.agentTitle", "cowok Agent")}
      </div>
    </aside>
  );
};

const ScopeNodeChipItem: React.FC<{
  node: ScopeNodeChip;
  projectId: string;
  sessionId: string;
  onFocusNode?: (nodeId: string) => void;
  onDeselectNode?: (nodeId: string) => void;
}> = ({ node, projectId, sessionId, onFocusNode, onDeselectNode }) => {
  const { t } = useTranslation();
  return (
    <span title={`${t("floatingChat.compositeScopePrefix", "Composite Scope")}: ${projectId}::${sessionId}::${node.id}`} style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "10.5px", fontWeight: WEIGHT_MEDIUM, backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-pill)", padding: "2px 8px", color: "var(--text-primary)" }}>
      <BrandIcon name="crosshair" size={CLOSE_ICON_SIZE} strokeWidth={STROKE_DEFAULT} color="var(--action-primary)" />
      <span style={{ cursor: "pointer" }} onClick={() => onFocusNode?.(node.id)}>{node.screenKey}</span>
      {onDeselectNode && (
        <button type="button" onClick={(e) => { e.stopPropagation(); onDeselectNode(node.id); }} aria-label={`${t("floatingChat.deselectNode", "Bỏ chọn")} ${node.screenKey}`} style={{ border: "none", background: "transparent", color: "var(--text-muted)", cursor: "pointer", width: "16px", height: "16px", minWidth: "16px", padding: "2px", display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          <BrandIcon name="close" size={CLOSE_ICON_SIZE} strokeWidth={STROKE_DEFAULT} color="currentColor" />
        </button>
      )}
    </span>
  );
};

export const LeftChatScopeChips: React.FC<{
  projectId?: string;
  sessionId?: string;
  selectedNodes: ScopeNodeChip[];
  activeElementFfId?: string | null;
  onClearElementFfId?: () => void;
  onDeselectNode?: (nodeId: string) => void;
  onFocusNode?: (nodeId: string) => void;
}> = ({ projectId = "default-project", sessionId = "session-1", selectedNodes, activeElementFfId, onClearElementFfId, onDeselectNode, onFocusNode }) => {
  const { t } = useTranslation();
  const hasMultiNodes = selectedNodes.length > 1;
  if (!hasMultiNodes && !activeElementFfId) return null;
  return (
    <div className="left-chat-scope-chips" data-testid="left-chat-scope-chips" style={{ padding: "5px 10px", backgroundColor: "var(--bg-workspace)", borderTop: "1px solid var(--border-subtle)", display: "flex", alignItems: "center", gap: "5px", flexWrap: "wrap" }}>
      {activeElementFfId && (
        <span data-testid="left-chat-target-ff-chip" style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "10.5px", fontFamily: "var(--font-mono)", fontWeight: WEIGHT_SEMIBOLD, backgroundColor: "var(--bg-selected)", border: "1px solid var(--action-primary)", borderRadius: "var(--radius-pill)", padding: "2px 8px", color: "var(--action-primary)" }}>
          <span>{`#${activeElementFfId}`}</span>
          {onClearElementFfId && (
            <button type="button" onClick={onClearElementFfId} aria-label={t("editPlane.chat.clearTargetFf", "Bỏ ghim phần tử")} style={{ border: "none", background: "transparent", color: "currentColor", cursor: "pointer", padding: 0, display: "inline-flex" }}>
              <BrandIcon name="close" size={CLOSE_ICON_SIZE} strokeWidth={STROKE_DEFAULT} color="currentColor" />
            </button>
          )}
        </span>
      )}
      {hasMultiNodes && selectedNodes.map((n) => (
        <ScopeNodeChipItem key={n.id} node={n} projectId={projectId} sessionId={sessionId} onFocusNode={onFocusNode} onDeselectNode={onDeselectNode} />
      ))}
    </div>
  );
};

const WEIGHT_MEDIUM = 500;
const WEIGHT_SEMIBOLD = 600;

const HeaderProposalActions: React.FC<{ proposalControls?: ChatProposalControls }> = ({ proposalControls }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  if (!proposalControls) return null;
  const showTalk = proposalControls.isDesignerTalkOpen;
  const showProposals = proposalControls.proposalsCount > 0 || proposalControls.isDrawerOpen;
  if (!showTalk && !showProposals) return null;

  return (
    <>
      {showTalk && (
        <button
          type="button"
          className="cp-toolbar-btn cp-toolbar-btn--active"
          data-testid="toggle-designer-talk-btn"
          aria-pressed={proposalControls.isDesignerTalkOpen}
          title={`${t("proposals.suggestionTooltip", "Gợi ý thiết kế & Đánh đổi")} (T)`}
          onClick={proposalControls.onToggleDesignerTalk}
        >
          <span>{t("proposals.suggestionLabel", "Gợi ý")}</span>
        </button>
      )}
      {showProposals && (
        <button
          type="button"
          className={`cp-toolbar-btn${proposalControls.isDrawerOpen ? " cp-toolbar-btn--active" : ""}`}
          data-testid="toggle-change-proposal-drawer-btn"
          aria-pressed={proposalControls.isDrawerOpen}
          title={`${t("proposals.proposalTooltip", "Danh sách Đề xuất thay đổi")} (${formatNumber(proposalControls.proposalsCount)})`}
          onClick={proposalControls.onToggleDrawer}
          style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}
        >
          <span>{t("proposals.proposalLabel", "Đề xuất")}</span>
          {proposalControls.proposalsCount > 0 && (
            <span style={{ fontFamily: "var(--font-mono)", fontSize: "10px", fontWeight: WEIGHT_BOLD }}>
              {formatNumber(proposalControls.proposalsCount)}
            </span>
          )}
        </button>
      )}
    </>
  );
};

export const AgentChatHeader: React.FC<{
  onToggleShorten: () => void;
  proposalControls?: ChatProposalControls;
}> = ({ onToggleShorten, proposalControls }) => {
  const { t } = useTranslation();
  const shortenLabel = t("chat.shortenChat", "Thu gọn khung Chat");
  return (
    <div style={{ display: "flex", flexDirection: "column", borderBottom: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)" }}>
      <div style={{ height: "34px", padding: "0 8px 0 10px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", flexWrap: "nowrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0, overflow: "hidden" }}>
          <span style={{ fontSize: "12px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)", whiteSpace: "nowrap" }}>{t("chat.agentTitle", "cowok Agent")}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
          <HeaderProposalActions proposalControls={proposalControls} />
          <button type="button" onClick={onToggleShorten} className="btn-shorten-chat cowok-btn cowok-btn-ghost" title={shortenLabel} aria-label={shortenLabel} style={{ width: "26px", height: "26px", minWidth: "26px", flexShrink: 0, padding: 0, display: "flex", alignItems: "center", justifyContent: "center", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)", color: "var(--text-secondary)", borderRadius: "var(--radius-xs)", cursor: "pointer" }}>
            <BrandIcon name="panel-left-close" size={RAIL_ICON_SIZE} strokeWidth={STROKE_DEFAULT} color="currentColor" />
          </button>
        </div>
      </div>
    </div>
  );
};
