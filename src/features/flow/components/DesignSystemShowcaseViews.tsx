// @story 17.11
// @implements AC-04, AC-05, AC-07 (Sub-Views for 5-Option Design System Canvas Showcase)
import React, { useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "../../../hooks/useTranslation";
import type { DesignSystemEntryDto } from "../../../lib/validations/design-systems";
import { stripScriptsForStaticSandbox } from "../../brand-studio/BrandVisualStudioModal";
import type { DesignSystemShowcasePinInput } from "./ProjectLifecycleContext";
import {
  buildDesignSystemCategoryDemoHtml,
  buildLocalizedDesignSystemSummary,
  buildShowcaseUiKitSpecimens,
  localizeDesignSystemCategory,
  type ShowcaseHtmlLabels,
} from "./designSystemShowcaseHtml";

const SEMIBOLD = 600;
const PIN_ICON_SIZE = 12;
const ICON_STROKE = 1.85;
const BENTO_WIDE_SPAN = 2;
const BENTO_PREVIEW_H = 68;
const TOKEN_CHIP_LIMIT = 8;
const DEMO_IFRAME_MIN_H = 480;
const COMPARE_IFRAME_H = 260;
const RULE_LINE_HEIGHT = 1.45;
const SUMMARY_LINE_HEIGHT = 1.5;
const COMPARE_SUMMARY_LINE_HEIGHT = 1.4;
const MAX_PALETTE_SWATCHES = 10;

export function buildShowcaseLabels(
  t: (k: string, f: string) => string,
): ShowcaseHtmlLabels {
  return {
    demoPrimaryBtn: t("designSystems.demoPrimaryBtn", "Khởi tạo ngay"),
    demoSecondaryBtn: t("designSystems.demoSecondaryBtn", "Tài liệu"),
    demoSearchPlaceholder: t("designSystems.demoSearchPlaceholder", "Tìm thành phần hoặc luồng..."),
    demoActiveStatus: t("designSystems.demoActiveStatus", "Hoạt động"),
  };
}

export const ShowcaseDemoPane: React.FC<{
  entry: DesignSystemEntryDto;
  activeDemoMode?: string;
  hasStageContent?: boolean;
  projectWrappedSrcDoc?: string;
  baselineSrcDoc?: string;
  previewOnProject: boolean;
  showBeforeAfter: boolean;
}> = ({
  entry,
  activeDemoMode,
  hasStageContent,
  projectWrappedSrcDoc,
  baselineSrcDoc,
  previewOnProject,
  showBeforeAfter,
}) => {
  const { t } = useTranslation();
  const labels = buildShowcaseLabels(t);
  const demoHtml = buildDesignSystemCategoryDemoHtml(entry, labels, activeDemoMode);

  if (previewOnProject && hasStageContent && projectWrappedSrcDoc) {
    if (showBeforeAfter && baselineSrcDoc) {
      return (
        <div data-testid="showcase-before-after-split" style={{ flex: 1, minHeight: `${DEMO_IFRAME_MIN_H}px`, display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
          <div style={{ display: "flex", flexDirection: "column", border: "1px solid var(--border-default)", borderRadius: "var(--radius-sm)", overflow: "hidden", backgroundColor: "var(--bg-surface)" }}>
            <div style={{ padding: "5px 10px", fontSize: "10.5px", fontWeight: SEMIBOLD, color: "var(--text-secondary)", borderBottom: "1px solid var(--border-subtle)" }}>
              {t("designSystems.beforeOriginalBadge", "Gốc dự án")}
            </div>
            <iframe title={t("designSystems.beforeOriginalBadge", "Gốc dự án")} sandbox="" srcDoc={stripScriptsForStaticSandbox(baselineSrcDoc)} style={{ flex: 1, width: "100%", border: "none", minHeight: `${DEMO_IFRAME_MIN_H}px` }} />
          </div>
          <div style={{ display: "flex", flexDirection: "column", border: "1px solid var(--action-primary)", borderRadius: "var(--radius-sm)", overflow: "hidden", backgroundColor: "var(--bg-surface)" }}>
            <div style={{ padding: "5px 10px", fontSize: "10.5px", fontWeight: SEMIBOLD, color: "var(--action-primary)", borderBottom: "1px solid var(--border-subtle)" }}>
              {`${entry.title} · ${t("designSystems.afterStyledBadge", "Theo gu mới")}`}
            </div>
            <iframe title={entry.title} sandbox="" srcDoc={stripScriptsForStaticSandbox(projectWrappedSrcDoc)} style={{ flex: 1, width: "100%", border: "none", minHeight: `${DEMO_IFRAME_MIN_H}px` }} />
          </div>
        </div>
      );
    }
    return (
      <div data-testid="showcase-project-live-frame" style={{ flex: 1, display: "flex", border: "1px solid var(--action-primary)", borderRadius: "var(--radius-sm)", overflow: "hidden", backgroundColor: "var(--bg-surface)" }}>
        <iframe title={entry.title} sandbox="" srcDoc={stripScriptsForStaticSandbox(projectWrappedSrcDoc)} style={{ flex: 1, width: "100%", border: "none", minHeight: `${DEMO_IFRAME_MIN_H}px` }} />
      </div>
    );
  }

  return (
    <div data-testid="showcase-category-demo-frame" style={{ flex: 1, display: "flex", border: "1px solid var(--border-default)", borderRadius: "var(--radius-sm)", overflow: "hidden", backgroundColor: "var(--bg-surface)" }}>
      <iframe title={`${entry.title} Demo`} sandbox="" srcDoc={demoHtml} style={{ flex: 1, width: "100%", border: "none", minHeight: `${DEMO_IFRAME_MIN_H}px` }} />
    </div>
  );
};

const ShowcaseUiKitCard: React.FC<{
  sp: ReturnType<typeof buildShowcaseUiKitSpecimens>[number];
  isPinned: boolean;
  onPin: () => void;
}> = ({ sp, isPinned, onPin }) => {
  const { t } = useTranslation();
  const label = isPinned ? t("designSystems.pinnedBadge", "Đã ghim") : t("designSystems.pinToProjectBtn", "Ghim vào dự án");
  const cardSrcDoc = `<!DOCTYPE html><html><head><style>*{box-sizing:border-box;}html,body{margin:0;padding:0;height:100%;overflow:hidden;background:transparent;}body{display:flex;align-items:stretch;}</style></head><body>${sp.previewHtml}</body></html>`;
  return (
    <div
      data-testid={`showcase-uikit-card-${sp.id}`}
      title={sp.rationale}
      style={{
        gridColumn: sp.colSpan === BENTO_WIDE_SPAN ? "1 / -1" : undefined,
        padding: "8px",
        borderRadius: "var(--radius-sm)",
        border: "1px solid var(--border-default)",
        backgroundColor: "var(--bg-surface)",
        display: "flex",
        flexDirection: "column",
        gap: "6px",
        minWidth: 0,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: "5px", minWidth: 0, flex: 1 }}>
          <strong style={{ fontSize: "11px", color: "var(--text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sp.name}</strong>
          <span style={{ fontSize: "9.5px", padding: "1px 5px", borderRadius: "var(--radius-pill)", border: "1px solid var(--border-subtle)", color: "var(--text-muted)", flexShrink: 0 }}>{sp.category}</span>
        </div>
        <button
          type="button"
          data-testid={`showcase-pin-component-${sp.id}`}
          aria-pressed={isPinned}
          title={label}
          aria-label={label}
          onClick={onPin}
          style={{
            width: "24px", height: "24px", padding: 0, display: "inline-flex", alignItems: "center", justifyContent: "center",
            borderRadius: "var(--radius-xs)", border: isPinned ? "1px solid var(--state-success)" : "1px solid var(--border-subtle)",
            backgroundColor: isPinned ? "var(--bg-selected)" : "transparent", color: isPinned ? "var(--state-success)" : "var(--text-secondary)",
            cursor: "pointer", flexShrink: 0,
          }}
        >
          <BrandIcon name={isPinned ? "check" : "pin"} size={PIN_ICON_SIZE} strokeWidth={ICON_STROKE} color="currentColor" />
        </button>
      </div>
      <iframe title={sp.name} sandbox="" srcDoc={cardSrcDoc} style={{ width: "100%", height: `${BENTO_PREVIEW_H}px`, border: "none", borderRadius: "var(--radius-xs)" }} />
    </div>
  );
};

export const ShowcaseUiKitPane: React.FC<{
  entry: DesignSystemEntryDto;
  activeDemoMode?: string;
  onPinComponent?: (pin: DesignSystemShowcasePinInput) => void;
}> = ({ entry, activeDemoMode, onPinComponent }) => {
  const { t } = useTranslation();
  const [pinnedIds, setPinnedIds] = useState<Set<string>>(() => new Set());
  const specimens = buildShowcaseUiKitSpecimens(entry, buildShowcaseLabels(t), activeDemoMode);

  return (
    <div data-testid="showcase-uikit-pane" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      <div style={{ fontSize: "11px", fontWeight: SEMIBOLD, color: "var(--text-secondary)" }}>
        {t("designSystems.uiKitHeading", "Thư viện thành phần trực quan · Bấm để ghim hoặc gửi Agent")}
      </div>
      <div data-testid="showcase-uikit-bento-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))", gap: "8px" }}>
        {specimens.map((sp) => (
          <ShowcaseUiKitCard
            key={sp.id}
            sp={sp}
            isPinned={pinnedIds.has(sp.id)}
            onPin={() => {
              setPinnedIds((prev) => new Set(prev).add(sp.id));
              onPinComponent?.({ id: sp.id, title: sp.name, category: sp.category, rationale: sp.rationale, htmlSnippet: sp.htmlSnippet });
            }}
          />
        ))}
      </div>
    </div>
  );
};

const ShowcaseRulesView: React.FC<{ entry: DesignSystemEntryDto }> = ({ entry }) => {
  const { t } = useTranslation();
  return (
    <div data-testid="showcase-rules-pane" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
      <div style={{ fontSize: "11px", fontWeight: SEMIBOLD, color: "var(--text-secondary)" }}>
        {t("designSystems.doVsDontHeading", "Nguyên tắc Đúng / Sai trực quan")}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "10px" }}>
        <div style={{ padding: "12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--state-success)", backgroundColor: "var(--bg-surface)", display: "flex", flexDirection: "column", gap: "6px" }}>
          <strong data-testid="showcase-do-heading" style={{ fontSize: "11.5px", color: "var(--state-success)" }}>{t("designSystems.doLabel", "Nên làm")}</strong>
          {entry.dos.map((rule, idx) => (
            <div key={`do-${idx}`} style={{ fontSize: "11px", color: "var(--text-primary)", lineHeight: RULE_LINE_HEIGHT, paddingLeft: "8px", borderLeft: "2px solid var(--state-success)" }}>{rule}</div>
          ))}
        </div>
        <div style={{ padding: "12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--state-warning)", backgroundColor: "var(--bg-surface)", display: "flex", flexDirection: "column", gap: "6px" }}>
          <strong data-testid="showcase-dont-heading" style={{ fontSize: "11.5px", color: "var(--state-warning)" }}>{t("designSystems.dontLabel", "Tránh")}</strong>
          {entry.donts.map((rule, idx) => (
            <div key={`dont-${idx}`} style={{ fontSize: "11px", color: "var(--text-primary)", lineHeight: RULE_LINE_HEIGHT, paddingLeft: "8px", borderLeft: "2px solid var(--state-warning)" }}>{rule}</div>
          ))}
        </div>
      </div>
    </div>
  );
};

const ShowcaseSpacingRadiusCard: React.FC<{ entry: DesignSystemEntryDto }> = ({ entry }) => {
  const { t } = useTranslation();
  const radiusEntries = Object.entries(entry.roundedTokens ?? {}).slice(0, TOKEN_CHIP_LIMIT);
  const spacingEntries = Object.entries(entry.spacingTokens ?? {}).slice(0, TOKEN_CHIP_LIMIT);
  const resp = entry.responsiveRules ?? [];
  if (radiusEntries.length === 0 && spacingEntries.length === 0 && resp.length === 0 && !entry.iconographyNote) {
    return null;
  }
  return (
    <div data-testid="showcase-spacing-radius-card" style={{ padding: "12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", display: "flex", flexDirection: "column", gap: "8px" }}>
      <strong style={{ fontSize: "11.5px", color: "var(--text-secondary)" }}>
        {t("designSystems.spacingRadiusHeading", "Bo góc, Khoảng cách & Responsive")}
      </strong>
      {(radiusEntries.length > 0 || spacingEntries.length > 0) && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "5px" }}>
          {radiusEntries.map(([k, v]) => (
            <span key={`r-${k}`} style={{ fontSize: "10.5px", fontFamily: "var(--font-mono)", padding: "2px 7px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-canvas)", color: "var(--text-primary)" }}>{`r.${k}: ${v}`}</span>
          ))}
          {spacingEntries.map(([k, v]) => (
            <span key={`s-${k}`} style={{ fontSize: "10.5px", fontFamily: "var(--font-mono)", padding: "2px 7px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-canvas)", color: "var(--text-secondary)" }}>{`sp.${k}: ${v}`}</span>
          ))}
        </div>
      )}
      {resp.map((rule, idx) => (
        <div key={`resp-${idx}`} style={{ fontSize: "11px", color: "var(--text-secondary)", lineHeight: RULE_LINE_HEIGHT }}>{rule}</div>
      ))}
      {entry.iconographyNote && (
        <div style={{ fontSize: "11px", color: "var(--text-muted)", lineHeight: RULE_LINE_HEIGHT }}>{entry.iconographyNote}</div>
      )}
    </div>
  );
};

function collectDisplaySwatches(entry: DesignSystemEntryDto): Array<{ role: string; hex: string }> {
  const seen = new Set(entry.palette.swatches.map((s) => `${s.role}:${s.hex.toLowerCase()}`));
  const list = [...entry.palette.swatches];
  const extras: Array<[string, string | null | undefined]> = [
    ["success", entry.palette.successHex],
    ["danger", entry.palette.dangerHex],
    ["warning", entry.palette.warningHex],
    ["info", entry.palette.infoHex],
  ];
  for (const [role, hex] of extras) {
    if (hex && !seen.has(`${role}:${hex.toLowerCase()}`)) {
      seen.add(`${role}:${hex.toLowerCase()}`);
      list.push({ role, hex });
    }
  }
  return list.slice(0, MAX_PALETTE_SWATCHES);
}

export const ShowcaseTokensAndRulesPane: React.FC<{
  entry: DesignSystemEntryDto;
  subTab: "tokens" | "rules";
}> = ({ entry, subTab }) => {
  const { t } = useTranslation();
  const [showOriginalNotes, setShowOriginalNotes] = useState(false);

  if (subTab === "rules") {
    return <ShowcaseRulesView entry={entry} />;
  }
  const displaySwatches = collectDisplaySwatches(entry);

  return (
    <div data-testid="showcase-tokens-pane" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <div style={{ padding: "12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", display: "flex", flexDirection: "column", gap: "8px" }}>
        <p data-testid="showcase-localized-summary" style={{ margin: 0, fontSize: "12px", color: "var(--text-primary)", lineHeight: SUMMARY_LINE_HEIGHT }}>
          {buildLocalizedDesignSystemSummary(entry, t)}
        </p>
        {entry.summary && (
          <div>
            <button type="button" onClick={() => setShowOriginalNotes((v) => !v)} style={{ border: "none", background: "transparent", padding: 0, color: "var(--action-primary)", fontSize: "10.5px", cursor: "pointer", textDecoration: "underline" }}>
              {showOriginalNotes ? t("designSystems.hideOriginalNotes", "Ẩn ghi chú gốc") : t("designSystems.originalNotesToggle", "Xem ghi chú gốc (DESIGN.md)")}
            </button>
            {showOriginalNotes && <p style={{ margin: "6px 0 0", fontSize: "11px", color: "var(--text-secondary)", lineHeight: RULE_LINE_HEIGHT }}>{entry.summary}</p>}
          </div>
        )}
      </div>
      <div style={{ padding: "12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", display: "flex", flexDirection: "column", gap: "8px" }}>
        <strong style={{ fontSize: "11.5px", color: "var(--text-secondary)" }}>{t("designSystems.colorRolesHeading", "Vai trò màu sắc & độ tương phản")}</strong>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: "8px" }}>
          {displaySwatches.map((sw) => (
            <div key={`${sw.role}-${sw.hex}`} style={{ display: "flex", alignItems: "center", gap: "8px", padding: "6px 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-canvas)" }}>
              <span style={{ width: "16px", height: "16px", borderRadius: "var(--radius-xs)", backgroundColor: sw.hex, border: "1px solid var(--border-default)", flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: "10px", color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sw.role}</div>
                <div style={{ fontSize: "11px", fontFamily: "var(--font-mono)", color: "var(--text-primary)" }}>{sw.hex}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
      <div style={{ padding: "12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", display: "flex", flexDirection: "column", gap: "6px" }}>
        <strong style={{ fontSize: "11.5px", color: "var(--text-secondary)" }}>{t("designSystems.typeScaleHeading", "Hệ thống kiểu chữ & kích thước")}</strong>
        <div style={{ fontSize: "13px", fontWeight: SEMIBOLD, color: "var(--text-primary)", fontFamily: entry.typography.headingFont }}>{`Heading · ${entry.typography.headingFont}`}</div>
        <div style={{ fontSize: "12px", color: "var(--text-secondary)", fontFamily: entry.typography.bodyFont }}>{`Body · ${entry.typography.bodyFont}`}</div>
        {entry.typography.monoFont && <div style={{ fontSize: "11px", color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}>{`Mono · ${entry.typography.monoFont}`}</div>}
      </div>
      <ShowcaseSpacingRadiusCard entry={entry} />
    </div>
  );
};

export const ShowcaseCompareGrid: React.FC<{
  entries: DesignSystemEntryDto[];
  onPickEntry: (entry: DesignSystemEntryDto) => void;
}> = ({ entries, onPickEntry }) => {
  const { t } = useTranslation();
  const labels = buildShowcaseLabels(t);
  return (
    <div data-testid="showcase-compare-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))", gap: "10px", flex: 1 }}>
      {entries.map((entry) => (
        <div key={entry.slug} data-testid={`showcase-compare-col-${entry.slug}`} style={{ display: "flex", flexDirection: "column", gap: "8px", padding: "10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
            <strong style={{ fontSize: "12px", color: "var(--text-primary)" }}>{entry.title}</strong>
            <span style={{ fontSize: "10px", color: "var(--text-muted)" }}>{localizeDesignSystemCategory(entry.category, t)}</span>
          </div>
          <iframe title={`${entry.title} Compare`} sandbox="" srcDoc={buildDesignSystemCategoryDemoHtml(entry, labels)} style={{ width: "100%", height: `${COMPARE_IFRAME_H}px`, border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-xs)" }} />
          <div style={{ fontSize: "10.5px", color: "var(--text-secondary)", lineHeight: COMPARE_SUMMARY_LINE_HEIGHT }}>{buildLocalizedDesignSystemSummary(entry, t)}</div>
          <button type="button" data-testid={`showcase-compare-pick-${entry.slug}`} onClick={() => onPickEntry(entry)} style={{ height: "26px", padding: "0 10px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "11px", fontWeight: SEMIBOLD, cursor: "pointer" }}>
            {t("designSystems.compareSelectThis", "Chọn hệ này")}
          </button>
        </div>
      ))}
    </div>
  );
};
