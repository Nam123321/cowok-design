// @story 16.4
// @implements AC-03 (User Lesson & Reference Library with AdvancedFilterBar [5.22], RightDrawer [5.25], Zone-2 Pin & CowokToast [5.12])
import React, { useMemo, useRef, useState } from "react";
import { apiCraftGovernance } from "../../api/craft-governance";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { CowokToast } from "../../components/ui/CowokToast";
import { useFormatter } from "../../hooks/useFormatter";
import { useTranslation } from "../../hooks/useTranslation";
import type { CraftLessonSummary } from "../../lib/validations/plugin-center";
import {
  type LessonLibraryPort,
  useCraftLessonsFetch,
  useEscapeDismiss,
  useLessonReader,
  useSearchFocusShortcut,
  useZone2LessonPins,
} from "./hooks/useLessonLibrary";
import { sanitizeLearnMarkdownPreview } from "./sanitizeMarkdownPreview";
import "./plugins.css";

const HEADER_ICON_SIZE = 14;
const CLOSE_ICON_SIZE = 12;
const DRAWER_Z_INDEX = 9990;
const BACKDROP_Z_INDEX = DRAWER_Z_INDEX - 1;
const HASH_PREVIEW_CHARS = 12;

export type { LessonLibraryPort };

export interface LessonLibraryPanelProps {
  projectId: string;
  activeSessionId?: string;
  port?: LessonLibraryPort;
  onPinZone2?: (lesson: CraftLessonSummary) => void;
  onUnpinZone2?: (slug: string) => void;
}

const DRAWER_STYLE: React.CSSProperties = {
  position: "fixed",
  top: 0,
  right: 0,
  bottom: 0,
  width: "460px",
  maxWidth: "100vw",
  backgroundColor: "var(--bg-surface)",
  borderLeft: "1px solid var(--border-subtle)",
  boxShadow: "var(--shadow-lg)",
  zIndex: DRAWER_Z_INDEX,
  display: "flex",
  flexDirection: "column",
  fontFamily: "var(--font-sans)",
};

function collectStageAffinities(lessons: CraftLessonSummary[]): string[] {
  const seen = new Set<string>();
  for (const item of lessons) {
    const val = item.stageAffinity.trim();
    if (val) seen.add(val);
  }
  return ["all", ...Array.from(seen).sort()];
}

function filterLessons(
  lessons: CraftLessonSummary[],
  stageFilter: string,
  searchTerm: string
): CraftLessonSummary[] {
  const q = searchTerm.trim().toLowerCase();
  return lessons.filter((lesson) => {
    if (!lesson.userGuideVisible) return false;
    const stageOk =
      stageFilter === "all" || lesson.stageAffinity.trim().toLowerCase() === stageFilter.toLowerCase();
    if (!stageOk) return false;
    if (!q) return true;
    return (
      lesson.slug.toLowerCase().includes(q) ||
      lesson.title.toLowerCase().includes(q) ||
      lesson.description.toLowerCase().includes(q) ||
      lesson.stageAffinity.toLowerCase().includes(q)
    );
  });
}

const LessonFilterBar: React.FC<{
  stages: string[];
  activeStage: string;
  searchTerm: string;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  onStageChange: (stage: string) => void;
  onSearchChange: (q: string) => void;
}> = ({ stages, activeStage, searchTerm, searchInputRef, onStageChange, onSearchChange }) => {
  const { t } = useTranslation();
  return (
    <div className="plugin-eco-card" data-pattern="AdvancedFilterBar-5.22" data-testid="lesson-library-filter-bar">
      <div className="plugin-eco-inline-bar">
        <BrandIcon name="search" size={CLOSE_ICON_SIZE} color="var(--text-muted)" />
        <input
          ref={searchInputRef}
          type="search"
          className="plugin-eco-rationale-input"
          data-testid="lesson-library-search-input"
          value={searchTerm}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={t("lessonLibrary.searchPlaceholder", "Filter craft lessons (⌘F)...")}
          aria-label={t("lessonLibrary.searchPlaceholder", "Filter craft lessons")}
        />
      </div>
      <div className="plugin-eco-tabs" role="group" aria-label={t("lessonLibrary.stageFilterAria", "Stage affinity filter")}>
        {stages.map((stage) => (
          <button
            key={stage}
            type="button"
            data-testid={`lesson-stage-chip-${stage}`}
            className={`plugin-eco-tab ${activeStage === stage ? "plugin-eco-tab-active" : ""}`}
            onClick={() => onStageChange(stage)}
          >
            {stage === "all" ? t("lessonLibrary.stageAll", "All stages") : stage}
          </button>
        ))}
      </div>
    </div>
  );
};

const LessonDrawerHeader: React.FC<{ title: string; onClose: () => void }> = ({ title, onClose }) => {
  const { t } = useTranslation();
  return (
    <div className="plugin-eco-header" style={{ padding: "14px 16px", borderBottom: "1px solid var(--border-subtle)" }}>
      <div className="plugin-eco-title-group">
        <BrandIcon name="draft" size={HEADER_ICON_SIZE} color="var(--action-primary)" />
        <h3 className="plugin-eco-title">{title}</h3>
      </div>
      <button
        type="button"
        className="plugin-eco-btn"
        data-testid="lesson-reader-close-btn"
        aria-label={t("common.close", "Close")}
        onClick={onClose}
      >
        <BrandIcon name="close" size={CLOSE_ICON_SIZE} color="currentColor" />
      </button>
    </div>
  );
};

const LessonDrawerBody: React.FC<{
  lesson: CraftLessonSummary;
  markdown: string;
  loadingDetail: boolean;
  tier1Hash: string;
}> = ({ lesson, markdown, loadingDetail, tier1Hash }) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatter();
  const safeBody = sanitizeLearnMarkdownPreview(markdown || lesson.description);
  return (
    <div style={{ flex: 1, overflowY: "auto", padding: "14px 16px", display: "flex", flexDirection: "column", gap: "10px" }}>
      <div className="plugin-eco-actions">
        <span className="plugin-eco-badge">{lesson.stageAffinity}</span>
        <span className="plugin-eco-badge">{`~${formatNumber(lesson.tokenCostEstimate)} ${t("lessonLibrary.tokensUnit", "tok")}`}</span>
        <span className="plugin-eco-badge">{lesson.relPath}</span>
      </div>
      {tier1Hash && (
        <div className="plugin-eco-state-box" data-testid="lesson-drawer-zone1-notice">
          {t("lessonLibrary.zone1PreservedNotice", "Zone 2 injection preserves Zone 1 prefix hash")}:{" "}
          {tier1Hash.slice(0, HASH_PREVIEW_CHARS)}
        </div>
      )}
      {loadingDetail ? (
        <div className="plugin-eco-state-box" data-testid="lesson-reader-loading">
          {t("lessonLibrary.loadingDetail", "Loading lesson markdown...")}
        </div>
      ) : (
        <pre className="plugin-eco-markdown-preview" data-testid="lesson-reader-markdown">
          {safeBody}
        </pre>
      )}
    </div>
  );
};

const LessonReaderDrawer: React.FC<{
  lesson: CraftLessonSummary | null;
  markdown: string;
  loadingDetail: boolean;
  isPinned: boolean;
  tier1Hash: string;
  onClose: () => void;
  onPinZone2: (lesson: CraftLessonSummary) => void;
  onUnpinZone2: (slug: string) => void;
}> = ({ lesson, markdown, loadingDetail, isPinned, tier1Hash, onClose, onPinZone2, onUnpinZone2 }) => {
  const { t } = useTranslation();
  useEscapeDismiss(Boolean(lesson), onClose);
  if (!lesson) return null;
  return (
    <>
      <div role="presentation" onClick={onClose} style={{ position: "fixed", inset: 0, backgroundColor: "var(--bg-overlay)", zIndex: BACKDROP_Z_INDEX }} />
      <aside role="dialog" aria-modal="true" aria-label={lesson.title} data-pattern="RightDrawer-5.25" data-testid="lesson-reader-drawer" style={DRAWER_STYLE}>
        <LessonDrawerHeader title={lesson.title} onClose={onClose} />
        <LessonDrawerBody lesson={lesson} markdown={markdown} loadingDetail={loadingDetail} tier1Hash={tier1Hash} />
        <div className="plugin-eco-card-row" style={{ padding: "12px 16px", borderTop: "1px solid var(--border-subtle)" }}>
          {isPinned ? (
            <button type="button" className="plugin-eco-btn" data-testid="lesson-library-unpin-zone2-btn" onClick={() => onUnpinZone2(lesson.slug)}>
              {t("lessonLibrary.unpinZone2Btn", "Gỡ khỏi phiên (Zone 2)")}
            </button>
          ) : (
            <button type="button" className="plugin-eco-btn plugin-eco-btn-primary" data-testid="lesson-library-pin-zone2-btn" onClick={() => onPinZone2(lesson)}>
              {t("lessonLibrary.pinZone2Btn", "Áp dụng vào phiên (Zone 2)")}
            </button>
          )}
          <button type="button" className="plugin-eco-btn" onClick={onClose}>
            {t("common.close", "Close")}
          </button>
        </div>
      </aside>
    </>
  );
};

const LessonLibraryHeader: React.FC<{
  visibleCount: number;
  tier1Hash: string;
  loading: boolean;
  onReload: () => void;
}> = ({ visibleCount, tier1Hash, loading, onReload }) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatter();
  return (
    <div className="plugin-eco-header">
      <div className="plugin-eco-title-group">
        <BrandIcon name="draft" size={HEADER_ICON_SIZE} color="var(--action-primary)" />
        <h3 className="plugin-eco-title">{t("lessonLibrary.panelTitle", "Craft Lesson & Reference Library")}</h3>
        <span className="plugin-eco-badge">{formatNumber(visibleCount)}</span>
      </div>
      <div className="plugin-eco-actions">
        {tier1Hash && (
          <span className="plugin-eco-badge" data-testid="lesson-library-zone1-hash">
            {`${t("lessonLibrary.zone1ShaLabel", "Zone 1 SHA")}: ${tier1Hash.slice(0, HASH_PREVIEW_CHARS)}`}
          </span>
        )}
        <button type="button" className="plugin-eco-btn" disabled={loading} onClick={onReload}>
          {t("plugins.refreshBtn", "Refresh")}
        </button>
      </div>
    </div>
  );
};

const LessonLibraryBody: React.FC<{
  lessons: CraftLessonSummary[];
  pinnedSlugs: string[];
  loading: boolean;
  onOpenLesson: (lesson: CraftLessonSummary) => void;
}> = ({ lessons, pinnedSlugs, loading, onOpenLesson }) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatter();
  if (loading && lessons.length === 0) {
    return (
      <div className="plugin-eco-state-box" data-testid="lesson-library-loading">
        {t("lessonLibrary.loadingList", "Loading design craft lessons...")}
      </div>
    );
  }
  if (lessons.length === 0) {
    return (
      <div className="plugin-eco-state-box" data-testid="lesson-library-empty">
        {t("lessonLibrary.emptyList", "No lessons match the selected stage or query.")}
      </div>
    );
  }
  return (
    <div className="plugin-eco-chip-grid">
      {lessons.map((lesson) => (
        <div key={lesson.slug} className="plugin-eco-chip-card" data-testid={`lesson-card-${lesson.slug}`}>
          <div className="plugin-eco-card-row">
            <button type="button" className="plugin-eco-btn" data-testid={`lesson-open-btn-${lesson.slug}`} onClick={() => onOpenLesson(lesson)}>
              {lesson.title}
            </button>
            <span className="plugin-eco-badge">{lesson.stageAffinity}</span>
          </div>
          <div className="plugin-eco-meta">{lesson.description}</div>
          <div className="plugin-eco-card-row">
            <span className="plugin-eco-meta">{`~${formatNumber(lesson.tokenCostEstimate)} ${t("lessonLibrary.tokensUnit", "tok")}`}</span>
            {pinnedSlugs.includes(lesson.slug) && (
              <span className="plugin-eco-badge plugin-eco-badge-active">
                {t("lessonLibrary.zone2PinnedBadge", "Zone 2")}
              </span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
};

const Zone2PinnedStrip: React.FC<{ slugs: string[]; onUnpin: (slug: string) => void }> = ({ slugs, onUnpin }) => {
  const { t } = useTranslation();
  if (slugs.length === 0) return null;
  return (
    <div className="plugin-eco-actions" data-testid="lesson-library-zone2-pinned">
      <span className="plugin-eco-meta">{t("lessonLibrary.zone2ActiveLabel", "Zone 2 Session")}:</span>
      {slugs.map((slug) => (
        <span key={slug} className="plugin-eco-badge plugin-eco-badge-active" style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
          <span>{slug}</span>
          <button
            type="button"
            data-testid={`lesson-unpin-chip-${slug}`}
            aria-label={`${t("lessonLibrary.unpinZone2Btn", "Gỡ khỏi phiên (Zone 2)")} ${slug}`}
            onClick={() => onUnpin(slug)}
            style={{ border: "none", background: "transparent", color: "inherit", cursor: "pointer", padding: 0, lineHeight: 1 }}
          >
            ×
          </button>
        </span>
      ))}
    </div>
  );
};

export const LessonLibraryPanel: React.FC<LessonLibraryPanelProps> = ({
  projectId,
  activeSessionId,
  port = apiCraftGovernance,
  onPinZone2,
  onUnpinZone2,
}) => {
  const { t } = useTranslation();
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [stageFilter, setStageFilter] = useState("all");
  const [searchTerm, setSearchTerm] = useState("");
  const data = useCraftLessonsFetch(port);
  const reader = useLessonReader(port);
  const pins = useZone2LessonPins(projectId, activeSessionId, onPinZone2, onUnpinZone2);
  useSearchFocusShortcut(searchInputRef);

  const stages = useMemo(() => collectStageAffinities(data.lessons), [data.lessons]);
  const visibleLessons = useMemo(
    () => filterLessons(data.lessons, stageFilter, searchTerm),
    [data.lessons, stageFilter, searchTerm]
  );

  return (
    <section className="plugin-eco-section" data-testid="lesson-library-panel">
      <LessonLibraryHeader visibleCount={visibleLessons.length} tier1Hash={data.tier1Hash} loading={data.loading} onReload={() => void data.reload()} />
      <Zone2PinnedStrip slugs={pins.pinnedSlugs} onUnpin={pins.handleUnpinZone2} />
      <LessonFilterBar stages={stages} activeStage={stageFilter} searchTerm={searchTerm} searchInputRef={searchInputRef} onStageChange={setStageFilter} onSearchChange={setSearchTerm} />
      {data.error && (
        <div className="plugin-eco-error-box" role="alert" data-testid="lesson-library-error">
          <span>{data.error}</span>
          <button type="button" className="plugin-eco-btn" onClick={() => void data.reload()}>{t("plugins.retryBtn", "Retry")}</button>
        </div>
      )}
      <LessonLibraryBody lessons={visibleLessons} pinnedSlugs={pins.pinnedSlugs} loading={data.loading} onOpenLesson={(l) => void reader.openLesson(l)} />
      <LessonReaderDrawer
        lesson={reader.selectedLesson}
        markdown={reader.detailMarkdown}
        loadingDetail={reader.loadingDetail}
        isPinned={reader.selectedLesson ? pins.pinnedSlugs.includes(reader.selectedLesson.slug) : false}
        tier1Hash={data.tier1Hash}
        onClose={reader.closeLesson}
        onPinZone2={pins.handlePinZone2}
        onUnpinZone2={pins.handleUnpinZone2}
      />
      {pins.toast && <CowokToast tone={pins.toast.tone} message={pins.toast.message} testId="lesson-library-zone2-toast" bottomOffset="raised" onDismiss={pins.dismissToast} />}
    </section>
  );
};
