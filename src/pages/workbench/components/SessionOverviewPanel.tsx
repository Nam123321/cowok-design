// @story 04.4, 05.6, 17.9
// @implements Unified Session Overview Panel (Vault Inputs, Deliverables, 4-State Specs, Skills & Tasks)
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { getHiddenSpecs } from "../../../api/cognitive-studio";
import { apiDeliverables } from "../../../api/deliverables";
import { apiHarnessDaemon } from "../../../api/harness-daemon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { HiddenSpecDocument } from "../../../lib/validations/cognitive-studio";
import { normalizeTwoTierSpecKey, type DeliverableCapsuleDto } from "../../../lib/validations/deliverables";
import {
  classifyLivingSpecStatus,
  LIVING_SPEC_STATUS_META,
  TIER1_LIVING_SPECS,
  TIER2_LIVING_SPECS,
  type LivingSpecStatus,
} from "../../../features/brand-studio/living-spec-status";
import { sharedChatStore, toSessionChatKey } from "../../../features/flow/store/shared-chat-sync";
import {
  encodeUtf8ToBase64,
  extractSessionChatArtifacts,
  type SessionChatArtifact,
} from "../../../features/flow/utils/chat-artifact-extractor";
import { extractAttachmentFilename } from "../../../features/flow/utils/open-canvas-file";
import { SessionOverviewDetailPane, type OverviewDetailItem } from "./SessionOverviewDetailPane";
import { SessionOverviewInputsSection } from "./SessionOverviewInputsSection";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FILE_CHIP_RE = /@\[File:\s*([^\]]+)\]/g;
const WEIGHT_SEMIBOLD = 600;
const PANEL_Z_INDEX = 85;
const ICON_MD = 12;
const ICON_SM = 11;
const ICON_XS = 10;
const MISSING_SPEC_OPACITY = 0.58;
const FOLDER_ID_SLICE = 0;

export interface SessionOverviewPanelProps {
  isOpen: boolean;
  onClose: () => void;
  projectId?: string;
  activeSessionId?: string;
  activePortalKey?: string;
  activeScreenId?: string;
  attachmentChips: string[];
  attachmentSnippets?: Record<string, string>;
  activeTournamentRunCount?: number;
  initialFocus?: "overview" | "specs" | null;
}

const NARROW_DRAWER_BREAKPOINT_PX = 760;

interface LiveQueueSnapshot { isProcessing: boolean; queuedCount: number; }
interface Tier2SpecMeta { specKey: string; revision: number; contentMarkdown: string; }

function formatArtifactBytes(bytes: number, formatNumber: (n: number) => string): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${formatNumber(Math.max(1, Math.round(bytes / 1024)))} KB`;
  return `${formatNumber(bytes)} B`;
}

function collectSessionChatInsights(sessionKey: string) {
  const msgs = sharedChatStore.getMessages(sessionKey);
  const files = new Set<string>();
  const skills = new Set<string>();
  const tools = new Set<string>();
  for (const m of msgs) {
    let match: RegExpExecArray | null;
    FILE_CHIP_RE.lastIndex = FOLDER_ID_SLICE;
    while ((match = FILE_CHIP_RE.exec(m.text)) !== null) {
      const f = match[1]?.trim();
      if (f) files.add(f);
    }
    for (const sk of m.skillTrace?.activatedSkills ?? []) if (sk.skillId) skills.add(sk.skillId);
    for (const st of m.reactTrace ?? []) if (st.toolName) tools.add(st.toolName);
  }
  const artifacts = extractSessionChatArtifacts(msgs);
  return { chatFiles: Array.from(files), skills: Array.from(skills), tools: Array.from(tools), artifacts };
}

function collectAttachedFallbackFiles(attachmentChips: string[], chatFiles: string[], attachmentSnippets?: Record<string, string>) {
  const map = new Map<string, { fileName: string; chip: string; snippet?: string }>();
  for (const chip of attachmentChips) {
    if (!chip.trim().startsWith("@[File:")) continue;
    const fn = extractAttachmentFilename(chip);
    if (fn) map.set(fn, { fileName: fn, chip, snippet: attachmentSnippets?.[chip] });
  }
  for (const fn of chatFiles) {
    if (!map.has(fn)) map.set(fn, { fileName: fn, chip: `@[File: ${fn}]`, snippet: attachmentSnippets?.[`@[File: ${fn}]`] });
  }
  return Array.from(map.values());
}

const SectionHeading: React.FC<{ label: string; count: number | string }> = ({ label, count }) => (
  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "6px 2px 4px", fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>
    <span>{label}</span>
    <span style={{ fontFamily: "var(--font-mono)", fontSize: "10px", padding: "0 6px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)", color: "var(--text-muted)" }}>{count}</span>
  </div>
);

const SpecStatusChip: React.FC<{ status: LivingSpecStatus; revision?: number }> = ({ status, revision }) => {
  const { t } = useTranslation();
  const meta = LIVING_SPEC_STATUS_META[status];
  const revLabel = revision && revision > 0 ? ` · v${revision}` : "";
  return (
    <span data-spec-status={status} style={{ fontSize: "9.5px", fontWeight: WEIGHT_SEMIBOLD, padding: "1px 6px", borderRadius: "var(--radius-pill)", color: meta.color, backgroundColor: meta.bg, border: `1px solid ${meta.border}`, whiteSpace: "nowrap", flexShrink: 0 }}>
      {`${t(meta.labelKey, meta.defaultLabel)}${revLabel}`}
    </span>
  );
};

const ROW_BTN_BASE: React.CSSProperties = {
  width: "100%", padding: "5px 7px", borderRadius: "var(--radius-xs)", border: "1px solid transparent",
  backgroundColor: "transparent", display: "flex", alignItems: "center", justifyContent: "space-between",
  gap: "6px", fontSize: "11.5px", color: "var(--text-primary)", cursor: "pointer", textAlign: "left",
};

const OverviewDeliverablesSection: React.FC<{
  projectId?: string;
  capsules: DeliverableCapsuleDto[];
  chatArtifacts: SessionChatArtifact[];
  selectedArtifactId?: string | null;
  savedArtifactIds: ReadonlySet<string>;
  savingArtifactId: string | null;
  onSelectArtifact: (artifact: SessionChatArtifact) => void;
  onSaveArtifact: (artifact: SessionChatArtifact) => void;
  onClose: () => void;
}> = ({
  projectId,
  capsules,
  chatArtifacts,
  selectedArtifactId,
  savedArtifactIds,
  savingArtifactId,
  onSelectArtifact,
  onSaveArtifact,
  onClose,
}) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const canSaveToVault = Boolean(projectId && UUID_RE.test(projectId));
  const totalCount = capsules.length + chatArtifacts.length;
  return (
    <section data-testid="overview-section-deliverables" style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "4px" }}>
      <SectionHeading label={t("overview.deliverablesSection", "Ấn phẩm & Artifacts")} count={formatNumber(totalCount)} />
      {totalCount === 0 ? (
        <div style={{ fontSize: "11px", color: "var(--text-muted)", padding: "3px 6px" }}>{t("overview.emptyDeliverables", "Chưa có ấn phẩm riêng")}</div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
          {capsules.map((cap) => (
            <button key={cap.id} type="button" data-testid={`overview-deliverable-${cap.slug}`} onClick={() => { window.dispatchEvent(new CustomEvent("cowok:open-deliverable-tab", { detail: { projectId, capsule: cap } })); onClose(); }} style={ROW_BTN_BASE}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
                <BrandIcon name={cap.kind === "deck" ? "layers" : "globe"} size={ICON_MD} color="var(--action-primary)" />
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cap.title || cap.slug}</span>
              </span>
              <span style={{ fontSize: "10px", fontFamily: "var(--font-mono)", color: "var(--text-muted)" }}>{cap.kind}</span>
            </button>
          ))}
          {chatArtifacts.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: "2px", marginTop: capsules.length > 0 ? "4px" : 0 }}>
              {capsules.length > 0 && (
                <div style={{ fontSize: "10px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-muted)", padding: "2px 6px" }}>
                  {t("overview.sessionArtifactsGroup", "Tài liệu & HTML tạo trong phiên")}
                </div>
              )}
              {chatArtifacts.map((art) => {
                const isSelected = selectedArtifactId === art.id;
                const isSaved = savedArtifactIds.has(art.contentHash);
                const isSaving = savingArtifactId === art.id;
                return (
                  <div
                    key={art.id}
                    data-testid={`overview-artifact-${art.id}`}
                    data-active={isSelected ? "true" : undefined}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "4px",
                      padding: "2px 4px",
                      borderRadius: "var(--radius-xs)",
                      backgroundColor: isSelected ? "var(--bg-selected)" : "transparent",
                      border: isSelected ? "1px solid var(--border-focus)" : "1px solid transparent",
                    }}
                  >
                    <button
                      type="button"
                      data-testid={`overview-artifact-open-${art.id}`}
                      onClick={() => onSelectArtifact(art)}
                      title={`${art.title} (${art.fileName})`}
                      style={{ ...ROW_BTN_BASE, flex: 1, minWidth: 0, padding: "3px 4px" }}
                    >
                      <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
                        <BrandIcon name={art.kind === "html" ? "globe" : "code"} size={ICON_MD} color="var(--action-primary)" />
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{art.title}</span>
                      </span>
                      <span style={{ fontSize: "9.5px", fontFamily: "var(--font-mono)", color: "var(--text-muted)", flexShrink: 0 }}>
                        {`${art.kind} · ${formatArtifactBytes(art.sizeBytes, formatNumber)}`}
                      </span>
                    </button>
                    {canSaveToVault && (
                      <button
                        type="button"
                        disabled={isSaving || isSaved}
                        data-testid={`overview-artifact-save-${art.id}`}
                        title={isSaved ? t("overview.savedArtifactBadge", "Đã lưu") : t("overview.saveArtifactBtn", "Lưu vào dự án")}
                        aria-label={isSaved ? t("overview.savedArtifactBadge", "Đã lưu") : t("overview.saveArtifactBtn", "Lưu vào dự án")}
                        onClick={() => onSaveArtifact(art)}
                        style={{
                          width: "22px",
                          height: "22px",
                          padding: 0,
                          borderRadius: "var(--radius-xs)",
                          border: "1px solid transparent",
                          backgroundColor: "transparent",
                          color: isSaved ? "var(--state-success)" : "var(--text-muted)",
                          cursor: isSaved ? "default" : isSaving ? "wait" : "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}
                      >
                        <BrandIcon name={isSaved ? "check" : "save"} size={ICON_SM} color="currentColor" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
};

const OverviewCapsuleSpecFolder: React.FC<{
  capsule: DeliverableCapsuleDto;
  isExpanded: boolean;
  tier2Cache: Record<string, Tier2SpecMeta>;
  selectedDetail: OverviewDetailItem | null;
  onToggle: () => void;
  onOpenTier2: (slot: (typeof TIER2_LIVING_SPECS)[number]) => void;
}> = ({ capsule, isExpanded, tier2Cache, selectedDetail, onToggle, onOpenTier2 }) => (
  <div data-testid={`overview-spec-folder-${capsule.slug}`} style={{ marginTop: "4px", paddingLeft: "6px", borderLeft: "1px solid var(--border-subtle)" }}>
    <button type="button" data-testid={`overview-spec-folder-toggle-${capsule.slug}`} aria-expanded={isExpanded} onClick={onToggle} style={{ ...ROW_BTN_BASE, fontWeight: WEIGHT_SEMIBOLD, fontSize: "11px", padding: "4px 6px" }}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: "5px", minWidth: 0 }}>
        <BrandIcon name={isExpanded ? "chevron-down" : "chevron-right"} size={ICON_XS} color="var(--text-muted)" />
        <BrandIcon name="folder-open" size={ICON_SM} color="var(--action-primary)" />
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{capsule.title || capsule.slug}</span>
      </span>
      <span style={{ fontSize: "9.5px", fontFamily: "var(--font-mono)", color: "var(--text-muted)" }}>{capsule.kind}</span>
    </button>
    {isExpanded && TIER2_LIVING_SPECS.filter((slot) => slot.requiredForKinds.includes(capsule.kind)).map((slot) => {
      const cached = tier2Cache[`${capsule.id}::${slot.canonicalKey}`];
      const status = classifyLivingSpecStatus(cached);
      const isSelected = selectedDetail?.kind === "tier2" && selectedDetail.capsule.id === capsule.id && selectedDetail.slot.canonicalKey === slot.canonicalKey;
      return (
        <button key={`${capsule.id}-${slot.canonicalKey}`} type="button" data-testid={`overview-spec-tier2-${capsule.slug}-${slot.canonicalKey}`} data-active={isSelected ? "true" : undefined} onClick={() => onOpenTier2(slot)} style={{ ...ROW_BTN_BASE, paddingLeft: "14px", fontFamily: "var(--font-mono)", fontSize: "10.5px", opacity: status === "missing" ? MISSING_SPEC_OPACITY : 1, backgroundColor: isSelected ? "var(--bg-selected)" : "transparent", borderColor: isSelected ? "var(--border-focus)" : "transparent" }}>
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{slot.filename}</span>
          <SpecStatusChip status={status} revision={cached?.revision} />
        </button>
      );
    })}
  </div>
);

const OverviewSpecsSection: React.FC<{
  specs: HiddenSpecDocument[];
  capsules: DeliverableCapsuleDto[];
  tier2Cache: Record<string, Tier2SpecMeta>;
  expandedFolders: Record<string, boolean>;
  loading: boolean;
  selectedDetail: OverviewDetailItem | null;
  onOpenTier1: (slot: { canonicalKey: string; legacyKey: string; filename: string }) => void;
  onToggleFolder: (cap: DeliverableCapsuleDto) => void;
  onOpenTier2: (cap: DeliverableCapsuleDto, slot: (typeof TIER2_LIVING_SPECS)[number]) => void;
}> = ({ specs, capsules, tier2Cache, expandedFolders, loading, selectedDetail, onOpenTier1, onToggleFolder, onOpenTier2 }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const findDoc = (legacyKey: string, canonicalKey: string) => specs.find((s) => s.specKey === legacyKey || normalizeTwoTierSpecKey(s.specKey).canonicalKey === canonicalKey);
  const createdCount = TIER1_LIVING_SPECS.filter((slot) => classifyLivingSpecStatus(findDoc(slot.legacyKey, slot.canonicalKey)) !== "missing").length;

  return (
    <section data-testid="overview-section-specs" style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "4px" }}>
      <SectionHeading label={t("overview.specsSection", "Đặc tả dự án")} count={`${formatNumber(createdCount)}/${formatNumber(TIER1_LIVING_SPECS.length)}`} />
      {loading && <div style={{ fontSize: "11px", color: "var(--text-muted)", padding: "2px 6px" }}>...</div>}
      <div style={{ fontSize: "10px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-muted)", padding: "2px 6px" }}>{t("overview.tier1ProjectFolder", "Nền tảng dự án")}</div>
      {TIER1_LIVING_SPECS.map((slot) => {
        const doc = findDoc(slot.legacyKey, slot.canonicalKey);
        const status = classifyLivingSpecStatus(doc);
        const isSelected = selectedDetail?.kind === "tier1" && selectedDetail.canonicalKey === slot.canonicalKey;
        return (
          <button key={slot.canonicalKey} type="button" data-testid={`overview-spec-tier1-${slot.canonicalKey}`} data-active={isSelected ? "true" : undefined} onClick={() => onOpenTier1(slot)} style={{ ...ROW_BTN_BASE, fontFamily: "var(--font-mono)", fontSize: "11px", opacity: status === "missing" ? MISSING_SPEC_OPACITY : 1, backgroundColor: isSelected ? "var(--bg-selected)" : "transparent", borderColor: isSelected ? "var(--border-focus)" : "transparent" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "5px", minWidth: 0 }}>
              <BrandIcon name="file-text" size={ICON_SM} color="currentColor" />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{slot.filename}</span>
            </span>
            <SpecStatusChip status={status} revision={doc?.revision} />
          </button>
        );
      })}
      {capsules.length > 0 ? capsules.map((cap) => (
        <OverviewCapsuleSpecFolder key={cap.id} capsule={cap} isExpanded={Boolean(expandedFolders[cap.id])} tier2Cache={tier2Cache} selectedDetail={selectedDetail} onToggle={() => onToggleFolder(cap)} onOpenTier2={(slot) => onOpenTier2(cap, slot)} />
      )) : (
        <div data-testid="overview-spec-tier2-default" style={{ marginTop: "4px" }}>
          {TIER2_LIVING_SPECS.map((slot) => {
            const doc = findDoc(slot.legacyKey, slot.canonicalKey);
            const status = classifyLivingSpecStatus(doc);
            const isSelected = selectedDetail?.kind === "tier1" && selectedDetail.canonicalKey === slot.canonicalKey;
            return (
              <button key={slot.canonicalKey} type="button" data-testid={`overview-spec-legacy-${slot.canonicalKey}`} data-active={isSelected ? "true" : undefined} onClick={() => onOpenTier1({ canonicalKey: slot.canonicalKey, legacyKey: slot.legacyKey, filename: slot.filename })} style={{ ...ROW_BTN_BASE, fontFamily: "var(--font-mono)", fontSize: "11px", opacity: status === "missing" ? MISSING_SPEC_OPACITY : 1, backgroundColor: isSelected ? "var(--bg-selected)" : "transparent", borderColor: isSelected ? "var(--border-focus)" : "transparent" }}>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{slot.filename}</span>
                <SpecStatusChip status={status} revision={doc?.revision} />
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
};

const OverviewSkillsAndTasksSection: React.FC<{ skills: string[]; tools: string[]; queueSnap: LiveQueueSnapshot; activeTournamentRunCount: number }> = ({
  skills, tools, queueSnap, activeTournamentRunCount,
}) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const skillsTotal = skills.length + tools.length;
  const tasksTotal = (queueSnap.isProcessing ? 1 : 0) + queueSnap.queuedCount + activeTournamentRunCount;
  return (
    <>
      <section data-testid="overview-section-skills" style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "4px" }}>
        <SectionHeading label={t("overview.skillsSection", "Kỹ năng & Công cụ đã dùng")} count={formatNumber(skillsTotal)} />
        {skillsTotal === 0 ? (
          <div style={{ fontSize: "11px", color: "var(--text-muted)", padding: "2px 6px" }}>{t("overview.emptySkills", "Chưa ghi nhận lượt gọi kỹ năng")}</div>
        ) : (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", padding: "3px 4px" }}>
            {skills.map((sk) => <span key={`sk-${sk}`} style={{ fontSize: "10px", fontFamily: "var(--font-mono)", padding: "2px 6px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-selected)", border: "1px solid var(--border-focus)", color: "var(--action-primary)" }}>{sk}</span>)}
            {tools.map((tl) => <span key={`tl-${tl}`} style={{ fontSize: "10px", fontFamily: "var(--font-mono)", padding: "2px 6px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-default)", color: "var(--text-secondary)" }}>{tl}</span>)}
          </div>
        )}
      </section>
      <section data-testid="overview-section-tasks" style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "4px" }}>
        <SectionHeading label={t("overview.tasksSection", "Tác vụ nền")} count={formatNumber(tasksTotal)} />
        <div style={{ fontSize: "11px", color: "var(--text-secondary)", padding: "2px 6px", display: "flex", flexDirection: "column", gap: "2px" }}>
          <span>{queueSnap.isProcessing ? t("overview.taskRunningAgent", "Agent đang xử lý luồng hiện tại") : t("overview.taskIdleAgent", "Agent sẵn sàng")}</span>
          {queueSnap.queuedCount > 0 && <span>{t("overview.taskQueuedCount", "{{n}} chỉ thị đang xếp hàng").replace("{{n}}", formatNumber(queueSnap.queuedCount))}</span>}
          {activeTournamentRunCount > 0 && <span>{t("overview.taskTournamentCount", "{{n}} phiên so sánh phương án đang chạy").replace("{{n}}", formatNumber(activeTournamentRunCount))}</span>}
        </div>
      </section>
    </>
  );
};

function useOverviewDismissAndQueue(isOpen: boolean, sessionKey: string, onClose: () => void, panelRef: React.RefObject<HTMLDivElement | null>) {
  const [queueSnap, setQueueSnap] = useState<LiveQueueSnapshot>({ isProcessing: false, queuedCount: 0 });
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onQueue = (ev: Event) => {
      const detail = (ev as CustomEvent<{ sessionKey?: string; isProcessing?: boolean; queuedCount?: number }>).detail;
      if (detail?.sessionKey === sessionKey) setQueueSnap({ isProcessing: Boolean(detail.isProcessing), queuedCount: detail.queuedCount ?? 0 });
    };
    window.addEventListener("cowok:session-queue-state", onQueue);
    return () => window.removeEventListener("cowok:session-queue-state", onQueue);
  }, [sessionKey]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || panelRef.current?.contains(target) || target.closest('[data-testid="nav-session-overview-btn"]')) return;
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => { window.removeEventListener("keydown", onKeyDown); document.removeEventListener("mousedown", onPointerDown); };
  }, [isOpen, onClose, panelRef]);
  return queueSnap;
}

function useOverviewSpecsHydration(isOpen: boolean, projectId?: string, refreshTick = 0) {
  const [specs, setSpecs] = useState<HiddenSpecDocument[]>([]);
  const [capsules, setCapsules] = useState<DeliverableCapsuleDto[]>([]);
  const [tier2Cache, setTier2Cache] = useState<Record<string, Tier2SpecMeta>>({});
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const expandedFoldersRef = useRef(expandedFolders);
  expandedFoldersRef.current = expandedFolders;
  const activeProjectIdRef = useRef(projectId);
  activeProjectIdRef.current = projectId;
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setSpecs([]);
    setCapsules([]);
    setTier2Cache({});
    setExpandedFolders({});
    expandedFoldersRef.current = {};
  }, [projectId]);

  const loadCapsuleSpecs = useCallback(async (pid: string, capsule: DeliverableCapsuleDto) => {
    const slots = TIER2_LIVING_SPECS.filter((s) => s.requiredForKinds.includes(capsule.kind));
    const entries = await Promise.all(slots.map(async (slot) => {
      try {
        const res = await apiDeliverables.getDeliverableSpec(pid, capsule.id, slot.canonicalKey);
        return [`${capsule.id}::${slot.canonicalKey}`, { specKey: res.spec.specKey, revision: res.spec.revision, contentMarkdown: res.spec.contentMarkdown }] as const;
      } catch {
        return [`${capsule.id}::${slot.canonicalKey}`, { specKey: slot.canonicalKey, revision: 0, contentMarkdown: "" }] as const;
      }
    }));
    if (activeProjectIdRef.current !== pid) return;
    setTier2Cache((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
  }, []);

  useEffect(() => {
    if (!isOpen || !projectId || !UUID_RE.test(projectId)) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    Promise.all([getHiddenSpecs(projectId).catch(() => ({ data: { specs: [] as HiddenSpecDocument[] } })), apiDeliverables.listDeliverables(projectId).catch(() => ({ capsules: [] as DeliverableCapsuleDto[] }))])
      .then(([specRes, delivRes]) => {
        if (cancelled) return;
        const caps = delivRes.capsules ?? [];
        setSpecs(specRes.data.specs ?? []);
        setCapsules(caps);
        if (caps.length > 0) {
          const firstId = caps[0]!.id;
          const nextExpanded = {
            ...expandedFoldersRef.current,
            [firstId]: expandedFoldersRef.current[firstId] ?? true,
          };
          expandedFoldersRef.current = nextExpanded;
          setExpandedFolders((prev) => ({ ...prev, [firstId]: prev[firstId] ?? true }));
          const expandedCaps = caps.filter((c) => nextExpanded[c.id]);
          for (const cap of expandedCaps) {
            void loadCapsuleSpecs(projectId, cap);
          }
        }
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [isOpen, projectId, refreshTick, loadCapsuleSpecs]);

  return { specs, capsules, tier2Cache, setTier2Cache, expandedFolders, setExpandedFolders, loading, loadCapsuleSpecs };
}

async function resolveTier2SpecMeta(
  projectId: string | undefined,
  capsuleId: string,
  slotKey: string,
  cached?: Tier2SpecMeta
): Promise<Tier2SpecMeta> {
  if (cached) return cached;
  if (!projectId || !UUID_RE.test(projectId)) return { specKey: slotKey, revision: 0, contentMarkdown: "" };
  try {
    const res = await apiDeliverables.getDeliverableSpec(projectId, capsuleId, slotKey);
    return { specKey: res.spec.specKey, revision: res.spec.revision, contentMarkdown: res.spec.contentMarkdown };
  } catch {
    return { specKey: slotKey, revision: 0, contentMarkdown: "" };
  }
}

function createOverviewHandlers(opts: {
  projectId?: string;
  activeProjectRef: React.MutableRefObject<string | undefined>;
  tier2SeqRef: React.MutableRefObject<number>;
  specsData: ReturnType<typeof useOverviewSpecsHydration>;
  setSelectedDetail: React.Dispatch<React.SetStateAction<OverviewDetailItem | null>>;
}) {
  const { projectId, activeProjectRef, tier2SeqRef, specsData, setSelectedDetail } = opts;
  const openTier1 = (slot: { canonicalKey: string; legacyKey: string; filename: string }) => {
    tier2SeqRef.current += 1;
    setSelectedDetail({ kind: "tier1", canonicalKey: slot.canonicalKey, legacyKey: slot.legacyKey, filename: slot.filename });
  };
  const openTier2 = async (capsule: DeliverableCapsuleDto, slot: (typeof TIER2_LIVING_SPECS)[number]) => {
    const seq = ++tier2SeqRef.current;
    const cacheKey = `${capsule.id}::${slot.canonicalKey}`;
    const cached = specsData.tier2Cache[cacheKey];
    const meta = await resolveTier2SpecMeta(projectId, capsule.id, slot.canonicalKey, cached);
    if (seq !== tier2SeqRef.current || activeProjectRef.current !== projectId) return;
    if (!cached) {
      specsData.setTier2Cache((prev) => ({ ...prev, [cacheKey]: meta }));
    }
    setSelectedDetail({ kind: "tier2", capsule, slot, contentMarkdown: meta.contentMarkdown, revision: meta.revision });
  };
  const toggleFolder = (cap: DeliverableCapsuleDto) => {
    const nextOpen = !specsData.expandedFolders[cap.id];
    specsData.setExpandedFolders((prev) => ({ ...prev, [cap.id]: nextOpen }));
    if (nextOpen && projectId && UUID_RE.test(projectId)) void specsData.loadCapsuleSpecs(projectId, cap);
  };
  return { openTier1, openTier2, toggleFolder };
}

function useNarrowDrawerCheck(): boolean {
  const [isNarrow, setIsNarrow] = useState(() => (typeof window !== "undefined" ? window.innerWidth < NARROW_DRAWER_BREAKPOINT_PX : false));
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onResize = () => setIsNarrow(window.innerWidth < NARROW_DRAWER_BREAKPOINT_PX);
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return isNarrow;
}

export const SessionOverviewPanel: React.FC<SessionOverviewPanelProps> = ({
  isOpen, onClose, projectId, activeSessionId, activePortalKey, activeScreenId, attachmentChips, attachmentSnippets, activeTournamentRunCount = 0, initialFocus = null,
}) => {
  const { t } = useTranslation();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const tier2SeqRef = useRef(0);
  const activeProjectRef = useRef(projectId);
  activeProjectRef.current = projectId;
  const [refreshTick, setRefreshTick] = useState(0);
  const [selectedDetail, setSelectedDetail] = useState<OverviewDetailItem | null>(null);
  const [savedArtifactIds, setSavedArtifactIds] = useState<Set<string>>(() => new Set());
  const [savingArtifactId, setSavingArtifactId] = useState<string | null>(null);

  const handleSaveArtifactToVault = useCallback(
    async (art: SessionChatArtifact) => {
      if (!projectId || !UUID_RE.test(projectId)) return;
      setSavingArtifactId(art.id);
      try {
        await apiHarnessDaemon.uploadProjectInputFile(projectId, {
          fileName: art.fileName,
          contentBase64: encodeUtf8ToBase64(art.content),
        });
        setSavedArtifactIds((prev) => {
          const next = new Set(prev);
          next.add(art.contentHash);
          return next;
        });
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("cowok:project-inputs-updated", { detail: { projectId } }));
        }
      } catch (err) {
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("cowok:toast", {
              detail: {
                kind: "danger",
                message: err instanceof Error ? err.message : t("overview.saveArtifactFailed", "Không thể lưu tệp"),
              },
            })
          );
        }
      } finally {
        setSavingArtifactId((cur) => (cur === art.id ? null : cur));
      }
    },
    [projectId, t]
  );

  useEffect(() => {
    tier2SeqRef.current += 1;
    setSelectedDetail(null);
  }, [projectId]);
  const isNarrowViewport = useNarrowDrawerCheck();
  const chatSnap = useSyncExternalStore(sharedChatStore.subscribe, sharedChatStore.getSnapshot, sharedChatStore.getSnapshot);
  const sessionKey = toSessionChatKey(projectId, activeSessionId);
  const queueSnap = useOverviewDismissAndQueue(isOpen, sessionKey, onClose, panelRef);
  const specsData = useOverviewSpecsHydration(isOpen, projectId, refreshTick);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const chatInsights = useMemo(() => collectSessionChatInsights(sessionKey), [sessionKey, chatSnap.version]);
  const attachedFiles = useMemo(() => collectAttachedFallbackFiles(attachmentChips, chatInsights.chatFiles, attachmentSnippets), [attachmentChips, attachmentSnippets, chatInsights.chatFiles]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onSpecsUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ projectId?: string }>).detail;
      if (!detail?.projectId || !projectId || detail.projectId === projectId) {
        setRefreshTick((n) => n + 1);
      }
    };
    window.addEventListener("cowok:specs-updated", onSpecsUpdated);
    return () => window.removeEventListener("cowok:specs-updated", onSpecsUpdated);
  }, [projectId]);

  useEffect(() => {
    if (!isOpen) {
      setSelectedDetail(null);
      return;
    }
    if (initialFocus === "specs") {
      const firstSlot = TIER1_LIVING_SPECS[0]!;
      setSelectedDetail({ kind: "tier1", canonicalKey: firstSlot.canonicalKey, legacyKey: firstSlot.legacyKey, filename: firstSlot.filename });
    }
  }, [initialFocus, isOpen]);

  const liveDetailItem = useMemo<OverviewDetailItem | null>(() => {
    if (!selectedDetail) return null;
    if (selectedDetail.kind !== "tier2") return selectedDetail;
    const cached = specsData.tier2Cache[`${selectedDetail.capsule.id}::${selectedDetail.slot.canonicalKey}`];
    if (!cached) return selectedDetail;
    return {
      ...selectedDetail,
      contentMarkdown: cached.contentMarkdown,
      revision: cached.revision,
    };
  }, [selectedDetail, specsData.tier2Cache]);

  if (!isOpen) return null;
  const h = createOverviewHandlers({ projectId, activeProjectRef, tier2SeqRef, specsData, setSelectedDetail });
  const hasDetail = selectedDetail !== null;
  const showMasterColumn = !hasDetail || !isNarrowViewport;
  const panelWidth = !hasDetail ? "min(380px, 100vw)" : isNarrowViewport ? "min(480px, 100vw)" : "min(860px, calc(100vw - 24px))";

  return (
    <aside ref={panelRef} role="dialog" data-testid="session-overview-panel" data-layout={hasDetail && !isNarrowViewport ? "master-detail" : "single"} aria-label={t("overview.panelTitle", "Tổng quan phiên thiết kế")} style={{ position: "fixed", top: 0, right: 0, bottom: 0, width: panelWidth, zIndex: PANEL_Z_INDEX, backgroundColor: "var(--bg-surface)", borderLeft: "1px solid var(--border-default)", boxShadow: "var(--shadow-lg)", display: "flex", flexDirection: "row", overflow: "hidden", transition: "width 160ms ease" }}>
      {showMasterColumn && (
        <div data-testid="session-overview-master-pane" style={{ width: hasDetail && !isNarrowViewport ? "312px" : "100%", flexShrink: 0, display: "flex", flexDirection: "column", overflow: "hidden", borderRight: hasDetail && !isNarrowViewport ? "1px solid var(--border-subtle)" : "none" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "9px 12px", borderBottom: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-elevated)" }}>
            <span style={{ fontSize: "12.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{t("overview.panelTitle", "Tổng quan phiên")}</span>
            <button type="button" data-testid="session-overview-close-btn" onClick={onClose} aria-label={t("common.close", "Đóng")} style={{ width: "22px", height: "22px", padding: 0, border: "none", background: "transparent", color: "var(--text-muted)", cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
              <BrandIcon name="x" size={ICON_MD} color="currentColor" />
            </button>
          </div>
          <div style={{ padding: "8px 10px", overflowY: "auto", flex: 1, display: "flex", flexDirection: "column", gap: "8px" }}>
            <SessionOverviewInputsSection
              projectId={projectId}
              isOpen={isOpen}
              onClosePanel={onClose}
              sessionAttachedFiles={attachedFiles}
              selectedFileName={selectedDetail?.kind === "input" ? selectedDetail.fileName : null}
              onSelectInputFile={(inputItem) => {
                tier2SeqRef.current += 1;
                setSelectedDetail({ kind: "input", ...inputItem });
              }}
            />
            <OverviewDeliverablesSection
              projectId={projectId}
              capsules={specsData.capsules}
              chatArtifacts={chatInsights.artifacts}
              selectedArtifactId={selectedDetail?.kind === "artifact" ? selectedDetail.artifact.id : null}
              savedArtifactIds={savedArtifactIds}
              savingArtifactId={savingArtifactId}
              onSelectArtifact={(art) => {
                tier2SeqRef.current += 1;
                setSelectedDetail({ kind: "artifact", artifact: art });
              }}
              onSaveArtifact={(art) => { void handleSaveArtifactToVault(art); }}
              onClose={onClose}
            />
            <OverviewSpecsSection
              specs={specsData.specs}
              capsules={specsData.capsules}
              tier2Cache={specsData.tier2Cache}
              expandedFolders={specsData.expandedFolders}
              loading={specsData.loading}
              selectedDetail={selectedDetail}
              onOpenTier1={h.openTier1}
              onToggleFolder={h.toggleFolder}
              onOpenTier2={(c, s) => { void h.openTier2(c, s); }}
            />
            <OverviewSkillsAndTasksSection skills={chatInsights.skills} tools={chatInsights.tools} queueSnap={queueSnap} activeTournamentRunCount={activeTournamentRunCount} />
          </div>
        </div>
      )}
      {liveDetailItem && (
        <SessionOverviewDetailPane
          projectId={projectId}
          activePortalKey={activePortalKey}
          activeScreenId={activeScreenId}
          item={liveDetailItem}
          specs={specsData.specs}
          isNarrowViewport={isNarrowViewport}
          onBack={() => setSelectedDetail(null)}
          onClosePanel={onClose}
          onSpecsUpdated={() => setRefreshTick((v) => v + 1)}
          savedArtifactHashes={savedArtifactIds}
          onArtifactSaved={(contentHash) => {
            setSavedArtifactIds((prev) => {
              const next = new Set(prev);
              next.add(contentHash);
              return next;
            });
          }}
          onTier2Saved={(capsuleId, canonicalKey, contentMarkdown, revision) => {
            specsData.setTier2Cache((prev) => ({
              ...prev,
              [`${capsuleId}::${canonicalKey}`]: { specKey: canonicalKey, revision, contentMarkdown },
            }));
            setSelectedDetail((prev) =>
              prev && prev.kind === "tier2" && prev.capsule.id === capsuleId && prev.slot.canonicalKey === canonicalKey
                ? { ...prev, contentMarkdown, revision }
                : prev
            );
          }}
        />
      )}
    </aside>
  );
};
