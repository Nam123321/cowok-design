// @story 02.4, 17.5
// @implements Interactive Visual Specimen + Code Preview Card for Component Gallery Drawer
import React, { useEffect, useRef, useState } from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useTranslation } from "../../hooks/useTranslation";

export interface GalleryCardItem {
  slug: string;
  title: string;
  category: string;
  rationale: string;
  sourcePath?: string;
  codeSnippet?: string;
  badgeLabel?: string;
  isQuarantined?: boolean;
  isPromoted: boolean;
  canTogglePromotion: boolean;
}

const ICON_SIZE_XS = 11;
const ICON_STROKE = 1.85;
const SEMIBOLD_WEIGHT = 600;
const COPY_RESET_MS = 1600;

function resolveSpecimenCode(item: GalleryCardItem): string {
  const s = item.slug.toLowerCase();
  if (s.includes("drawer") || s.includes("master-detail")) {
    return `<RightDrawer open={open} onClose={() => setOpen(false)} title="${item.title}">
  <DetailSummaryPanel />
</RightDrawer>`;
  }
  if (s.includes("datatable") || s.includes("table") || s.includes("filter")) {
    return `<AdvancedFilterBar query={q} onChange={setQ} />
<DataTableView columns={cols} rows={rows} emptyState={<EmptyAction />} />`;
  }
  if (s.includes("modal") || s.includes("confirm") || s.includes("toast")) {
    return `<ConfirmModal open={confirming} tone="danger" onConfirm={handleSubmit} />
<CowokToast tone="success" message="Saved changes" />`;
  }
  if (s.includes("substate")) {
    return `<StateBoundary status={status} skeleton={<SkeletonCard />} empty={<EmptyCTA />} error={<RetryBanner />} />`;
  }
  if (s.includes("hero")) {
    return `<section className="hero-narrative">
  <h1>Value Proposition</h1>
  <button className="cowok-btn cowok-btn-primary">Get Started</button>
</section>`;
  }
  if (s.includes("bento")) {
    return `<div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "12px" }}>
  <BentoMetricCard span={2} />
  <BentoProofCard />
</div>`;
  }
  return `<div data-component="${item.slug}" className="cowok-surface-card">
  <strong>${item.title}</strong>
  <p>${item.rationale || item.category}</p>
</div>`;
}

const SpecimenMiniPreview: React.FC<{ slug: string; title: string }> = ({ slug, title }) => {
  const [active, setActive] = useState(false);
  const s = slug.toLowerCase();

  if (s.includes("drawer") || s.includes("master-detail")) {
    return (
      <div style={{ position: "relative", height: "54px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-canvas)", overflow: "hidden", display: "flex", alignItems: "center", padding: "6px 8px" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "4px", width: "55%" }}>
          <span style={{ height: "6px", width: "75%", borderRadius: "2px", backgroundColor: "var(--border-default)" }} />
          <span style={{ height: "5px", width: "55%", borderRadius: "2px", backgroundColor: "var(--border-subtle)" }} />
          <button type="button" onClick={() => setActive((v) => !v)} style={{ alignSelf: "flex-start", fontSize: "9px", padding: "1px 5px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-selected)", color: "var(--action-primary)", cursor: "pointer" }}>
            {active ? "Đóng" : "Xem"}
          </button>
        </div>
        <div style={{ position: "absolute", top: "4px", bottom: "4px", right: "4px", width: active ? "52%" : "36%", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-surface)", boxShadow: "var(--shadow-sm)", transition: "width 180ms ease", padding: "4px 6px", display: "flex", flexDirection: "column", gap: "3px" }}>
          <span style={{ height: "5px", width: "80%", borderRadius: "2px", backgroundColor: "var(--action-primary)", opacity: 0.7 }} />
          <span style={{ height: "4px", width: "60%", borderRadius: "2px", backgroundColor: "var(--border-default)" }} />
        </div>
      </div>
    );
  }

  if (s.includes("datatable") || s.includes("table") || s.includes("chart")) {
    return (
      <div style={{ height: "54px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-canvas)", padding: "5px 7px", display: "flex", flexDirection: "column", gap: "4px" }}>
        <div style={{ display: "flex", gap: "4px", alignItems: "center" }}>
          <span style={{ flex: 1, height: "9px", borderRadius: "2px", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)" }} />
          <button type="button" onClick={() => setActive((v) => !v)} style={{ height: "11px", fontSize: "8px", padding: "0 4px", borderRadius: "2px", border: "none", backgroundColor: active ? "var(--action-primary)" : "var(--bg-selected)", color: active ? "var(--action-primary-fg)" : "var(--action-primary)", cursor: "pointer" }}>
            Lọc
          </button>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr", gap: "4px" }}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <span key={i} style={{ height: "6px", borderRadius: "2px", backgroundColor: i % 3 === 0 ? "var(--text-muted)" : "var(--border-default)", opacity: active && i > 2 ? 0.35 : 0.75, transition: "opacity 160ms ease" }} />
          ))}
        </div>
      </div>
    );
  }

  if (s.includes("modal") || s.includes("confirm") || s.includes("toast") || s.includes("substate")) {
    return (
      <div style={{ height: "54px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-canvas)", padding: "6px 8px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
        <div style={{ display: "flex", gap: "3px" }}>
          {["DEFAULT", "LOADING", "EMPTY"].map((tag, idx) => (
            <span key={tag} style={{ fontSize: "8px", padding: "2px 4px", borderRadius: "2px", border: idx === (active ? 1 : 0) ? "1px solid var(--action-primary)" : "1px solid var(--border-subtle)", backgroundColor: idx === (active ? 1 : 0) ? "var(--bg-selected)" : "var(--bg-surface)", color: idx === (active ? 1 : 0) ? "var(--action-primary)" : "var(--text-secondary)" }}>
              {tag}
            </span>
          ))}
        </div>
        <button type="button" onClick={() => setActive((v) => !v)} style={{ fontSize: "8.5px", padding: "3px 6px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", cursor: "pointer", transform: active ? "scale(0.95)" : "scale(1)", transition: "transform 150ms ease" }}>
          {active ? "✓ OK" : "Thử"}
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setActive((v) => !v)}
      style={{
        width: "100%",
        height: "54px",
        borderRadius: "var(--radius-xs)",
        border: active ? "1px solid var(--action-primary)" : "1px solid var(--border-subtle)",
        backgroundColor: active ? "var(--bg-selected)" : "var(--bg-canvas)",
        padding: "6px 10px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "8px",
        cursor: "pointer",
        textAlign: "left",
        transition: "background-color 160ms ease, border-color 160ms ease, transform 160ms ease",
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: "3px", minWidth: 0 }}>
        <span style={{ fontSize: "10.5px", fontWeight: SEMIBOLD_WEIGHT, color: "var(--text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {title}
        </span>
        <span style={{ height: "4px", width: active ? "96px" : "68px", borderRadius: "2px", backgroundColor: "var(--action-primary)", opacity: 0.65, transition: "width 180ms ease" }} />
      </div>
      <span style={{ fontSize: "9px", padding: "2px 6px", borderRadius: "var(--radius-pill)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--action-primary)", flexShrink: 0 }}>
        {active ? "Active" : "Live"}
      </span>
    </button>
  );
};

export const ComponentGallerySpecimenCard: React.FC<{
  item: GalleryCardItem;
  onTogglePromotion?: (item: GalleryCardItem) => void;
}> = ({ item, onTogglePromotion }) => {
  const { t } = useTranslation();
  const [viewMode, setViewMode] = useState<"visual" | "code">("visual");
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
  }, []);

  const codeSnippet = item.codeSnippet ?? resolveSpecimenCode(item);
  const handleCopy = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(codeSnippet).catch(() => undefined);
    }
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopied(false), COPY_RESET_MS);
  };

  return (
    <li
      data-testid={`pattern-item-${item.slug}`}
      style={{
        minWidth: 0,
        maxWidth: "100%",
        boxSizing: "border-box",
        padding: "10px",
        borderRadius: "var(--radius-sm)",
        border: "1px solid var(--border-subtle)",
        backgroundColor: "var(--bg-workspace)",
        display: "flex",
        flexDirection: "column",
        gap: "7px",
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "8px" }}>
        <div style={{ minWidth: 0 }}>
          <strong style={{ display: "block", fontSize: "12px", fontWeight: SEMIBOLD_WEIGHT, color: "var(--text-primary)" }}>
            {item.title}
          </strong>
          {item.rationale && (
            <div style={{ fontSize: "10.5px", color: "var(--text-secondary)", marginTop: "2px" }}>
              {item.rationale}
            </div>
          )}
        </div>
        {item.isQuarantined ? (
          <span style={{ fontSize: "10.5px", fontWeight: 500, padding: "1px 6px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--state-warning-soft)", color: "var(--state-warning)", flexShrink: 0 }}>
            {t("ssot.patterns.pending", "Pending review")}
          </span>
        ) : (
          <span style={{ fontSize: "10px", fontWeight: SEMIBOLD_WEIGHT, padding: "1px 6px", borderRadius: "var(--radius-pill)", backgroundColor: item.isPromoted ? "var(--state-success-soft, var(--bg-selected))" : "var(--bg-surface)", color: item.isPromoted ? "var(--state-success)" : "var(--text-secondary)", border: "1px solid var(--border-subtle)", flexShrink: 0 }}>
            {item.isPromoted ? t("ssot.patterns.synced", "Đã khóa") : (item.badgeLabel ?? item.category)}
          </span>
        )}
      </div>

      {viewMode === "visual" ? (
        <SpecimenMiniPreview slug={item.slug} title={item.title} />
      ) : (
        <pre
          data-testid={`gallery-code-block-${item.slug}`}
          style={{
            margin: 0,
            padding: "8px",
            borderRadius: "var(--radius-xs)",
            border: "1px solid var(--border-default)",
            backgroundColor: "var(--bg-canvas)",
            color: "var(--text-primary)",
            fontSize: "10px",
            fontFamily: "var(--font-mono)",
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
            overflowX: "auto",
            minWidth: 0,
            maxWidth: "100%",
            boxSizing: "border-box",
            lineHeight: 1.4,
          }}
        >
          {codeSnippet}
        </pre>
      )}

      {item.sourcePath && (
        <div style={{ fontSize: "10.5px", fontFamily: "var(--font-mono)", color: "var(--text-muted)", wordBreak: "break-all" }}>
          {item.sourcePath}
        </div>
      )}

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", flexWrap: "wrap" }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "2px", padding: "2px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)" }}>
          <button
            type="button"
            data-testid={`gallery-mode-visual-${item.slug}`}
            aria-pressed={viewMode === "visual"}
            onClick={() => setViewMode("visual")}
            style={{
              height: "20px", padding: "0 7px", borderRadius: "var(--radius-xs)", border: "none", fontSize: "10px", fontWeight: SEMIBOLD_WEIGHT, cursor: "pointer",
              backgroundColor: viewMode === "visual" ? "var(--bg-selected)" : "transparent",
              color: viewMode === "visual" ? "var(--action-primary)" : "var(--text-secondary)",
            }}
          >
            {t("componentsGallery.visualView", "Trực quan")}
          </button>
          <button
            type="button"
            data-testid={`gallery-mode-code-${item.slug}`}
            aria-pressed={viewMode === "code"}
            onClick={() => setViewMode("code")}
            style={{
              height: "20px", padding: "0 7px", borderRadius: "var(--radius-xs)", border: "none", fontSize: "10px", fontWeight: SEMIBOLD_WEIGHT, cursor: "pointer",
              backgroundColor: viewMode === "code" ? "var(--bg-selected)" : "transparent",
              color: viewMode === "code" ? "var(--action-primary)" : "var(--text-secondary)",
            }}
          >
            {t("componentsGallery.codeView", "Xem Code")}
          </button>
        </div>

        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
          <button
            type="button"
            data-testid={`gallery-copy-code-${item.slug}`}
            onClick={handleCopy}
            style={{
              height: "22px", padding: "0 7px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)", color: copied ? "var(--state-success)" : "var(--text-secondary)", fontSize: "10px", fontWeight: SEMIBOLD_WEIGHT, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "4px",
            }}
          >
            <BrandIcon name={copied ? "check" : "copy-text"} size={ICON_SIZE_XS} strokeWidth={ICON_STROKE} color="currentColor" />
            <span>{copied ? t("componentsGallery.copiedCode", "Đã chép") : t("componentsGallery.copyCode", "Sao chép mã")}</span>
          </button>
          {item.canTogglePromotion && onTogglePromotion && (
            <button
              type="button"
              data-testid={item.isPromoted ? `gallery-demote-${item.slug}` : `gallery-promote-${item.slug}`}
              onClick={() => onTogglePromotion(item)}
              style={{
                height: "22px", padding: "0 8px", borderRadius: "var(--radius-xs)",
                border: item.isPromoted ? "1px solid var(--border-default)" : "1px solid var(--action-primary)",
                backgroundColor: item.isPromoted ? "var(--bg-surface)" : "var(--action-primary)",
                color: item.isPromoted ? "var(--text-secondary)" : "var(--action-primary-fg)",
                fontSize: "10px", fontWeight: SEMIBOLD_WEIGHT, cursor: "pointer",
              }}
            >
              {item.isPromoted
                ? t("componentsGallery.unpinAction", "Bỏ ghim")
                : t("componentsGallery.applyToProject", "Áp vào dự án")}
            </button>
          )}
        </div>
      </div>
    </li>
  );
};
