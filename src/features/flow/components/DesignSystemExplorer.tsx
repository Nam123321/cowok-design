// @story 17.11
// @implements AC-04, AC-05, AC-06 (Inline Step-2 Style & Design System Explorer Facade)
import React, { useMemo, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "../../../hooks/useTranslation";
import type { DesignSystemEntryDto, ListDesignSystemsResponse } from "../../../lib/validations/design-systems";
import { DesignSystemDetailPanel } from "./DesignSystemDetailPanel";
import { localizeDesignSystemCategory } from "./designSystemShowcaseHtml";
import {
  DS_PAGE_LIMIT,
  derivePreviewCssVars,
  formatDesignSystemAgentQuote,
  useDesignSystemActions,
  useDesignSystemCatalogLoader,
} from "./useDesignSystemExplorer";

export interface DesignSystemExplorerProps {
  projectId: string;
  initialData?: ListDesignSystemsResponse;
  recommendedSlugs?: string[];
  selectedShowcaseSlug?: string | null;
  compareSlugs?: string[];
  onSelectShowcaseEntry?: (entry: DesignSystemEntryDto | null) => void;
  onToggleCompareEntry?: (entry: DesignSystemEntryDto) => void;
  onClearCompareEntries?: () => void;
  onPreviewTokens?: (cssVars: Record<string, string>, label: string) => void;
  onQuoteToChat?: (text: string) => void;
}

const SEMIBOLD = 600;
const THUMB_FONT_WEIGHT = 700;
const THUMB_BAR_OPACITY = 0.45;
const ICON_SM = 12;
const ICON_STROKE = 1.85;
const CARD_SWATCH_LIMIT = 4;
const SWATCH_DOT_CARD_PX = 10;
const LIST_MAX_HEIGHT_PX = 220;

const CATEGORIES = [
  { id: "all", labelKey: "designSystems.catAll", fallback: "Tất cả" },
  { id: "ai", labelKey: "designSystems.catAi", fallback: "AI" },
  { id: "devtools", labelKey: "designSystems.catDevtools", fallback: "DevTools" },
  { id: "editorial", labelKey: "designSystems.catEditorial", fallback: "Editorial" },
  { id: "saas-workspace", labelKey: "designSystems.catSaas", fallback: "SaaS" },
  { id: "fintech", labelKey: "designSystems.catFintech", fallback: "Fintech" },
  { id: "automotive-hardware", labelKey: "designSystems.catHardware", fallback: "Phần cứng" },
  { id: "consumer", labelKey: "designSystems.catConsumer", fallback: "Consumer" },
] as const;

const DesignSystemMiniThumb: React.FC<{ entry: DesignSystemEntryDto }> = ({ entry }) => {
  const { t } = useTranslation();
  const p = entry.palette;
  const bg = p.backgroundHex || "var(--bg-canvas)";
  const surface = p.surfaceHex || "var(--bg-surface)";
  const primary = p.primaryHex || p.accentHex || "var(--action-primary)";
  const ink = p.textHex || "var(--text-primary)";
  return (
    <div
      data-testid={`design-system-thumb-${entry.slug}`}
      aria-hidden="true"
      style={{
        width: "44px", height: "32px", flexShrink: 0, borderRadius: "var(--radius-xs)", padding: "3px",
        backgroundColor: bg, border: "1px solid var(--border-default)",
        display: "flex", flexDirection: "column", justifyContent: "space-between", boxSizing: "border-box", overflow: "hidden",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "2px" }}>
        <span style={{ fontSize: "9px", fontWeight: THUMB_FONT_WEIGHT, lineHeight: 1, color: ink, fontFamily: entry.typography.headingFont }}>
          {t("designSystems.typeGlyphSample", "Aa")}
        </span>
        <span style={{ width: "10px", height: "4px", borderRadius: "var(--radius-pill)", backgroundColor: primary }} />
      </div>
      <div style={{ height: "11px", borderRadius: "var(--radius-xs)", backgroundColor: surface, border: "1px solid var(--border-subtle)", display: "flex", alignItems: "center", padding: "0 3px", gap: "2px" }}>
        <span style={{ width: "4px", height: "4px", borderRadius: "50%", backgroundColor: primary }} />
        <span style={{ flex: 1, height: "2px", borderRadius: "var(--radius-xs)", backgroundColor: ink, opacity: THUMB_BAR_OPACITY }} />
      </div>
    </div>
  );
};

const PLATFORMS = [
  { id: "all", labelKey: "designSystems.platAll", fallback: "Mọi nền tảng" },
  { id: "web", labelKey: "designSystems.platWeb", fallback: "Web" },
  { id: "mobile", labelKey: "designSystems.platMobile", fallback: "Mobile" },
  { id: "cross", labelKey: "designSystems.platCross", fallback: "Web+Mobile" },
] as const;

function resolvePlatformBadge(platforms?: string[]): string {
  const arr = platforms ?? ["web"];
  const w = arr.includes("web");
  const m = arr.includes("mobile");
  if (w && m) return "W+M";
  if (m) return "Mobile";
  return "Web";
}

export const DesignSystemCardItem: React.FC<{
  entry: DesignSystemEntryDto;
  isSelected: boolean;
  isApplied: boolean;
  isRecommended?: boolean;
  isCompared?: boolean;
  testId?: string;
  onSelect: (entry: DesignSystemEntryDto) => void;
  onToggleCompare?: (entry: DesignSystemEntryDto) => void;
}> = ({ entry, isSelected, isApplied, isRecommended, isCompared, testId, onSelect, onToggleCompare }) => {
  const { t } = useTranslation();
  return (
    <div
      style={{
        display: "flex", alignItems: "center", gap: "6px", width: "100%", padding: "5px 6px",
        borderRadius: "var(--radius-xs)", minWidth: 0, boxSizing: "border-box",
        border: isSelected ? "1px solid var(--action-primary)" : "1px solid var(--border-subtle)",
        backgroundColor: isSelected ? "var(--bg-selected)" : "var(--bg-workspace)",
      }}
    >
      <button
        type="button"
        data-testid={testId ?? `design-system-card-${entry.slug}`}
        onClick={() => onSelect(entry)}
        style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: "7px", padding: 0, border: "none", background: "transparent", textAlign: "left", cursor: "pointer" }}
      >
        <DesignSystemMiniThumb entry={entry} />
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "2px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "4px", minWidth: 0 }}>
            <span style={{ fontSize: "11px", fontWeight: SEMIBOLD, color: "var(--text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{entry.title}</span>
            {isRecommended && <span style={{ fontSize: "9px", padding: "0 4px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-selected)", border: "1px solid var(--action-primary)", color: "var(--action-primary)", flexShrink: 0 }}>{t("designSystems.agentRecommendedBadge", "Agent gợi ý")}</span>}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "5px", fontSize: "9.5px", color: "var(--text-muted)", minWidth: 0 }}>
            <span style={{ color: isApplied ? "var(--state-success)" : "var(--text-secondary)", flexShrink: 0 }}>{isApplied ? "✓" : localizeDesignSystemCategory(entry.category, t)}</span>
            <span style={{ fontSize: "8.5px", padding: "0 4px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-surface)", border: "1px solid var(--border-subtle)", color: "var(--text-secondary)", flexShrink: 0 }}>{resolvePlatformBadge(entry.platforms)}</span>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{entry.typography.headingFont.split(",")[0]}</span>
          </div>
        </div>
      </button>
      {onToggleCompare && (
        <button
          type="button"
          data-testid={`design-system-compare-toggle-${entry.slug}`}
          aria-pressed={Boolean(isCompared)}
          onClick={() => onToggleCompare(entry)}
          style={{ height: "20px", padding: "0 6px", borderRadius: "var(--radius-pill)", border: isCompared ? "1px solid var(--action-primary)" : "1px solid var(--border-subtle)", backgroundColor: isCompared ? "var(--bg-selected)" : "var(--bg-surface)", color: isCompared ? "var(--action-primary)" : "var(--text-secondary)", fontSize: "9.5px", fontWeight: SEMIBOLD, cursor: "pointer", flexShrink: 0 }}
        >
          {isCompared ? t("designSystems.compareActive", "Đang so sánh") : t("designSystems.compareBtn", "So sánh")}
        </button>
      )}
    </div>
  );
};

export const DesignSystemPagination: React.FC<{ offset: number; totalCount: number; onChangeOffset: (next: number) => void }> = ({ offset, totalCount, onChangeOffset }) => {
  const { t } = useTranslation();
  if (totalCount <= DS_PAGE_LIMIT) return null;
  const currentPage = Math.floor(offset / DS_PAGE_LIMIT) + 1;
  const totalPages = Math.max(1, Math.ceil(totalCount / DS_PAGE_LIMIT));
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "10px", color: "var(--text-muted)" }}>
      <button type="button" disabled={offset === 0} onClick={() => onChangeOffset(Math.max(0, offset - DS_PAGE_LIMIT))} style={{ height: "20px", padding: "0 7px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)", color: "var(--text-secondary)", cursor: offset === 0 ? "not-allowed" : "pointer" }}>{t("common.prev", "Trước")}</button>
      <span>{`${currentPage} / ${totalPages}`}</span>
      <button type="button" disabled={offset + DS_PAGE_LIMIT >= totalCount} onClick={() => onChangeOffset(offset + DS_PAGE_LIMIT)} style={{ height: "20px", padding: "0 7px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)", color: "var(--text-secondary)", cursor: offset + DS_PAGE_LIMIT >= totalCount ? "not-allowed" : "pointer" }}>{t("common.next", "Sau")}</button>
    </div>
  );
};

export const DesignSystemFilterHeader: React.FC<{
  query: string;
  category: string;
  platform: string;
  totalCount: number;
  loadError: string | null;
  searchTestId?: string;
  onChangeQuery: (q: string) => void;
  onChangeCategory: (c: string) => void;
  onChangePlatform: (p: string) => void;
}> = ({ query, category, platform, totalCount, loadError, searchTestId, onChangeQuery, onChangeCategory, onChangePlatform }) => {
  const { t } = useTranslation();
  const searchPlaceholder = t("designSystems.searchPlaceholder", "Tìm hệ thiết kế (Linear, Stripe, Notion...)");
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "5px", fontSize: "11px", fontWeight: SEMIBOLD, color: "var(--text-primary)" }}>
          <BrandIcon name="sparkles" size={ICON_SM} strokeWidth={ICON_STROKE} color="var(--action-primary)" />
          <span>{t("designSystems.explorerTitle", "Thư viện Design System")}</span>
        </span>
        <span style={{ fontSize: "10px", fontFamily: "var(--font-mono)", color: "var(--text-muted)" }}>{`${totalCount}`}</span>
      </div>
      <input
        type="search"
        data-testid={searchTestId ?? "design-system-search-input"}
        aria-label={searchPlaceholder}
        value={query}
        onChange={(e) => onChangeQuery(e.target.value)}
        placeholder={searchPlaceholder}
        style={{ width: "100%", boxSizing: "border-box", height: "26px", padding: "0 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)", fontSize: "11px" }}
      />
      <div data-testid="design-system-platform-strip" style={{ display: "flex", gap: "4px", overflowX: "auto", paddingBottom: "1px" }}>
        {PLATFORMS.map((pl) => (
          <button key={pl.id} type="button" data-testid={`design-system-plat-${pl.id}`} onClick={() => onChangePlatform(pl.id)} style={{ flexShrink: 0, height: "19px", padding: "0 7px", borderRadius: "var(--radius-xs)", border: platform === pl.id ? "1px solid var(--action-primary)" : "1px solid var(--border-subtle)", backgroundColor: platform === pl.id ? "var(--bg-selected)" : "var(--bg-surface)", color: platform === pl.id ? "var(--action-primary)" : "var(--text-secondary)", fontSize: "9.5px", fontWeight: SEMIBOLD, cursor: "pointer" }}>
            {t(pl.labelKey, pl.fallback)}
          </button>
        ))}
      </div>
      <div data-testid="design-system-category-strip" style={{ display: "flex", gap: "4px", overflowX: "auto", paddingBottom: "2px" }}>
        {CATEGORIES.map((cat) => (
          <button key={cat.id} type="button" data-testid={`design-system-cat-${cat.id}`} onClick={() => onChangeCategory(cat.id)} style={{ flexShrink: 0, height: "20px", padding: "0 7px", borderRadius: "var(--radius-pill)", border: category === cat.id ? "1px solid var(--action-primary)" : "1px solid var(--border-subtle)", backgroundColor: category === cat.id ? "var(--bg-selected)" : "var(--bg-surface)", color: category === cat.id ? "var(--action-primary)" : "var(--text-secondary)", fontSize: "10px", fontWeight: SEMIBOLD, cursor: "pointer" }}>
            {t(cat.labelKey, cat.fallback)}
          </button>
        ))}
      </div>
      {loadError && <div role="alert" style={{ fontSize: "10px", color: "var(--state-warning)" }}>{loadError}</div>}
    </>
  );
};

export const DesignSystemExplorer: React.FC<DesignSystemExplorerProps> = ({
  projectId, initialData, recommendedSlugs = [], selectedShowcaseSlug, compareSlugs = [],
  onSelectShowcaseEntry, onToggleCompareEntry, onClearCompareEntries, onPreviewTokens, onQuoteToChat,
}) => {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [platform, setPlatform] = useState("all");
  const [offset, setOffset] = useState(0);
  const { displayedItems, totalCount, loadError } = useDesignSystemCatalogLoader({ initialData, query, category, platform, offset });
  const actions = useDesignSystemActions({ projectId, initialData, onPreviewTokens });
  const recSet = useMemo(() => new Set(recommendedSlugs), [recommendedSlugs]);
  const sortedItems = useMemo(() => {
    if (recSet.size === 0) return displayedItems;
    return [...displayedItems].sort((a, b) => Number(recSet.has(b.slug)) - Number(recSet.has(a.slug)));
  }, [displayedItems, recSet]);

  const handleCardSelect = (entry: DesignSystemEntryDto) => {
    actions.selectCard(entry);
    onPreviewTokens?.(derivePreviewCssVars(entry), entry.title);
    onSelectShowcaseEntry?.(entry);
  };
  const activeSlug = selectedShowcaseSlug ?? actions.selectedEntry?.slug ?? null;

  return (
    <div data-testid="design-system-explorer" style={{ display: "flex", flexDirection: "column", gap: "7px", padding: "8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-canvas)" }}>
      <DesignSystemFilterHeader query={query} category={category} platform={platform} totalCount={totalCount} loadError={loadError} onChangeQuery={(nextQ) => { setQuery(nextQ); setOffset(0); }} onChangeCategory={(nextCat) => { setCategory(nextCat); setOffset(0); }} onChangePlatform={(nextPlat) => { setPlatform(nextPlat); setOffset(0); }} />
      {compareSlugs.length > 0 && (
        <div data-testid="design-system-compare-bar" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", fontSize: "10px", padding: "4px 6px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-selected)", color: "var(--action-primary)" }}>
          <span>{`${t("designSystems.compareActive", "Đang so sánh")}: ${compareSlugs.length}/3 · ${t("designSystems.compareLimitHint", "Tối đa 3 hệ song song")}`}</span>
          {onClearCompareEntries && <button type="button" onClick={onClearCompareEntries} style={{ border: "none", background: "transparent", color: "var(--text-secondary)", fontSize: "10px", cursor: "pointer", textDecoration: "underline", whiteSpace: "nowrap", flexShrink: 0 }}>{t("designSystems.compareClearBtn", "Xóa so sánh")}</button>}
        </div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: "5px", maxHeight: `${LIST_MAX_HEIGHT_PX}px`, overflowY: "auto" }}>
        {sortedItems.length === 0 ? (
          <div style={{ fontSize: "10.5px", color: "var(--text-muted)", padding: "6px 2px" }}>{t("designSystems.emptySearch", "Không tìm thấy hệ thiết kế phù hợp.")}</div>
        ) : sortedItems.map((entry) => (
          <DesignSystemCardItem key={entry.slug} entry={entry} isSelected={activeSlug === entry.slug} isApplied={actions.appliedSlug === entry.slug} isRecommended={recSet.has(entry.slug)} isCompared={compareSlugs.includes(entry.slug)} onSelect={handleCardSelect} onToggleCompare={onToggleCompareEntry} />
        ))}
      </div>
      <DesignSystemPagination offset={offset} totalCount={totalCount} onChangeOffset={setOffset} />
      {!onSelectShowcaseEntry && actions.selectedEntry && (
        <DesignSystemDetailPanel entry={actions.selectedEntry} busyAction={actions.busyAction} lockConflict={actions.lockConflict} feedbackMsg={actions.feedbackMsg} actionError={actions.actionError} onTryCanvas={() => { void actions.tryCanvas(); }} onApplyProject={(ovr) => { void actions.applyProject(ovr); }} onCancelConflict={() => actions.setLockConflict(false)} onSendAgent={() => onQuoteToChat?.(formatDesignSystemAgentQuote(actions.selectedEntry!))} onClose={() => actions.setSelectedEntry(null)} />
      )}
    </div>
  );
};
