// @story 17.11
// @implements AC-04, AC-05, AC-08 (State, Catalog Filtering & Guarded Actions for DesignSystemExplorer)
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  applyDesignSystemToProject,
  getDesignSystemDetail,
  listDesignSystems,
} from "../../../api/design-systems";
import { useTranslation } from "../../../hooks/useTranslation";
import type {
  DesignSystemEntryDto,
  ListDesignSystemsResponse,
} from "../../../lib/validations/design-systems";

export const DS_PAGE_LIMIT = 12;
const UUID_PROJECT_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CARD_SWATCH_LIMIT = 4;
const QUOTE_DO_LIMIT = 2;

export function derivePreviewCssVars(entry: DesignSystemEntryDto): Record<string, string> {
  const vars: Record<string, string> = {};
  const p = entry.palette;
  if (p.backgroundHex) vars["--bg-canvas"] = p.backgroundHex;
  if (p.surfaceHex) vars["--bg-surface"] = p.surfaceHex;
  if (p.textHex) vars["--text-primary"] = p.textHex;
  if (p.primaryHex || p.accentHex) vars["--action-primary"] = (p.primaryHex ?? p.accentHex) as string;
  if (entry.typography.headingFont) vars["--font-heading"] = entry.typography.headingFont;
  if (entry.typography.bodyFont) vars["--font-body"] = entry.typography.bodyFont;
  if (entry.typography.monoFont) vars["--font-mono"] = entry.typography.monoFont;
  return vars;
}

export function isLockedBrandConflict(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const rec = err as { status?: number; code?: string; message?: string };
  return (
    rec.status === 409 ||
    rec.code === "LOCKED_BRAND_RECEIPT_REQUIRED" ||
    String(rec.message ?? "").includes("LOCKED_BRAND_RECEIPT_REQUIRED")
  );
}

export function formatDesignSystemAgentQuote(entry: DesignSystemEntryDto): string {
  const swatches = entry.palette.swatches
    .slice(0, CARD_SWATCH_LIMIT)
    .map((s) => `${s.role}:${s.hex}`)
    .join(", ");
  const dos = entry.dos.slice(0, QUOTE_DO_LIMIT).join(" | ");
  const donts = entry.donts.slice(0, QUOTE_DO_LIMIT).join(" | ");
  return [
    `[Design System · ${entry.title}] cowok://design-craft/catalogs/design-systems/${entry.slug}`,
    swatches ? `Colors: ${swatches}` : "",
    `Fonts: ${entry.typography.headingFont} / ${entry.typography.bodyFont}`,
    dos ? `Do: ${dos}` : "",
    donts ? `Don't: ${donts}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function matchesPlatform(item: DesignSystemEntryDto, platform: string): boolean {
  if (!platform || platform === "all") return true;
  const plats = item.platforms ?? ["web"];
  const hasWeb = plats.includes("web");
  const hasMobile = plats.includes("mobile");
  if (platform === "cross") return hasWeb && hasMobile;
  if (platform === "mobile") return hasMobile;
  if (platform === "web") return hasWeb || (!hasWeb && !hasMobile);
  return true;
}

function getFilteredInitialEntries(
  items: DesignSystemEntryDto[],
  query: string,
  category: string,
  platform: string,
  offset: number,
): { pageItems: DesignSystemEntryDto[]; total: number } {
  const q = query.trim().toLowerCase();
  const filtered = items.filter((item) => {
    const catOk = category === "all" || item.category === category;
    const platOk = matchesPlatform(item, platform);
    const qOk =
      !q ||
      item.title.toLowerCase().includes(q) ||
      item.slug.includes(q) ||
      item.vibeTags.some((v) => v.toLowerCase().includes(q));
    return catOk && platOk && qOk;
  });
  return { pageItems: filtered.slice(offset, offset + DS_PAGE_LIMIT), total: filtered.length };
}

export function useDesignSystemCatalogLoader(opts: {
  initialData?: ListDesignSystemsResponse;
  query: string;
  category: string;
  platform?: string;
  offset: number;
}) {
  const platform = opts.platform ?? "all";
  const [data, setData] = useState<ListDesignSystemsResponse | null>(opts.initialData ?? null);
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    if (opts.initialData) {
      setData(opts.initialData);
      return;
    }
    let cancelled = false;
    void listDesignSystems({ q: opts.query, category: opts.category, platform, limit: DS_PAGE_LIMIT, offset: opts.offset })
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setLoadError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : "LOAD_FAILED");
      });
    return () => {
      cancelled = true;
    };
  }, [opts.category, opts.initialData, opts.offset, opts.query, platform]);

  const { displayedItems, totalCount } = useMemo(() => {
    const items = data?.items ?? [];
    if (opts.initialData) {
      const { pageItems, total } = getFilteredInitialEntries(items, opts.query, opts.category, platform, opts.offset);
      return { displayedItems: pageItems, totalCount: total };
    }
    return { displayedItems: items, totalCount: data?.total ?? 0 };
  }, [data?.items, data?.total, opts.category, opts.initialData, opts.offset, opts.query, platform]);

  return { displayedItems, totalCount, loadError };
}

async function executePreviewDesignSystem(
  projectId: string,
  entry: DesignSystemEntryDto,
): Promise<Record<string, string>> {
  if (UUID_PROJECT_RE.test(projectId)) {
    const res = await applyDesignSystemToProject(projectId, entry.slug, { mode: "preview" });
    return res.previewCssVars;
  }
  return derivePreviewCssVars(entry);
}

async function executeApplyDesignSystem(
  projectId: string,
  entry: DesignSystemEntryDto,
  confirmOverride: boolean,
): Promise<{ cssVars: Record<string, string>; persisted: boolean }> {
  const pid = projectId || "";
  if (!UUID_PROJECT_RE.test(pid)) {
    return { cssVars: derivePreviewCssVars(entry), persisted: false };
  }
  const res = await applyDesignSystemToProject(pid, entry.slug, {
    mode: "apply",
    confirmLockedRuleOverride: confirmOverride,
  });
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("cowok:project-state-invalidated", {
        detail: { projectId: pid, kind: "DESIGN_TOKENS_APPLIED" },
      }),
    );
  }
  return { cssVars: res.previewCssVars, persisted: true };
}

function useDesignSystemCardSelection(initialData?: ListDesignSystemsResponse) {
  const [selectedEntry, setSelectedEntry] = useState<DesignSystemEntryDto | null>(null);
  const [lockConflict, setLockConflict] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const detailReqIdRef = useRef(0);

  const selectCard = useCallback(
    (entry: DesignSystemEntryDto) => {
      const reqId = ++detailReqIdRef.current;
      const isClosing = selectedEntry?.slug === entry.slug;
      setSelectedEntry(isClosing ? null : entry);
      setLockConflict(false);
      setFeedbackMsg(null);
      setActionError(null);
      if (isClosing || initialData) return;
      void getDesignSystemDetail(entry.slug)
        .then((res) => { if (detailReqIdRef.current === reqId) setSelectedEntry(res.entry); })
        .catch((err) => { if (detailReqIdRef.current === reqId) setActionError(err instanceof Error ? err.message : "DETAIL_FAILED"); });
    },
    [initialData, selectedEntry?.slug],
  );

  return {
    selectedEntry, setSelectedEntry, lockConflict, setLockConflict,
    feedbackMsg, setFeedbackMsg, actionError, setActionError, selectCard,
  };
}

function useRunDesignSystemAction(
  sel: ReturnType<typeof useDesignSystemCardSelection>,
  targetEntry: DesignSystemEntryDto | null,
) {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const runAction = useCallback(
    async (kind: "preview" | "apply", fn: (entry: DesignSystemEntryDto) => Promise<void>, fallbackErr: string) => {
      if (!targetEntry) return;
      setBusyAction(kind);
      if (kind === "apply") sel.setLockConflict(false);
      sel.setActionError(null);
      sel.setFeedbackMsg(null);
      try {
        await fn(targetEntry);
      } catch (err) {
        if (kind === "apply" && isLockedBrandConflict(err)) sel.setLockConflict(true);
        else sel.setActionError(err instanceof Error ? err.message : fallbackErr);
      } finally {
        setBusyAction(null);
      }
    },
    [sel, targetEntry],
  );
  return { busyAction, runAction };
}

export function useDesignSystemActions(opts: {
  projectId: string;
  initialData?: ListDesignSystemsResponse;
  externalEntry?: DesignSystemEntryDto | null;
  onPreviewTokens?: (cssVars: Record<string, string>, label: string) => void;
}) {
  const { t } = useTranslation();
  const sel = useDesignSystemCardSelection(opts.initialData);
  const targetEntry = opts.externalEntry ?? sel.selectedEntry;
  const [appliedSlug, setAppliedSlug] = useState<string | null>(null);
  const { busyAction, runAction } = useRunDesignSystemAction(sel, targetEntry);

  const tryCanvas = useCallback(
    () => runAction("preview", async (entry) => {
      const vars = await executePreviewDesignSystem(opts.projectId, entry);
      opts.onPreviewTokens?.(vars, entry.title);
      sel.setFeedbackMsg(t("designSystems.previewActive", "Đã thử trên Canvas"));
    }, "PREVIEW_FAILED"),
    [opts, runAction, sel, t],
  );

  const applyProject = useCallback(
    (confirmOverride: boolean) => runAction("apply", async (entry) => {
      const res = await executeApplyDesignSystem(opts.projectId, entry, confirmOverride);
      setAppliedSlug(entry.slug);
      opts.onPreviewTokens?.(res.cssVars, entry.title);
      sel.setFeedbackMsg(res.persisted ? t("designSystems.appliedSuccess", "Đã áp dụng cho dự án") : t("designSystems.previewActive", "Đã thử trên Canvas"));
    }, "APPLY_FAILED"),
    [opts, runAction, sel, t],
  );

  return { ...sel, appliedSlug, busyAction, tryCanvas, applyProject };
}
