// @story 17.2
// @implements AC-01, AC-03, AC-04
import type React from "react";
import type {
  CatalogMaterialItem,
  ComponentArchetype,
  EditPlaneSurface,
  FxChannel,
  FxEasingPreset,
  FxSpeedPreset,
  FxStackEntry,
  FxStaggerDelay,
  FxUiGroup,
} from "../../../lib/validations/material-vault";

export type FxScopeTab = "project" | "customized" | "personal";

export const ICON_XS = 11;
export const ICON_XXS = 10;
export const ICON_STROKE_WIDTH = 1.85;
export const MAX_PROJECT_FX_PER_GROUP = 4;
export const FALLBACK_PROJECT_FX_CAP = 12;

export const MINI_BTN: React.CSSProperties = {
  height: "24px", padding: "0 7px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)", fontSize: "10.5px",
  display: "inline-flex", alignItems: "center", gap: "4px", cursor: "pointer",
};

export const FX_RECIPES: ReadonlyArray<{ id: string; key: string; fallback: string; fxIds: readonly string[] }> = [
  { id: "minimal-office", key: "editPlane.fx.recipe.office", fallback: "Tinh gọn công sở", fxIds: ["reveal", "hover-lift"] },
  { id: "deck-spotlight", key: "editPlane.fx.recipe.spotlight", fallback: "Trình chiếu nổi bật", fxIds: ["reveal-left", "spotlight", "micro-odometer-number-roll"] },
  { id: "modern-3d", key: "editPlane.fx.recipe.modern3d", fallback: "Hiện đại 3D", fxIds: ["scale-in", "tilt-3d", "aurora"] },
  { id: "static-clean", key: "editPlane.fx.recipe.staticClean", fallback: "Tối giản tĩnh", fxIds: [] },
];

export const SPEED_OPTIONS: readonly { ms: FxSpeedPreset; key: string; fallback: string }[] = [
  { ms: 180, key: "editPlane.fx.speedFast", fallback: "Nhanh" },
  { ms: 480, key: "editPlane.fx.speedStandard", fallback: "Chuẩn" },
  { ms: 700, key: "editPlane.fx.speedSmooth", fallback: "Mượt" },
];
export const STAGGER_OPTIONS: readonly FxStaggerDelay[] = [0, 60, 120, 240];
export const EASING_OPTIONS: readonly { val: FxEasingPreset; key: string; fallback: string }[] = [
  { val: "snappy", key: "editPlane.fx.easeSnappy", fallback: "Snappy" },
  { val: "spring", key: "editPlane.fx.easeSpring", fallback: "Spring" },
  { val: "cinematic", key: "editPlane.fx.easeCinematic", fallback: "Cinematic" },
];
export const CHANNEL_LABELS: Record<FxChannel, [string, string]> = {
  entrance: ["editPlane.fx.channel.entrance", "Xuất hiện"],
  hover: ["editPlane.fx.channel.hover", "Hover"],
  ambient_particles_3d: ["editPlane.fx.channel.ambient", "Nền/Hạt"],
  border_glow: ["editPlane.fx.channel.border", "Viền"],
  data_interactive: ["editPlane.fx.channel.data", "Tương tác"],
  combo: ["editPlane.fx.channel.combo", "Tổ hợp"],
};
export const GROUP_HEADERS: readonly {
  group: FxUiGroup; key: string; shortKey: string; shortFallback: string; fallback: string; ruleKey: string; ruleFallback: string;
}[] = [
  { group: "entrance_scroll", key: "editPlane.fx.group.entrance", shortKey: "editPlane.fx.groupShort.entrance", shortFallback: "1. Xuất hiện", fallback: "1. Xuất hiện & Cuộn trang", ruleKey: "editPlane.fx.ruleSingle", ruleFallback: "Chọn 1" },
  { group: "hover_pointer", key: "editPlane.fx.group.hover", shortKey: "editPlane.fx.groupShort.hover", shortFallback: "2. Rê chuột", fallback: "2. Rê chuột & Ánh sáng", ruleKey: "editPlane.fx.ruleSinglePerChannel", ruleFallback: "Chọn 1/kênh (Rê chuột + Viền)" },
  { group: "ambient_particles_3d", key: "editPlane.fx.group.ambient", shortKey: "editPlane.fx.groupShort.ambient", shortFallback: "3. Hạt & 3D", fallback: "3. Hạt, Không gian & 3D", ruleKey: "editPlane.fx.ruleSingle", ruleFallback: "Chọn 1" },
  { group: "micro_interactions", key: "editPlane.fx.group.micro", shortKey: "editPlane.fx.groupShort.micro", shortFallback: "4. Vi mô (MIT)", fallback: "4. Phản hồi Tương tác Vi mô (MIT)", ruleKey: "editPlane.fx.ruleMulti", ruleFallback: "Kết hợp nhiều (tối đa 3)" },
];

export const FX_VI_TITLES: Readonly<Record<string, { label: string; desc: string }>> = {
  "reveal": { label: "Hiện mượt", desc: "Lên sáng êm dịu" },
  "reveal-up": { label: "Trượt lên", desc: "Nổi dần từ dưới" },
  "reveal-left": { label: "Trượt từ trái", desc: "Lướt nhẹ sang phải" },
  "reveal-right": { label: "Trượt từ phải", desc: "Lướt nhẹ sang trái" },
  "scale-in": { label: "Phóng nhẹ", desc: "Nở kích thước gọn" },
  "stagger": { label: "Nối tiếp nhau", desc: "Xuất hiện theo nhịp" },
  "blur-fade-in": { label: "Làm nét dần", desc: "Mờ sang rõ dịu mắt" },
  "clip-wipe-x": { label: "Quét mở ngang", desc: "Lộ diện theo vệt quét" },
  "parallax": { label: "Chiều sâu tầng", desc: "Tách lớp khi cuộn" },
  "hover-lift": { label: "Nâng thẻ nhẹ", desc: "Nhấc khối khi rê chuột" },
  "tilt": { label: "Nghiêng nhẹ", desc: "Nghiêng phản hồi con trỏ" },
  "tilt-3d": { label: "Nghiêng 3D ánh lóa", desc: "Xoay 3D theo con trỏ" },
  "magnetic": { label: "Hút nam châm", desc: "Nghiêng nhẹ về phía trỏ" },
  "spotlight": { label: "Đèn rọi điểm", desc: "Tỏa sáng theo chuột" },
  "glow-border": { label: "Viền phát sáng", desc: "Nhịp sáng nhẹ viền" },
  "border-beam": { label: "Quét ánh viền", desc: "Vệt sáng chạy quanh khung" },
  "shimmer-sweep": { label: "Quét sáng chéo", desc: "Ánh lướt qua bề mặt" },
  "glass-refract": { label: "Ánh kính mờ", desc: "Lấp lánh bề mặt kính" },
  "aurora": { label: "Sóng cực quang", desc: "Nền chuyển sắc dịu" },
  "mesh-gradient-drift": { label: "Lưới sắc trôi chậm", desc: "Nền chuyển sắc tự nhiên" },
  "particles": { label: "Hạt sáng nổi", desc: "Chuyển động hạt nhẹ" },
  "beam": { label: "Tia sáng lướt", desc: "Vệt sáng quét ngang" },
  "constellation": { label: "Chòm sao kết nối", desc: "Mạng lưới điểm sáng" },
  "dot-grid-pulse": { label: "Lưới hạt sao", desc: "Điểm sáng chiều sâu" },
  "orbital-ring": { label: "Vòng quỹ đạo", desc: "Hạt sáng xoay theo quỹ đạo" },
  "radar-sweep": { label: "Radar quét sóng", desc: "Tia quét vòng tròn telemetry" },
  "hyperframes-play": { label: "Phát kịch bản động", desc: "Nút phát timeline phân cảnh" },
  "hyperframes-scrubber": { label: "Thanh tua thời gian", desc: "Kéo xem từng khung hình" },
  "tabs": { label: "Chuyển tab trượt", desc: "Thanh chỉ báo tab trượt mượt" },
  "pricing-toggle": { label: "Công tắc gói cước", desc: "Đổi tháng/năm mượt mà" },
  "modal-open": { label: "Bật hộp thoại nổi", desc: "Hội thoại bật kèm nền mờ" },
  "counter": { label: "Đếm số liệu tăng dần", desc: "Số KPI chạy mượt từ 0" },
  "micro-tactile-press": { label: "Nhấn nút đàn hồi", desc: "Thu nhẹ 97% khi chạm nút" },
  "micro-copy-confirm-morph": { label: "Biến đổi ✓ khi sao chép", desc: "Đổi biểu tượng ✓ xác nhận copy" },
  "micro-hold-to-confirm": { label: "Giữ để xác nhận", desc: "Thanh tiến độ đầy dần khi giữ" },
  "micro-pill-tab-glide": { label: "Thanh trượt Pill", desc: "Viên thuốc nền trượt giữa các tab" },
  "micro-ripple-confirm": { label: "Gợn sóng chạm", desc: "Vòng sóng lan tỏa khi nhấn nút" },
  "micro-validation-shake": { label: "Rung nhẹ báo lỗi nhập", desc: "Rung ngang tinh tế khi sai dữ liệu" },
  "micro-floating-label": { label: "Nhãn nổi khi focus", desc: "Nhãn ô nhập trượt lên gọn gàng" },
  "micro-text-shimmer": { label: "Sóng chữ trạng thái", desc: "Ánh lướt qua dòng chữ đang tải" },
  "micro-disclosure-spring": { label: "Mở rộng Accordion lò xo", desc: "Đóng mở nội dung êm có độ nảy" },
  "micro-tooltip-pop": { label: "Bật chú giải nhanh", desc: "Tooltip nảy gọn khi trỏ chuột" },
  "micro-odometer-number-roll": { label: "Cuộn số KPI Odometer", desc: "Cuộn từng chữ số thẳng hàng" },
  "micro-delta-flash-up": { label: "Nháy tăng trưởng (+)", desc: "Loé xanh nhẹ khi chỉ số tăng" },
  "micro-delta-flash-down": { label: "Nháy cảnh báo (-)", desc: "Loé đỏ nhẹ khi chỉ số giảm" },
  "micro-progress-bar-spring": { label: "Thanh tiến độ lò xo", desc: "Thanh phần trăm dâng có quán tính" },
  "icon-anim-bell-ring": { label: "Chuông thông báo lắc", desc: "Lắc chuông khi có cảnh báo mới" },
  "icon-anim-check-draw": { label: "Vẽ dấu tick xác nhận", desc: "Kéo nét chữ V hoàn tất tác vụ" },
  "icon-anim-arrow-nudge": { label: "Đẩy nhẹ mũi tên CTA", desc: "Mũi tên nhích sang phải khi hover" },
  "icon-anim-sparkle-pop": { label: "Sao AI lấp lánh", desc: "Xoay nhẹ và bật sáng icon AI" },
  "icon-anim-refresh-spin": { label: "Xoay vòng làm mới", desc: "Xoay 180° gọn gàng khi đồng bộ" },
  "icon-anim-heart-pulse": { label: "Nhịp tim yêu thích", desc: "Đập hai nhịp mượt khi nhấn tim" },
  "micro-toast-stack-glide": { label: "Xếp lớp thông báo Toast", desc: "Thông báo mới đẩy lớp cũ trượt êm" },
  "micro-drawer-sheet-spring": { label: "Ngăn trượt lò xo", desc: "Drawer bật vào mượt từ cạnh" },
  "micro-badge-status-ping": { label: "Chấm Ping trực tuyến", desc: "Vòng sóng báo trạng thái hoạt động" },
  "micro-swipe-dismiss-snap": { label: "Vuốt gọn để đóng thẻ", desc: "Kéo thả đóng thẻ có lực đàn hồi" },
  "micro-spring-switch": { label: "Công tắc gạt lò xo", desc: "Núm gạt bật/tắt nảy nhẹ vượt đà" },
  "micro-magnetic-cta": { label: "Nút CTA hút con trỏ", desc: "Nút chính nghiêng theo hướng trỏ" },
  "micro-confetti-burst": { label: "Pháo hạt chúc mừng", desc: "Tỏa hạt nhỏ khi hoàn tất hành động" },
  "micro-like-burst": { label: "Nổ vòng sáng yêu thích", desc: "Vòng halo bung quanh tim khi click" },
  "micro-segmented-pill": { label: "Nền phân đoạn trượt mượt", desc: "Con chạy trượt giữa các lựa chọn" },
  "micro-focus-glow-input": { label: "Hào quang ô nhập liệu", desc: "Viền sáng dịu bao quanh ô đang gõ" },
  "micro-copy-tooltip-snap": { label: "Sao chép kèm nhãn Đã lưu", desc: "Hiện chip xác nhận tức thì ngay nút" },
  "micro-loading-dots-wave": { label: "Ba chấm gợn sóng tải", desc: "Ba hạt nhấp nhô lệch pha báo xử lý" },
  "micro-skeleton-shimmer": { label: "Khung xương tải Shimmer", desc: "Lớp sóng sáng quét qua khung đang tải" },
  "micro-drag-reorder-lift": { label: "Nhấc thẻ kéo sắp xếp", desc: "Nâng khối kèm vùng thả khi kéo thứ tự" },
  "micro-dropdown-scale": { label: "Bung menu theo điểm neo", desc: "Menu thả xuống phóng nhẹ từ nút gọi" },
  "micro-view-crossfade": { label: "Chuyển cảnh mờ chéo", desc: "Chuyển mượt giữa các màn hình và tab" },
  "text-char-blur-reveal": { label: "Hiện từng ký tự mờ", desc: "Tách ký tự lộ nét mượt" },
  "mask-gradient-sweep": { label: "Quét mặt nạ sáng", desc: "Mở dần theo góc gradient" },
  "seeded-tile-dissolve": { label: "Tan rã ô ngẫu nhiên", desc: "Khử hạt theo seed ổn định" },
  "svg-ring-arc-draw": { label: "Vẽ vòng tiến độ SVG", desc: "Kéo nét vòng cung số liệu" },
  "canvas-destination-out-wipe": { label: "Lau màn sương Canvas", desc: "Xóa lớp sương mở cảnh nền" },
  "scroll-nav-theme-crossfade": { label: "Đổi cực thanh điều hướng", desc: "Chuyển sáng tối theo cuộn" },
  "sticky-scroll-progress-chapter": { label: "Ghim chương kể chuyện", desc: "Neo khung theo nhịp cuộn" },
  "lens-refraction-card": { label: "Thấu kính khúc xạ", desc: "Bề mặt kính mờ viền sáng" },
  "ascii-glyph-matrix": { label: "Ma trận ký tự ASCII", desc: "Lưới ký tự chuyển sắc" },
  "kinetic-skew-velocity": { label: "Nghiêng động theo tốc độ", desc: "Phản hồi độ nghiêng khi cuộn" },
  "depth-relight-cursor": { label: "Chiếu sáng chiều sâu", desc: "Ánh sáng nổi khối theo chuột" },
  "viewport-capped-fluid-scale": { label: "Co giãn an toàn 720p", desc: "Khóa tỉ lệ theo chiều cao" },
  "aurora-silk-mesh": { label: "Lụa cực quang WebGL", desc: "Lưới sóng cực quang mượt trên GPU" },
  "nebula-domain-warp": { label: "Tinh vân biến dạng", desc: "Dòng chảy xoắn domain-warp chiều sâu" },
  "thermal-iridescent-field": { label: "Trường sắc nhiệt 3D", desc: "Trường ánh kim đổi sắc theo con trỏ" },
  "chromatic-caustics-glass": { label: "Tán sắc thủy tinh", desc: "Vân caustic khúc xạ RGB" },
  "anisotropic-brushed-foil": { label: "Kim loại xước dị hướng", desc: "Phản chiếu ánh xước brushed metallic" },
  "sdf-metaball-telemetry": { label: "Hạt lỏng SDF Metaball", desc: "Khối cầu hòa quyện cho KPI nổi bật" },
  "kinetic-torus-wireframe": { label: "Vòng Torus lưới 3D", desc: "Khung dây xoay không gian tương tác" },
  "faceted-prism-orbit": { label: "Lăng kính xoay 3D", desc: "Ánh xạ mặt cắt facet Three.js" },
};

export interface UnifiedEditPlaneEffectsTabProps {
  elementFfId?: string;
  surface: EditPlaneSurface;
  archetype: ComponentArchetype;
  disabled?: boolean;
  activeStack: FxStackEntry[];
  hasUnsavedCombo: boolean;
  speedMs: FxSpeedPreset;
  staggerDelayMs: FxStaggerDelay;
  easingPreset: FxEasingPreset;
  projectMaterials?: CatalogMaterialItem[];
  customizedKit?: CatalogMaterialItem[];
  userGlobalMaterials?: CatalogMaterialItem[];
  masterCatalog?: readonly CatalogMaterialItem[];
  onToggleEffect: (item: CatalogMaterialItem) => void;
  onApplyRecipe?: (items: CatalogMaterialItem[]) => void;
  onPreviewEffect?: (item: CatalogMaterialItem) => void;
  onClearPreviewEffect?: () => void;
  onRemoveFxId?: (fxId: string) => void;
  onRemoveChannel: (channel: FxChannel) => void;
  onChangeSpeed: (ms: FxSpeedPreset) => void;
  onChangeStagger: (ms: FxStaggerDelay) => void;
  onChangeEasing: (preset: FxEasingPreset) => void;
  onReplay: () => void;
  onSaveCombo: () => Promise<void> | void;
  onToggleStarPersonal?: (item: CatalogMaterialItem) => void;
  onOpenShowroom: () => void;
  onChangeParamOverride?: (fxId: string, over: Record<string, number>, cssVars: Record<string, string>) => void;
  scrubProgress?: number;
  onScrubTimeline?: (pct: number) => void;
}

export function resolveFriendlyFxLabels(item: CatalogMaterialItem, t: (k: string, d?: string) => string): { title: string; desc: string } {
  const curated = FX_VI_TITLES[item.id];
  if (curated) {
    return { title: t(`editPlane.fx.item.${item.id}.title`, curated.label), desc: t(`editPlane.fx.item.${item.id}.desc`, curated.desc) };
  }
  const readable = (item.title || item.id).replace(/[-_]+/g, " ");
  const fallbackDesc = GROUP_HEADERS.find((g) => g.group === item.uiGroup)?.shortFallback ?? "Hiệu ứng trực quan";
  return { title: item.titleKey ? t(item.titleKey, readable) : readable, desc: fallbackDesc };
}

export function resolveEntryTitle(fxId: string, catalogItem: CatalogMaterialItem | undefined, t: (k: string, d?: string) => string): string {
  if (catalogItem) return resolveFriendlyFxLabels(catalogItem, t).title;
  const curated = FX_VI_TITLES[fxId];
  return curated ? t(`editPlane.fx.item.${fxId}.title`, curated.label) : fxId;
}

export function filterEffectsDualDimension(opts: {
  items: readonly CatalogMaterialItem[];
  surface: EditPlaneSurface;
  archetype: ComponentArchetype;
  showAll: boolean;
}): CatalogMaterialItem[] {
  const { items, surface, archetype, showAll } = opts;
  return items.filter((item) => {
    const surfaceOk = item.allowedSurfaces.length === 0 || item.allowedSurfaces.includes(surface);
    if (!surfaceOk) return false;
    return showAll || item.allowedContexts.length === 0 || item.allowedContexts.includes(archetype);
  });
}

export function pickBalancedProjectFx(
  catalogPool: readonly CatalogMaterialItem[],
  surface: EditPlaneSurface,
  archetype: ComponentArchetype
): CatalogMaterialItem[] {
  const contextual = filterEffectsDualDimension({ items: catalogPool, surface, archetype, showAll: false });
  const surfaceOnly = filterEffectsDualDimension({ items: catalogPool, surface, archetype, showAll: true });
  const result: CatalogMaterialItem[] = [];
  for (const grp of GROUP_HEADERS) {
    const picked = contextual.filter((it) => it.uiGroup === grp.group).slice(0, MAX_PROJECT_FX_PER_GROUP);
    result.push(...(picked.length > 0 ? picked : surfaceOnly.filter((it) => it.uiGroup === grp.group).slice(0, MAX_PROJECT_FX_PER_GROUP)));
  }
  return result.length > 0 ? result : [...catalogPool.slice(0, FALLBACK_PROJECT_FX_CAP)];
}
