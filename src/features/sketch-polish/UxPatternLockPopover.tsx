// @story cognitive-v3
// @implements Stage 3 UX Pattern Lock Popover (V35 SQLite project_ux_patterns, Zero-Tailwind semantic CSS vars)
import React, { useCallback, useEffect, useRef, useState } from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { getUxPatterns, putUxPatterns } from "../../api/cognitive-studio";
import type { UxPatternItem } from "../../lib/validations/cognitive-studio";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const NAV_SHELL_OPTIONS = [
  "Sidebar + Contextual Topbar",
  "Topbar + Tabs",
  "Minimal Chromeless + Floating Dock",
] as const;

const DEFAULT_UX_PATTERNS: UxPatternItem[] = [
  {
    patternId: "master-detail-drawer",
    name: "Master-Detail RightDrawer [5.25]",
    category: "Overlay",
    rationale: "Giữ context danh sách khi xem/sửa chi tiết.",
    locked: true,
  },
  {
    patternId: "datatable-filterbar",
    name: "DataTable + FilterBar [5.21/5.22]",
    category: "Data Display",
    rationale: "Chuẩn hóa lọc, tìm kiếm, phân trang & trạng thái rỗng.",
    locked: true,
  },
  {
    patternId: "confirm-modal-toast",
    name: "ConfirmModal + Toast [5.12/5.26]",
    category: "Feedback",
    rationale: "Cảnh báo hành động nhạy cảm và phản hồi tức thì.",
    locked: true,
  },
  {
    patternId: "substate-coverage",
    name: "4 Sub-States (DEFAULT/EMPTY/LOADING/ERROR)",
    category: "Resilience",
    rationale: "Mỗi màn hình có đủ skeleton, empty CTA và retry.",
    locked: true,
  },
  {
    patternId: "keyboard-accessibility",
    name: "Esc / Cmd+K Keyboard Focus",
    category: "A11y",
    rationale: "Điều hướng bàn phím nhất quán và đóng overlay bằng Esc.",
    locked: false,
  },
];

const POPOVER_STYLE: React.CSSProperties = {
  position: "absolute",
  top: "calc(100% + 6px)",
  right: 0,
  width: "min(320px, 86vw)",
  padding: "12px",
  borderRadius: "var(--radius-sm)",
  backgroundColor: "var(--bg-surface)",
  border: "1px solid var(--border-default)",
  boxShadow: "var(--shadow-lg)",
  zIndex: 55,
  display: "flex",
  flexDirection: "column",
  gap: "10px",
};

export interface UxPatternLockPopoverProps {
  projectId?: string;
  onLockedSaved?: (summaryText: string) => void;
}

export const UxPatternLockPopover: React.FC<UxPatternLockPopoverProps> = ({
  projectId,
  onLockedSaved,
}) => {
  const isValidProject = Boolean(projectId && UUID_RE.test(projectId));
  const [isOpen, setIsOpen] = useState(false);
  const [selectedNav, setSelectedNav] = useState<string>(NAV_SHELL_OPTIONS[0]);
  const [patterns, setPatterns] = useState<UxPatternItem[]>(DEFAULT_UX_PATTERNS);
  const [revision, setRevision] = useState<number>(0);
  const [isLocked, setIsLocked] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const loadFromServer = useCallback(async () => {
    if (!isValidProject || !projectId) return;
    try {
      const res = await getUxPatterns(projectId);
      if (res.data.selectedNavigation) setSelectedNav(res.data.selectedNavigation);
      if (res.data.patterns.length > 0) setPatterns(res.data.patterns);
      setRevision(res.data.revision);
      setIsLocked(Boolean(res.data.lockedAt));
      setErrorMsg(null);
    } catch {
      /* keep local defaults until saved */
    }
  }, [isValidProject, projectId]);

  useEffect(() => {
    void loadFromServer();
  }, [loadFromServer]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onUiEvents = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          projectId?: string;
          uiEvents?: Array<{ type?: string; kind?: string }>;
        }>
      ).detail;
      if (detail?.projectId && projectId && detail.projectId !== projectId) return;
      if (
        detail?.uiEvents?.some(
          (e) => e.type === "UX_PATTERNS_UPDATED" || e.kind === "ux-patterns-locked"
        )
      ) {
        void loadFromServer();
      }
    };
    const onOpenPanel = () => setIsOpen(true);
    window.addEventListener("cowok:ui-events", onUiEvents);
    window.addEventListener("cowok:open-ux-pattern-lock", onOpenPanel);
    return () => {
      window.removeEventListener("cowok:ui-events", onUiEvents);
      window.removeEventListener("cowok:open-ux-pattern-lock", onOpenPanel);
    };
  }, [loadFromServer, projectId]);

  useEffect(() => {
    if (!isOpen) return;
    const onDown = (ev: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(ev.target as Node)) {
        setIsOpen(false);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setIsOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [isOpen]);

  const togglePattern = (patternId: string) => {
    setPatterns((prev) =>
      prev.map((p) => (p.patternId === patternId ? { ...p, locked: !p.locked } : p))
    );
  };

  const handleSaveAndLock = async () => {
    if (!isValidProject || !projectId) {
      setIsLocked(true);
      setIsOpen(false);
      return;
    }
    setIsSaving(true);
    setErrorMsg(null);
    try {
      const res = await putUxPatterns({
        projectId,
        selectedNavigation: selectedNav,
        patterns,
      });
      setRevision(res.data.revision);
      setIsLocked(Boolean(res.data.lockedAt));
      const lockedNames = res.data.patterns.filter((p) => p.locked).map((p) => p.name);
      onLockedSaved?.(
        `Đã khóa Bước 3 · UX Pattern (${res.data.selectedNavigation}): ${lockedNames.join(", ") || "Cấu hình cơ bản"}`
      );
      setIsOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Không thể lưu UX Pattern.");
    } finally {
      setIsSaving(false);
    }
  };

  const lockedCount = patterns.filter((p) => p.locked).length;

  return (
    <div ref={containerRef} style={{ position: "relative", display: "inline-flex" }}>
      <button
        type="button"
        className="sp-chip-btn"
        data-testid="ux-pattern-lock-btn"
        title="Bước 3 · Khóa Navigation Shell & UX Pattern"
        onClick={() => setIsOpen((prev) => !prev)}
        style={{
          whiteSpace: "nowrap",
          padding: "0 7px",
          borderColor: isLocked ? "var(--action-primary)" : "var(--border-default)",
          color: isLocked ? "var(--action-primary)" : "var(--text-primary)",
        }}
      >
        <BrandIcon name={isLocked ? "lock" : "layout-grid"} size={13} strokeWidth={1.85} color="currentColor" />
        <span>{isLocked ? `3. UX Đã khóa (${lockedCount})` : "3. Khóa UX Pattern"}</span>
      </button>

      {isOpen && (
        <div role="dialog" aria-label="Bước 3 · Khóa UX Pattern" data-testid="ux-pattern-lock-panel" style={POPOVER_STYLE}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
            <strong style={{ fontSize: "12.5px", color: "var(--text-primary)" }}>
              Bước 3 · Chốt Navigation & UX Patterns {revision > 0 ? `(rev ${revision})` : ""}
            </strong>
            <button
              type="button"
              aria-label="Đóng"
              onClick={() => setIsOpen(false)}
              style={{
                width: "22px",
                height: "22px",
                borderRadius: "var(--radius-xs)",
                border: "1px solid var(--border-default)",
                backgroundColor: "var(--bg-elevated)",
                color: "var(--text-secondary)",
                cursor: "pointer",
              }}
            >
              ×
            </button>
          </div>

          <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "11px", color: "var(--text-secondary)" }}>
            <span>Khung điều hướng chính (Navigation Shell)</span>
            <select
              data-testid="ux-nav-shell-select"
              value={selectedNav}
              onChange={(e) => setSelectedNav(e.target.value)}
              style={{
                height: "30px",
                padding: "0 8px",
                borderRadius: "var(--radius-xs)",
                border: "1px solid var(--border-default)",
                backgroundColor: "var(--bg-elevated)",
                color: "var(--text-primary)",
                fontSize: "11.5px",
              }}
            >
              {NAV_SHELL_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </label>

          <div style={{ display: "flex", flexDirection: "column", gap: "6px", maxHeight: "200px", overflowY: "auto" }}>
            {patterns.map((pat) => (
              <label
                key={pat.patternId}
                data-testid={`ux-pattern-item-${pat.patternId}`}
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: "8px",
                  padding: "6px 8px",
                  borderRadius: "var(--radius-xs)",
                  border: "1px solid var(--border-default)",
                  backgroundColor: pat.locked ? "var(--bg-elevated)" : "var(--bg-canvas)",
                  cursor: "pointer",
                  fontSize: "11px",
                }}
              >
                <input
                  type="checkbox"
                  checked={pat.locked}
                  onChange={() => togglePattern(pat.patternId)}
                  style={{ marginTop: "2px" }}
                />
                <span style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                  <strong style={{ color: "var(--text-primary)", fontSize: "11.5px" }}>{pat.name}</strong>
                  <span style={{ color: "var(--text-secondary)" }}>{pat.rationale}</span>
                </span>
              </label>
            ))}
          </div>

          {errorMsg && (
            <div role="alert" style={{ fontSize: "11px", color: "var(--state-danger)" }}>
              {errorMsg}
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "flex-end", gap: "6px" }}>
            <button
              type="button"
              data-testid="ux-pattern-save-lock-btn"
              disabled={isSaving}
              onClick={() => { void handleSaveAndLock(); }}
              style={{
                height: "28px",
                padding: "0 12px",
                borderRadius: "var(--radius-xs)",
                border: "1px solid var(--action-primary)",
                backgroundColor: "var(--action-primary)",
                color: "var(--action-primary-fg)",
                fontSize: "11.5px",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {isSaving ? "Đang lưu..." : "Chốt & Khóa UX Pattern"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
