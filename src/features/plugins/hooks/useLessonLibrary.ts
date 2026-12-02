// @story 16.4
// @implements AC-03 (User Lesson & Reference Library State Hooks)
import { useCallback, useEffect, useState, type RefObject } from "react";
import type { CraftGovernanceClient } from "../../../api/craft-governance";
import type { CowokToastTone } from "../../../components/ui/CowokToast";
import { useTranslation } from "../../../hooks/useTranslation";
import type { CraftLessonSummary } from "../../../lib/validations/plugin-center";

export type LessonLibraryPort = Pick<
  CraftGovernanceClient,
  "getCraftLessons" | "getCraftLessonDetail"
>;

export const ZONE2_PINNED_LESSONS_EVENT = "cowok:zone2-lessons-changed";

export function zone2StorageKey(projectId: string, activeSessionId?: string): string {
  const sessionKey = activeSessionId?.trim() || "session-1";
  return `cowok.zone2Lessons.${projectId}.${sessionKey}`;
}

function parseSlugList(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

export function readStoredZone2Slugs(storageKey: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    const localRaw = window.localStorage.getItem(storageKey);
    if (localRaw !== null) return parseSlugList(localRaw);
    return parseSlugList(window.sessionStorage.getItem(storageKey));
  } catch {
    return [];
  }
}

export function readZone2PinnedLessons(projectId: string, activeSessionId?: string): string[] {
  return readStoredZone2Slugs(zone2StorageKey(projectId, activeSessionId));
}

function writeStoredZone2Slugs(
  storageKey: string,
  slugs: string[],
  meta: { projectId: string; activeSessionId?: string }
): void {
  if (typeof window === "undefined") return;
  const serialized = JSON.stringify(slugs);
  try {
    window.localStorage.setItem(storageKey, serialized);
  } catch {
    // Ignore storage quota restrictions in private contexts
  }
  try {
    window.sessionStorage.setItem(storageKey, serialized);
  } catch {
    // Ignore storage quota restrictions in private contexts
  }
  window.dispatchEvent(
    new CustomEvent(ZONE2_PINNED_LESSONS_EVENT, {
      detail: {
        projectId: meta.projectId,
        activeSessionId: meta.activeSessionId?.trim() || "session-1",
        slugs,
      },
    })
  );
}

export function useCraftLessonsFetch(port: LessonLibraryPort) {
  const [lessons, setLessons] = useState<CraftLessonSummary[]>([]);
  const [tier1Hash, setTier1Hash] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await port.getCraftLessons();
      setLessons(res.data.lessons);
      setTier1Hash(res.data.tier1IndexSha256);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load craft lessons");
    } finally {
      setLoading(false);
    }
  }, [port]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { lessons, tier1Hash, loading, error, reload };
}

export function useLessonReader(port: LessonLibraryPort) {
  const [selectedLesson, setSelectedLesson] = useState<CraftLessonSummary | null>(null);
  const [detailMarkdown, setDetailMarkdown] = useState("");
  const [loadingDetail, setLoadingDetail] = useState(false);

  const openLesson = useCallback(
    async (lesson: CraftLessonSummary) => {
      setSelectedLesson(lesson);
      setDetailMarkdown(lesson.description);
      setLoadingDetail(true);
      try {
        const detail = await port.getCraftLessonDetail(lesson.slug);
        setDetailMarkdown(detail.data.markdown);
      } catch {
        setDetailMarkdown(lesson.description);
      } finally {
        setLoadingDetail(false);
      }
    },
    [port]
  );

  const closeLesson = useCallback(() => setSelectedLesson(null), []);
  return { selectedLesson, detailMarkdown, loadingDetail, openLesson, closeLesson };
}

export function useZone2LessonPins(
  projectId: string,
  activeSessionId: string | undefined,
  onPinZone2?: (lesson: CraftLessonSummary) => void,
  onUnpinZone2?: (slug: string) => void
) {
  const { t } = useTranslation();
  const storageKey = zone2StorageKey(projectId, activeSessionId);
  const [pinnedSlugs, setPinnedSlugs] = useState<string[]>(() => readStoredZone2Slugs(storageKey));
  const [toast, setToast] = useState<{ tone: CowokToastTone; message: string } | null>(null);

  useEffect(() => {
    setPinnedSlugs(readStoredZone2Slugs(storageKey));
  }, [storageKey]);

  const handlePinZone2 = useCallback(
    (lesson: CraftLessonSummary) => {
      setPinnedSlugs((prev) => {
        const next = prev.includes(lesson.slug) ? prev : [...prev, lesson.slug];
        writeStoredZone2Slugs(storageKey, next, { projectId, activeSessionId });
        return next;
      });
      onPinZone2?.(lesson);
      setToast({
        tone: "success",
        message: `${t("lessonLibrary.pinnedToastPrefix", "Pinned to Zone 2 session")}: ${lesson.slug}`,
      });
    },
    [activeSessionId, onPinZone2, projectId, storageKey, t]
  );

  const handleUnpinZone2 = useCallback(
    (slug: string) => {
      setPinnedSlugs((prev) => {
        const next = prev.filter((item) => item !== slug);
        writeStoredZone2Slugs(storageKey, next, { projectId, activeSessionId });
        return next;
      });
      onUnpinZone2?.(slug);
      setToast({
        tone: "info",
        message: `${t("lessonLibrary.unpinnedToastPrefix", "Removed from Zone 2 session")}: ${slug}`,
      });
    },
    [activeSessionId, onUnpinZone2, projectId, storageKey, t]
  );

  const dismissToast = useCallback(() => setToast(null), []);
  return { pinnedSlugs, toast, handlePinZone2, handleUnpinZone2, dismissToast };
}

export function useSearchFocusShortcut(searchInputRef: RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f" && searchInputRef.current) {
        e.preventDefault();
        searchInputRef.current.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [searchInputRef]);
}

export function useEscapeDismiss(enabled: boolean, onClose: () => void) {
  useEffect(() => {
    if (!enabled) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [enabled, onClose]);
}
