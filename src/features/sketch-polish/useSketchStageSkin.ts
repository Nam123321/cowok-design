// @story 05.4
import { useCallback, useEffect, useRef } from "react";
import { evaluateClientContrast } from "./oklchGuardClient";
import type { StageSkinMode } from "./StageSkinToggleBar";

const VALID_CSS_COLOR_RE = /^(?:#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*[\d.]+)?\s*\))$/i;
const DEFAULT_SKIN_FG_HEX = "#2E2D2B";
const DEFAULT_SKIN_BG_HEX = "#FAF9F6";
const MIN_SWAP_LATENCY_MS = 0.1;

export type StageSkinSwapFn = (skin: StageSkinMode, cssVars?: Record<string, string>) => void;
export type StageApplyHtmlFn = (html: string) => void;

function readComputedBrandHexPair(): { fgHex: string; bgHex: string } {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") {
    return { fgHex: DEFAULT_SKIN_FG_HEX, bgHex: DEFAULT_SKIN_BG_HEX };
  }
  const cs = getComputedStyle(document.documentElement);
  const fg = cs.getPropertyValue("--text-primary").trim();
  const bg = cs.getPropertyValue("--bg-surface").trim();
  return {
    fgHex: VALID_CSS_COLOR_RE.test(fg) ? fg : DEFAULT_SKIN_FG_HEX,
    bgHex: VALID_CSS_COLOR_RE.test(bg) ? bg : DEFAULT_SKIN_BG_HEX,
  };
}

export function readActiveSketchThemeVars(): Record<string, string> {
  return {
    "--stage-sketch-bg": DEFAULT_SKIN_BG_HEX,
    "--stage-sketch-card": "#FFFDF8",
    "--stage-sketch-ink": DEFAULT_SKIN_FG_HEX,
    "--stage-sketch-muted": "#5C5850",
    "--stage-sketch-border": "#3E3B35",
    "--stage-sketch-grid": "rgba(44, 42, 38, 0.09)",
    "--stage-sketch-shadow": "rgba(44, 42, 38, 0.16)",
  };
}

export function useSketchThemeSync(
  stageSkin: StageSkinMode,
  stageSkinSwapRef: React.MutableRefObject<StageSkinSwapFn | null>
): void {
  useEffect(() => {
    if (stageSkin !== "sketch-paper") return;
    const sync = () => { stageSkinSwapRef.current?.("sketch-paper", readActiveSketchThemeVars()); };
    sync();
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
    const shell = document.querySelector(".workbench-shell");
    if (shell) observer.observe(shell, { attributes: true, attributeFilter: ["data-theme", "class"] });
    return () => observer.disconnect();
  }, [stageSkin, stageSkinSwapRef]);
}

export function useSkinSwapAction(
  stageSkinSwapRef: React.MutableRefObject<StageSkinSwapFn | null>,
  setStageSkin: (skin: StageSkinMode) => void,
  setOklchWarning: (w: string | null) => void,
  setLastSwapMs: (ms: number | null) => void
) {
  return useCallback((nextSkin: StageSkinMode, brandCssVars?: Record<string, string>) => {
    const start = typeof performance !== "undefined" ? performance.now() : Date.now();
    setStageSkin(nextSkin);
    const activeVars = nextSkin === "sketch-paper" ? readActiveSketchThemeVars() : (brandCssVars ?? {});
    const pair = nextSkin === "sketch-paper"
      ? { fgHex: activeVars["--stage-sketch-ink"] ?? DEFAULT_SKIN_FG_HEX, bgHex: activeVars["--stage-sketch-bg"] ?? DEFAULT_SKIN_BG_HEX }
      : (activeVars["--text-primary"] && activeVars["--bg-surface"]
          ? { fgHex: activeVars["--text-primary"], bgHex: activeVars["--bg-surface"] }
          : readComputedBrandHexPair());
    stageSkinSwapRef.current?.(nextSkin, activeVars);
    const check = evaluateClientContrast(pair.fgHex, pair.bgHex);
    setOklchWarning(check.passesAa ? null : `WCAG AA (${check.ratio}:1)`);
    const elapsed = (typeof performance !== "undefined" ? performance.now() : Date.now()) - start;
    setLastSwapMs(Math.max(MIN_SWAP_LATENCY_MS, elapsed));
  }, [setLastSwapMs, setOklchWarning, setStageSkin, stageSkinSwapRef]);
}

export function useStageBridgeRegistrations(stageSkin: StageSkinMode, projectId?: string, sessionId?: string) {
  const stageSkinRef = useRef<StageSkinMode>(stageSkin);
  stageSkinRef.current = stageSkin;
  const projectIdRef = useRef(projectId);
  projectIdRef.current = projectId;
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;
  const stageSkinSwapRef = useRef<StageSkinSwapFn | null>(null);
  const stageApplyHtmlRef = useRef<StageApplyHtmlFn | null>(null);
  const pendingHydratedHtmlRef = useRef<string | null>(null);
  const onRegisterStageSkinSwap = useCallback((fn: StageSkinSwapFn | null) => {
    stageSkinSwapRef.current = fn;
    if (fn && stageSkinRef.current === "sketch-paper") {
      fn("sketch-paper", readActiveSketchThemeVars());
    }
  }, []);
  const onRegisterStageApplyHtml = useCallback((fn: StageApplyHtmlFn | null) => {
    stageApplyHtmlRef.current = fn;
    if (fn && pendingHydratedHtmlRef.current) {
      const html = pendingHydratedHtmlRef.current;
      pendingHydratedHtmlRef.current = null;
      fn(html);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("cowok:chat-preview-html", { detail: { projectId: projectIdRef.current, sessionId: sessionIdRef.current, html } }));
      }
    }
  }, []);
  return { stageSkinSwapRef, stageApplyHtmlRef, pendingHydratedHtmlRef, onRegisterStageSkinSwap, onRegisterStageApplyHtml };
}
