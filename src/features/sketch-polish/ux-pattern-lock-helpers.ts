// @story cognitive-v3
// @implements Helpers & State Hook for UxPatternLockPopover (V35 + V48)
import { useEffect, useState } from "react";
import { getUxPatterns } from "../../api/cognitive-studio";
import { demoteProjectPattern, listProjectPatterns, promoteProjectPattern } from "../../api/deliverables";
import type { UxPatternItem } from "../../lib/validations/cognitive-studio";
import type { DeliverableKind } from "../../lib/validations/deliverables";
import type { PatternEnforcement, PatternScopeType } from "../../lib/validations/deliverable-patterns";

export type ScopedUxPatternItem = UxPatternItem & {
  enforcement?: PatternEnforcement;
  scopeType?: PatternScopeType;
};

export const NAV_SHELL_OPTIONS = [
  "Sidebar + Contextual Topbar",
  "Topbar + Tabs",
  "Minimal Chromeless + Floating Dock",
] as const;

const DEFAULT_APP_UX_PATTERNS: ScopedUxPatternItem[] = [
  { patternId: "master-detail-drawer", name: "Master-Detail RightDrawer [5.25]", category: "Overlay", rationale: "Giữ context danh sách khi xem/sửa chi tiết.", locked: true, enforcement: "promoted", scopeType: "kind" },
  { patternId: "datatable-filterbar", name: "DataTable + FilterBar [5.21/5.22]", category: "Data Display", rationale: "Chuẩn hóa lọc, tìm kiếm, phân trang & trạng thái rỗng.", locked: true, enforcement: "promoted", scopeType: "kind" },
  { patternId: "confirm-modal-toast", name: "ConfirmModal + Toast [5.12/5.26]", category: "Feedback", rationale: "Cảnh báo hành động nhạy cảm và phản hồi tức thì.", locked: true, enforcement: "promoted", scopeType: "project" },
  { patternId: "substate-coverage", name: "4 Sub-States (DEFAULT/EMPTY/LOADING/ERROR)", category: "Resilience", rationale: "Mỗi màn hình có đủ skeleton, empty CTA và retry.", locked: true, enforcement: "promoted", scopeType: "kind" },
  { patternId: "keyboard-accessibility", name: "Esc / Cmd+K Keyboard Focus", category: "A11y", rationale: "Điều hướng bàn phím nhất quán và đóng overlay bằng Esc.", locked: false, enforcement: "reference", scopeType: "project" },
];

const DEFAULT_WEBSITE_UX_PATTERNS: ScopedUxPatternItem[] = [
  { patternId: "hero-narrative-cta", name: "Hero Narrative + Primary CTA", category: "Narrative", rationale: "Định vị thông điệp giá trị và nút chuyển đổi đầu trang.", locked: true, enforcement: "promoted", scopeType: "kind" },
  { patternId: "bento-proof-grid", name: "Bento Feature & Proof Grid", category: "Layout", rationale: "Trình bày lợi ích sản phẩm theo nhịp lưới linh hoạt.", locked: false, enforcement: "reference", scopeType: "kind" },
  { patternId: "sticky-anchor-nav", name: "Sticky Top Nav + Section Anchors", category: "Navigation", rationale: "Điều hướng mượt giữa các section và CTA cố định.", locked: true, enforcement: "promoted", scopeType: "kind" },
];

const DEFAULT_DECK_UX_PATTERNS: ScopedUxPatternItem[] = [
  { patternId: "deck-16-9-safe-grid", name: "16:9 Safe-Area Typography Grid", category: "Deck Layout", rationale: "Bảo đảm lề an toàn và khả năng đọc từ xa trên slide 16:9.", locked: true, enforcement: "promoted", scopeType: "kind" },
  { patternId: "deck-single-chart-focus", name: "Max 1 Primary Chart per Slide", category: "Data Visual", rationale: "Mỗi slide tập trung một luận điểm và một biểu đồ chính.", locked: false, enforcement: "reference", scopeType: "kind" },
  { patternId: "deck-speaker-notes-sync", name: "Speaker Notes + Presenter Sync", category: "Presentation", rationale: "Đồng bộ ghi chú diễn giả và nhịp chuyển slide.", locked: true, enforcement: "promoted", scopeType: "project" },
];

function defaultPatternsForKind(kind: DeliverableKind): ScopedUxPatternItem[] {
  if (kind === "website") return DEFAULT_WEBSITE_UX_PATTERNS;
  if (kind === "deck") return DEFAULT_DECK_UX_PATTERNS;
  return DEFAULT_APP_UX_PATTERNS;
}

async function fetchScopedPatterns(
  projectId: string,
  activeDeliverableKind: DeliverableKind,
  activeScope: PatternScopeType,
  activeCapsuleId?: string
) {
  const [uxRes, patternRes] = await Promise.all([
    getUxPatterns(projectId).catch(() => null),
    listProjectPatterns(projectId, {
      kind: activeDeliverableKind,
      scope: activeScope,
      capsuleId: activeScope === "capsule" ? activeCapsuleId : undefined,
    }).catch(() => null),
  ]);
  let patterns: ScopedUxPatternItem[] | undefined;
  if (uxRes && uxRes.data.patterns.length > 0 && activeDeliverableKind === "app") {
    patterns = uxRes.data.patterns.map((p) => ({ ...p, enforcement: p.locked ? "promoted" : "reference", scopeType: "kind" }));
  }
  let serverPromotedSlugs: string[] = [];
  if (patternRes && patternRes.entries.length > 0) {
    patterns = patternRes.entries.map((entry) => ({
      patternId: entry.patternSlug, name: entry.title, category: entry.kindCategory, rationale: entry.specExcerpt || entry.patternSlug,
      locked: entry.enforcement === "promoted", enforcement: entry.enforcement, scopeType: entry.scopeType,
    }));
    serverPromotedSlugs = patternRes.entries.filter((entry) => entry.enforcement === "promoted").map((entry) => entry.patternSlug);
  }
  return { selectedNav: uxRes?.data.selectedNavigation, patterns, revision: uxRes?.data.revision, isLocked: uxRes ? Boolean(uxRes.data.lockedAt) : undefined, serverPromotedSlugs };
}

/** State manager hook for UxPatternLockPopover scoped queries and reloads. */
export function useUxPatternPopoverState(params: {
  projectId?: string;
  activeDeliverableKind: DeliverableKind;
  activeScope: PatternScopeType;
  activeCapsuleId?: string;
  isValidProject: boolean;
}) {
  const { projectId, activeDeliverableKind, activeScope, activeCapsuleId, isValidProject } = params;
  const [selectedNav, setSelectedNav] = useState<string>(NAV_SHELL_OPTIONS[0]);
  const [patterns, setPatterns] = useState<ScopedUxPatternItem[]>(() => defaultPatternsForKind(activeDeliverableKind));
  const [serverPromotedSlugs, setServerPromotedSlugs] = useState<string[]>([]);
  const [revision, setRevision] = useState<number>(0);
  const [isLocked, setIsLocked] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  useEffect(() => { setPatterns(defaultPatternsForKind(activeDeliverableKind)); setServerPromotedSlugs([]); }, [activeDeliverableKind]);

  useEffect(() => {
    if (!isValidProject || !projectId) return;
    let cancelled = false;
    void fetchScopedPatterns(projectId, activeDeliverableKind, activeScope, activeCapsuleId).then((res) => {
      if (cancelled) return;
      if (res.selectedNav) setSelectedNav(res.selectedNav);
      if (res.patterns) setPatterns(res.patterns);
      setServerPromotedSlugs(res.serverPromotedSlugs);
      if (typeof res.revision === "number") setRevision(res.revision);
      if (typeof res.isLocked === "boolean") setIsLocked(res.isLocked);
      setErrorMsg(null);
    }).catch((err) => {
      if (!cancelled && err instanceof Error) setErrorMsg(err.message);
    });
    return () => { cancelled = true; };
  }, [activeCapsuleId, activeDeliverableKind, activeScope, isValidProject, projectId, reloadNonce]);

  return { selectedNav, setSelectedNav, patterns, setPatterns, serverPromotedSlugs, setServerPromotedSlugs, revision, setRevision, isLocked, setIsLocked, errorMsg, setErrorMsg, bumpReload: () => setReloadNonce((n) => n + 1) };
}

/** Persist a single pattern promotion or demotion action with error propagation. */
export function persistEnforcementChange(opts: {
  projectId: string | undefined;
  isValidProject: boolean;
  pat: ScopedUxPatternItem;
  next: PatternEnforcement;
  activeDeliverableKind: DeliverableKind;
  activeScope: PatternScopeType;
  activeCapsuleId: string | undefined;
  onError: (msg: string) => void;
}): void {
  const { projectId, isValidProject, pat, next, activeDeliverableKind, activeScope, activeCapsuleId, onError } = opts;
  if (!isValidProject || !projectId) return;
  const call = next === "promoted"
    ? promoteProjectPattern(projectId, { patternSlug: pat.patternId, title: pat.name, appliesTo: [activeScope === "project" ? "all" : activeDeliverableKind], scopeType: activeScope, specExcerpt: pat.rationale, sourceCapsuleId: activeCapsuleId })
    : demoteProjectPattern(projectId, { patternSlug: pat.patternId, targetEnforcement: "reference" });
  void call.catch((err) => { onError(err instanceof Error ? err.message : "Không thể cập nhật chuẩn UX Pattern."); });
}
