// @story 05.1, 05.4
// @implements Zero-Tailwind Semantic Pure CSS Visual Clarification Modal + Cognitive Phase 2 Taste, Theme Modes & Popular FE Components
import React, { useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "../../../hooks/useTranslation";
import type { ClarificationVariant } from "../../../lib/validations/sdi";
import type { LiveDirectionOption } from "../../../lib/validations/sketch-polish";
import type { PopularComponentId, ThemeModeOption } from "../../sketch-polish/useSketchPolishController";
import { ClarificationCard } from "./ClarificationCard";
import "../../../styles/visual-clarification-modal.css";

const ICON_HEADER_SIZE = 16;
const ICON_CLOSE_SIZE = 14;
const ICON_CHECK_SIZE = 12;
const STROKE_WIDTH_MONO = 1.85;

const THEME_MODE_ITEMS: readonly { id: ThemeModeOption; key: string; fallback: string }[] = [
  { id: "light", key: "sketchPolish.modeLight", fallback: "Sáng (Light)" },
  { id: "warm", key: "sketchPolish.modeWarm", fallback: "Ấm (Warm)" },
  { id: "dark", key: "sketchPolish.modeDark", fallback: "Tối (Dark)" },
  { id: "dim", key: "sketchPolish.modeDim", fallback: "Dịu (Dim)" },
];

const POPULAR_COMPONENT_ITEMS: readonly { id: PopularComponentId; key: string; fallback: string }[] = [
  { id: "toast", key: "sketchPolish.compToast", fallback: "Thông báo (Toast)" },
  { id: "confirm-dialog", key: "sketchPolish.compConfirmDialog", fallback: "Hộp thoại xác nhận" },
  { id: "tooltip", key: "sketchPolish.compTooltip", fallback: "Chú giải (Tooltip)" },
  { id: "dropdown", key: "sketchPolish.compDropdown", fallback: "Menu thả xuống" },
  { id: "empty-error", key: "sketchPolish.compEmptyError", fallback: "Trạng thái rỗng / lỗi" },
];

interface VisualClarificationModalProps {
  isOpen: boolean;
  variants: ClarificationVariant[];
  onConfirm: (selectedVariantId: string) => void;
  onClose: () => void;
  liveDirections?: LiveDirectionOption[];
  activeDirectionId?: string;
  generationEpoch?: number;
  goalPrompt?: string;
  clarifyLocale?: "vi" | "en";
  referenceApps?: string;
  themeModes?: ThemeModeOption[];
  selectedPopularComponents?: PopularComponentId[];
  onChangeGoalPrompt?: (val: string) => void;
  onChangeClarifyLocale?: (loc: "vi" | "en") => void;
  onChangeReferenceApps?: (val: string) => void;
  onToggleThemeMode?: (mode: ThemeModeOption) => void;
  onTogglePopularComponent?: (compId: PopularComponentId) => void;
  onSwitchLiveDirection?: (directionId: string) => void;
}

const ModalHeader: React.FC<{ isLiveDirectionMode: boolean; onClose: () => void }> = ({ isLiveDirectionMode, onClose }) => {
  const { t } = useTranslation();
  return (
    <div data-vcm="header">
      <div data-vcm="header-text">
        <h2 data-vcm="title">
          <BrandIcon name="sparkles" size={ICON_HEADER_SIZE} strokeWidth={STROKE_WIDTH_MONO} color="currentColor" />
          <span>
            {isLiveDirectionMode
              ? t("sketchPolish.clarifyModalTitle", "Bước 2 · Chọn diện mạo & thành phần giao diện")
              : t("sdi.clarificationTitle", "Chọn hướng thiết kế phù hợp")}
          </span>
        </h2>
        <p data-vcm="desc">
          {isLiveDirectionMode
            ? t("sketchPolish.clarifyModalDesc", "Chia sẻ phong cách bạn yêu thích, chế độ màu mong muốn và các thành phần cần có trước khi chuyển bản phác thảo sang giao diện chính thức.")
            : t("sdi.clarificationSimpleDesc", "Chọn một phương án gần nhất với ý tưởng của bạn để tiếp tục.")}
        </p>
      </div>
      <button type="button" data-vcm="close-btn" data-testid="clarify-close-btn" aria-label={t("common.close", "Đóng")} onClick={onClose}>
        <BrandIcon name="x" size={ICON_CLOSE_SIZE} strokeWidth={STROKE_WIDTH_MONO} color="currentColor" />
      </button>
    </div>
  );
};

const ModalFooter: React.FC<{
  selectedId: string | null;
  isLiveDirectionMode: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}> = ({ selectedId, isLiveDirectionMode, onCancel, onConfirm }) => {
  const { t } = useTranslation();
  return (
    <div data-vcm="footer">
      <button type="button" data-vcm="btn-secondary" onClick={onCancel}>
        {t("common.cancel", "Hủy bỏ")}
      </button>
      <button type="button" data-vcm="btn-primary" data-testid="clarify-confirm-btn" disabled={!selectedId} onClick={onConfirm}>
        <BrandIcon name="check" size={ICON_CHECK_SIZE} strokeWidth={STROKE_WIDTH_MONO} color="currentColor" />
        <span>
          {isLiveDirectionMode
            ? t("sketchPolish.confirmApplyStyleBtn", "Áp dụng diện mạo & Hoàn thiện")
            : t("sdi.confirmContinueBtn", "Áp dụng phong cách này")}
        </span>
      </button>
    </div>
  );
};

const GoalPromptRow: React.FC<{
  goalPrompt?: string;
  clarifyLocale?: "vi" | "en";
  onChangeGoalPrompt?: (val: string) => void;
  onChangeClarifyLocale?: (loc: "vi" | "en") => void;
}> = ({ goalPrompt, clarifyLocale, onChangeGoalPrompt, onChangeClarifyLocale }) => {
  const { t } = useTranslation();
  if (!onChangeGoalPrompt) return null;
  return (
    <div data-vcm="field">
      <label htmlFor="clarify-goal-input" data-vcm="label">
        {t("sketchPolish.goalPromptLabel", "Mục tiêu màn hình này")}
      </label>
      <div data-vcm="input-row">
        <input id="clarify-goal-input" type="text" value={goalPrompt ?? ""} onChange={(e) => onChangeGoalPrompt(e.target.value)} placeholder={t("sketchPolish.goalPromptPlaceholder", "VD: Trang thanh toán đơn giản, rõ ràng cho khách hàng...")} data-testid="clarify-goal-input" data-vcm="input" data-vcm-flex="1" />
        {onChangeClarifyLocale && (
          <select value={clarifyLocale ?? "vi"} onChange={(e) => onChangeClarifyLocale(e.target.value === "en" ? "en" : "vi")} data-testid="clarify-locale-select" aria-label={t("sketchPolish.contentLanguageLabel", "Ngôn ngữ hiển thị")} data-vcm="select">
            <option value="vi">Tiếng Việt</option>
            <option value="en">English</option>
          </select>
        )}
      </div>
    </div>
  );
};

const ReferenceAppsRow: React.FC<{
  referenceApps?: string;
  onChangeReferenceApps?: (val: string) => void;
}> = ({ referenceApps, onChangeReferenceApps }) => {
  const { t } = useTranslation();
  if (!onChangeReferenceApps) return null;
  return (
    <div data-vcm="field">
      <label htmlFor="clarify-reference-apps-input" data-vcm="label">
        {t("sketchPolish.referenceAppsLabel", "Ứng dụng / Website bạn thích phong cách (tuỳ chọn)")}
      </label>
      <input id="clarify-reference-apps-input" type="text" value={referenceApps ?? ""} onChange={(e) => onChangeReferenceApps(e.target.value)} placeholder={t("sketchPolish.referenceAppsPlaceholder", "VD: Linear, Stripe, Notion, Airbnb...")} data-testid="clarify-reference-apps-input" data-vcm="input" />
    </div>
  );
};

const ThemeModesSelector: React.FC<{
  themeModes?: ThemeModeOption[];
  onToggleThemeMode?: (mode: ThemeModeOption) => void;
}> = ({ themeModes, onToggleThemeMode }) => {
  const { t } = useTranslation();
  if (!themeModes || !onToggleThemeMode) return null;
  return (
    <div data-vcm="field">
      <span data-vcm="label">{t("sketchPolish.themeModesLabel", "Chế độ màu sắc của dự án (chọn 1 hoặc nhiều)")}</span>
      <div data-vcm="pill-group" data-testid="clarify-theme-modes">
        {THEME_MODE_ITEMS.map((item) => {
          const active = themeModes.includes(item.id);
          return (
            <button key={item.id} type="button" data-vcm="pill" aria-pressed={active} data-testid={`theme-mode-pill-${item.id}`} onClick={() => onToggleThemeMode(item.id)}>
              {active && <BrandIcon name="check" size={ICON_CHECK_SIZE} strokeWidth={STROKE_WIDTH_MONO} color="currentColor" />}
              <span>{t(item.key, item.fallback)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

const PopularComponentsChecklist: React.FC<{
  selected?: PopularComponentId[];
  onToggle?: (compId: PopularComponentId) => void;
}> = ({ selected, onToggle }) => {
  const { t } = useTranslation();
  if (!selected || !onToggle) return null;
  return (
    <div data-vcm="field">
      <span data-vcm="label">{t("sketchPolish.popularComponentsLabel", "Thành phần phổ biến thường dùng (chọn phần dự án bạn cần)")}</span>
      <div data-vcm="pill-group" data-testid="popular-components-checklist">
        {POPULAR_COMPONENT_ITEMS.map((item) => {
          const active = selected.includes(item.id);
          return (
            <button key={item.id} type="button" data-vcm="pill" aria-pressed={active} data-testid={`popular-comp-${item.id}`} onClick={() => onToggle(item.id)}>
              {active && <BrandIcon name="check" size={ICON_CHECK_SIZE} strokeWidth={STROKE_WIDTH_MONO} color="currentColor" />}
              <span>{t(item.key, item.fallback)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

function resolveLocalizedDirectionCopy(
  dir: LiveDirectionOption,
  t: (key: string, fallback: string) => string
): { label: string; summary: string; rationale: string } {
  if (dir.id === "dir-editorial-sketch") {
    return {
      label: t("sketchPolish.dirSketchTitle", "Ấm áp & Tối giản"),
      summary: t("sketchPolish.dirSketchDesc", "Nền giấy sáng dịu mắt, nhấn mạnh cấu trúc nội dung và khoảng thở rộng rãi cho trải nghiệm đọc tập trung."),
      rationale: t("sketchPolish.dirSketchRationale", "Cảm hứng: Notion & Editorial Workspace"),
    };
  }
  if (dir.id === "dir-polish-workbench") {
    return {
      label: t("sketchPolish.dirPolishTitle", "Hiện đại & Sắc nét"),
      summary: t("sketchPolish.dirPolishDesc", "Bố cục thẻ số liệu rõ ràng, tương phản cao chuẩn dễ đọc, sẵn sàng trình bày và bàn giao phát triển."),
      rationale: t("sketchPolish.dirPolishRationale", "Cảm hứng: Linear & Stripe Dashboard"),
    };
  }
  return { label: dir.label, summary: dir.summary, rationale: dir.skillSlug };
}

const DirectionPillCard: React.FC<{
  dir: LiveDirectionOption;
  isActive: boolean;
  onSelect: (directionId: string) => void;
}> = ({ dir, isActive, onSelect }) => {
  const { t } = useTranslation();
  const copy = resolveLocalizedDirectionCopy(dir, t);
  return (
    <button type="button" data-vcm="card" aria-pressed={isActive} data-testid={`live-direction-pill-${dir.id}`} onClick={() => onSelect(dir.id)}>
      <span data-vcm="card-head">
        <strong data-vcm="card-title">{copy.label}</strong>
        {isActive && <span data-vcm="card-badge">{t("sketchPolish.selectedBadge", "Đang chọn")}</span>}
      </span>
      <span data-vcm="card-rationale">{copy.rationale}</span>
      <span data-vcm="card-summary">{copy.summary}</span>
    </button>
  );
};

const LiveDirectionSwitcherSection: React.FC<{
  directions: LiveDirectionOption[];
  activeDirectionId?: string;
  goalPrompt?: string;
  clarifyLocale?: "vi" | "en";
  referenceApps?: string;
  themeModes?: ThemeModeOption[];
  selectedPopularComponents?: PopularComponentId[];
  onChangeGoalPrompt?: (val: string) => void;
  onChangeClarifyLocale?: (loc: "vi" | "en") => void;
  onChangeReferenceApps?: (val: string) => void;
  onToggleThemeMode?: (mode: ThemeModeOption) => void;
  onTogglePopularComponent?: (compId: PopularComponentId) => void;
  onSwitchLiveDirection?: (directionId: string) => void;
}> = (props) => (
  <div data-vcm="section">
    {(props.onChangeGoalPrompt || props.onChangeReferenceApps) && (
      <div data-vcm="section">
        <GoalPromptRow goalPrompt={props.goalPrompt} clarifyLocale={props.clarifyLocale} onChangeGoalPrompt={props.onChangeGoalPrompt} onChangeClarifyLocale={props.onChangeClarifyLocale} />
        <ReferenceAppsRow referenceApps={props.referenceApps} onChangeReferenceApps={props.onChangeReferenceApps} />
      </div>
    )}
    <ThemeModesSelector themeModes={props.themeModes} onToggleThemeMode={props.onToggleThemeMode} />
    <div data-vcm="card-grid" data-testid="live-direction-pills">
      {props.directions.map((dir) => (
        <DirectionPillCard key={dir.id} dir={dir} isActive={props.activeDirectionId === dir.id} onSelect={(id) => props.onSwitchLiveDirection?.(id)} />
      ))}
    </div>
    <PopularComponentsChecklist selected={props.selectedPopularComponents} onToggle={props.onTogglePopularComponent} />
  </div>
);

const VariantGridSection: React.FC<{
  variants: ClarificationVariant[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}> = ({ variants, selectedId, onSelect }) => {
  if (variants.length === 0) return null;
  return (
    <div data-vcm="card-grid">
      {variants.map((v) => (
        <ClarificationCard key={v.id} variant={v} isSelected={selectedId === v.id} onSelect={onSelect} />
      ))}
    </div>
  );
};

export const VisualClarificationModal: React.FC<VisualClarificationModalProps> = (props) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  if (!props.isOpen) return null;
  const effectiveSelected = selectedId ?? props.activeDirectionId ?? null;
  const isLiveDirectionMode = Boolean(props.liveDirections && props.liveDirections.length > 0);
  const handleSelectDirection = (dirId: string) => {
    setSelectedId(dirId);
    props.onSwitchLiveDirection?.(dirId);
  };
  const closeAndReset = () => {
    setSelectedId(null);
    props.onClose();
  };
  return (
    <div role="dialog" aria-modal="true" data-ff-id="visual-clarification-modal" data-testid="visual-clarification-modal" data-vcm="overlay">
      <div data-vcm="dialog">
        <ModalHeader isLiveDirectionMode={isLiveDirectionMode} onClose={closeAndReset} />
        {props.liveDirections && props.liveDirections.length > 0 && (
          <LiveDirectionSwitcherSection
            directions={props.liveDirections}
            activeDirectionId={effectiveSelected ?? props.activeDirectionId}
            goalPrompt={props.goalPrompt}
            clarifyLocale={props.clarifyLocale}
            referenceApps={props.referenceApps}
            themeModes={props.themeModes}
            selectedPopularComponents={props.selectedPopularComponents}
            onChangeGoalPrompt={props.onChangeGoalPrompt}
            onChangeClarifyLocale={props.onChangeClarifyLocale}
            onChangeReferenceApps={props.onChangeReferenceApps}
            onToggleThemeMode={props.onToggleThemeMode}
            onTogglePopularComponent={props.onTogglePopularComponent}
            onSwitchLiveDirection={handleSelectDirection}
          />
        )}
        <VariantGridSection variants={props.variants} selectedId={selectedId} onSelect={setSelectedId} />
        <ModalFooter
          selectedId={effectiveSelected}
          isLiveDirectionMode={isLiveDirectionMode}
          onCancel={closeAndReset}
          onConfirm={() => { if (!effectiveSelected) return; setSelectedId(null); props.onConfirm(effectiveSelected); }}
        />
      </div>
    </div>
  );
};
