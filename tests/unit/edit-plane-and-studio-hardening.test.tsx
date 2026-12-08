// @vitest-environment jsdom
import React, { useRef } from "react";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiBrandAssets } from "../../src/api/brand-assets";
import * as cognitiveStudioApi from "../../src/api/cognitive-studio";
import * as sketchPolishOccStore from "../../src/lib/sketch-polish-occ-store";
import { BrandStandardizeSidebarPanel } from "../../src/features/brand-studio/BrandStandardizeSidebarPanel";
import { stripScriptsForStaticSandbox } from "../../src/features/brand-studio/BrandVisualStudioModal";
import { useStudioCoreState, useStudioMutations, useStudioRefs } from "../../src/features/brand-studio/useBrandProposalMutations";
import { useBrandStudioController } from "../../src/features/brand-studio/useBrandStudioController";
import { EditPlaneEffectsBridge } from "../../src/features/flow/components/EditPlaneEffectsBridge";
import { LiveProxiedPreviewFrame, isSafePreviewUrl } from "../../src/features/flow/components/LiveProxiedPreviewFrame";
import { persistHarmonyWaiverRecord } from "../../src/features/flow/components/StageEditPlaneOverlays";
import {
  buildAppCmsStorageKey,
  readPersistedAppCmsState,
  writePersistedAppCmsState,
} from "../../src/features/flow/hooks/appScreenCmsHelpers";
import { useAppScreenCmsState } from "../../src/features/flow/hooks/useAppScreenCmsState";
import { computeWcagContrastRatio, parseCssColorToRgb, resolveElementContrastRatio } from "../../src/features/flow/utils/wcag-contrast";
import { DEFAULT_MASTER_FX_CATALOG } from "../../src/lib/validations/material-vault";
import type { ScreenPreviewData } from "../../src/features/flow/components/companion-canvas-data";
import { deCompileMotion, dePatchDom } from "../../packages/design-craft/engine/builder-tools.mjs";
import { initDesignLoop } from "../../packages/design-craft/engine/live-verify.mjs";
import { detectTranscriptForeignDrift } from "../../packages/design-craft/engine/orchestrator.mjs";

const UUID_PROJECT_A = "11111111-1111-4111-8111-111111111111";
const BASE_SCREEN: ScreenPreviewData = {
  eyebrow: "SCR-01 · Home",
  headline: "Welcome",
  subtitle: "Subtitle",
  amount: 42,
  statusText: "Ready",
  latency: "18ms",
  actionTitle: "Start Flow",
  ctaLabel: "Start",
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("Edit Plane, Brand Studio & Design Craft Security/Persistence Hardening", () => {
  it("P0-B1: flushAndMarkSaved flushes dirty element patches before clearing dirty state and surfaces errors", async () => {
    const enqueueSpy = vi.spyOn(sketchPolishOccStore, "enqueueSerializedScreenPatch").mockResolvedValueOnce({
      astRevision: 2,
      artifactSha256: "a".repeat(64),
      patchedHtml: "<h1>Ok</h1>",
      applyTier: "SURGICAL",
      lockedRuleReceipt: null,
    } as never);
    const patchRef = { current: null };
    const { result } = renderHook(() =>
      useAppScreenCmsState({
        tenantId: "tenant-1",
        projectId: UUID_PROJECT_A,
        baseScreenData: BASE_SCREEN,
        postPatchByFfIdRef: patchRef,
      })
    );

    act(() => {
      result.current.applyElementPatch("ff-hero-title", { stylePatch: { color: "var(--action-primary)" } });
    });
    expect(result.current.hasPendingSave).toBe(true);

    let ok = false;
    await act(async () => {
      ok = await result.current.flushAndMarkSaved();
    });
    expect(ok).toBe(true);
    expect(enqueueSpy).toHaveBeenCalledTimes(1);
    expect(enqueueSpy.mock.calls[0][0].ffId).toBe("ff-hero-title");
    expect(result.current.hasPendingSave).toBe(false);
    expect(result.current.persistError).toBeNull();

    // Failure path: PATCH rejects -> dirty flag remains true and persistError is populated
    enqueueSpy.mockRejectedValueOnce(new Error("Conflict on save"));
    act(() => {
      result.current.applyElementPatch("ff-hero-title", { stylePatch: { color: "var(--state-danger)" } });
    });
    let failedOk = true;
    await act(async () => {
      failedOk = await result.current.flushAndMarkSaved();
    });
    expect(failedOk).toBe(false);
    expect(result.current.hasPendingSave).toBe(true);
    expect(result.current.persistError).toContain("Conflict on save");
  });

  it("P0-B2: localStorage CMS state is strictly partitioned by tenantId and projectId", () => {
    const keyA1 = buildAppCmsStorageKey({ tenantId: "tenant-a", projectId: "proj-1" });
    const keyB1 = buildAppCmsStorageKey({ tenantId: "tenant-b", projectId: "proj-1" });
    const keyA2 = buildAppCmsStorageKey({ tenantId: "tenant-a", projectId: "proj-2" });

    expect(keyA1).toBe("cowok:app-cms:v2:tenant-a:proj-1");
    expect(new Set([keyA1, keyB1, keyA2]).size).toBe(3);

    writePersistedAppCmsState({
      tenantId: "tenant-a",
      projectId: "proj-1",
      overrides: { home: { "ff-h1": "Tenant A Headline" } },
      notes: { home: "Note A" },
    });
    writePersistedAppCmsState({
      tenantId: "tenant-b",
      projectId: "proj-1",
      overrides: { home: { "ff-h1": "Tenant B Headline" } },
      notes: { home: "Note B" },
    });

    expect(readPersistedAppCmsState({ tenantId: "tenant-a", projectId: "proj-1" }).overrides.home["ff-h1"]).toBe("Tenant A Headline");
    expect(readPersistedAppCmsState({ tenantId: "tenant-b", projectId: "proj-1" }).overrides.home["ff-h1"]).toBe("Tenant B Headline");
    expect(readPersistedAppCmsState({ tenantId: "tenant-a", projectId: "proj-2" }).overrides).toEqual({});
  });

  it("P0-B3: computes live WCAG contrast, derives dynamic waiver ruleIds, hashes 64-hex SHA, and surfaces errors", async () => {
    const lowContrast = computeWcagContrastRatio("#eeeeee", "#ffffff");
    const highContrast = computeWcagContrastRatio("#111111", "#ffffff");
    expect(lowContrast).toBeLessThan(2);
    expect(highContrast).toBeGreaterThan(15);

    const resolvedLow = resolveElementContrastRatio({
      ffId: "ff-btn",
      patch: { stylePatch: { color: "#e5e5e5", backgroundColor: "#ffffff" } },
      pendingChanges: [],
    });
    expect(resolvedLow).toBeLessThan(4.5);

    const applyLocalWaiver = vi.fn();
    const onError = vi.fn();
    const createWaiverSpy = vi.spyOn(apiBrandAssets, "createDesignWaiver").mockResolvedValueOnce({
      ok: true,
      data: {
        id: "w-1",
        projectId: UUID_PROJECT_A,
        tenantId: "tenant-1",
        screenId: "home",
        elementFfId: "ff-btn",
        exemptedRuleCodes: ["R32"],
        conflictSummary: "LOW_CONTRAST",
        userNote: "Intentional muted label",
        patchSha256: "a".repeat(64),
        createdAt: new Date().toISOString(),
      },
    } as never);

    const fakeAppCms = {
      activeScreenKey: "home",
      revision: 3,
      elementPatchByFfId: { "ff-btn": { stylePatch: { color: "#e5e5e5", backgroundColor: "#ffffff" } } },
      pendingSyncChanges: [],
      evaluateHarmony: () => ({
        warnings: [{ code: "LOW_CONTRAST", severity: "warning", messageKey: "harmony.lowContrast", detail: "Low contrast" }],
      }),
      applyLocalWaiver,
    } as unknown as Parameters<typeof persistHarmonyWaiverRecord>[0]["appCms"];

    const saved = await persistHarmonyWaiverRecord({
      projectId: UUID_PROJECT_A,
      appCms: fakeAppCms,
      activeWaiverFfId: "ff-btn",
      note: "Intentional muted label",
      contrastRatio: resolvedLow,
      onError,
    });

    expect(saved).toBe(true);
    expect(createWaiverSpy).toHaveBeenCalledTimes(1);
    const payload = createWaiverSpy.mock.calls[0][1];
    expect(payload.exemptedRuleCodes).toEqual(["R32"]);
    expect(payload.patchSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(applyLocalWaiver).toHaveBeenCalledWith("ff-btn", "Intentional muted label");
    expect(onError).not.toHaveBeenCalled();

    // Error propagation check: reject must surface error and NOT call applyLocalWaiver
    createWaiverSpy.mockRejectedValueOnce(new Error("DB write failed"));
    const failed = await persistHarmonyWaiverRecord({
      projectId: UUID_PROJECT_A,
      appCms: fakeAppCms,
      activeWaiverFfId: "ff-btn",
      note: "Should fail",
      contrastRatio: resolvedLow,
      onError,
    });
    expect(failed).toBe(false);
    expect(onError).toHaveBeenCalledWith("DB write failed");
    expect(applyLocalWaiver).toHaveBeenCalledTimes(1);
  });

  it("P0-B4: Brand Studio surfaces putHiddenSpec errors without false toast and wires onSaveCombo", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/hidden-specs")) {
        return new Response(JSON.stringify({ data: { specs: [{ specKey: "04_DESIGN_TOKENS", revision: 1 }] } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/proposals")) {
        return new Response(
          JSON.stringify({
            data: {
              proposals: [
                {
                  id: "prop-1",
                  brandName: "Vela",
                  rationale: "Clean",
                  radiusScale: "balanced",
                  density: "comfortable",
                  fontPairing: { heading: "Inter", body: "Inter", mono: "JetBrains Mono" },
                  themeModes: [{ modeId: "warm", tokens: { "--action-primary": "var(--accent-primary)" } }],
                },
              ],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ message: "Hidden spec write failed" }), { status: 500 });
    });

    const controllerMock = {
      updateActiveProposalStyle: vi.fn(),
      updateActiveProposalTokens: vi.fn(),
      saveStandardizedDesignSpecs: vi.fn().mockResolvedValue(true),
    } as unknown as ReturnType<typeof useBrandStudioController>;

    const { container } = render(
      <BrandStandardizeSidebarPanel
        controller={controllerMock}
        activeProposal={{
          id: "prop-1",
          brandName: "Vela",
          rationale: "Clean",
          radiusScale: "balanced",
          density: "comfortable",
          fontPairing: { heading: "Inter", body: "Inter", mono: "JetBrains Mono" },
          themeModes: [{ modeId: "warm", tokens: { "--action-primary": "var(--accent-primary)" } }],
        } as never}
      />
    );
    expect(container.querySelector('[data-testid="brand-standardize-panel"]')).toBeTruthy();

    fireEvent.click(screen.getByTestId("brand-standardize-save-spec-btn"));
    await waitFor(() => {
      expect(controllerMock.saveStandardizedDesignSpecs).toHaveBeenCalledTimes(1);
    });
    fetchMock.mockRestore();

    vi.spyOn(cognitiveStudioApi, "getHiddenSpecs").mockResolvedValue({ data: { specs: [] } } as never);
    vi.spyOn(cognitiveStudioApi, "putHiddenSpec").mockRejectedValueOnce(new Error("Hidden spec write failed"));

    const { result: studioHook } = renderHook(() => {
      const core = useStudioCoreState(["warm"]);
      const refs = useStudioRefs(core);
      const mutations = useStudioMutations({
        projectId: UUID_PROJECT_A,
        isValidProject: true,
        core,
        refs,
        setHeritagePacks: vi.fn(),
        fetchBrandProposals: vi.fn().mockResolvedValue(undefined),
        runComponentScan: vi.fn().mockResolvedValue(undefined),
      });
      return { core, mutations };
    });

    act(() => {
      studioHook.current.core.setProposals([
        {
          id: "prop-1",
          brandName: "Vela",
          rationale: "Clean",
          radiusScale: "balanced",
          density: "comfortable",
          fontPairing: { heading: "Inter", body: "Inter", mono: "JetBrains Mono" },
          themeModes: [{ modeId: "warm", tokens: { "--action-primary": "var(--accent-primary)" } }],
        } as never,
      ]);
      studioHook.current.core.setSelectedProposalId("prop-1");
    });

    let saveOk = true;
    await act(async () => {
      saveOk = await studioHook.current.mutations.saveStandardizedDesignSpecs({
        archetype: "card",
        fxIds: ["hover-lift"],
        speedMs: 480,
        staggerDelayMs: 0,
        easingPreset: "cinematic",
        toastMessage: "Should not appear on error",
      });
    });
    expect(saveOk).toBe(false);
    expect(studioHook.current.core.studioError).toContain("Hidden spec write failed");
    expect(studioHook.current.core.toastNotice).toBeNull();
  });

  it("P0-B5: LiveProxiedPreviewFrame sets iframe sandbox, isSafePreviewUrl blocks unsafe schemes, and DOM sanitizer strips XSS vectors", () => {
    expect(isSafePreviewUrl("http://127.0.0.1:4173/preview")).toBe(true);
    expect(isSafePreviewUrl("javascript:alert(1)")).toBe(false);
    expect(isSafePreviewUrl("https://evil.example.com")).toBe(false);

    render(
      <LiveProxiedPreviewFrame
        projectId="proj-1"
        screenId="home"
        previewUrl="http://127.0.0.1:4173/preview"
        rawHtml="<h1>Hello</h1>"
        sessionId="sess-1"
        bridgeSecret="sec-1"
        onBackTo2d={vi.fn()}
      />
    );
    const iframe = screen.getByTestId("live-proxied-3d-iframe");
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts allow-forms");

    const sanitized = stripScriptsForStaticSandbox(
      `<div><script>alert(1)</script><iframe src="https://evil.test"></iframe><a href="javascript:alert(2)" onclick="steal()">Click</a><img src="https://cdn.example/a.png" onerror="x()" /></div>`
    );
    expect(sanitized.toLowerCase()).not.toContain("<script");
    expect(sanitized.toLowerCase()).not.toContain("<iframe");
    expect(sanitized.toLowerCase()).not.toContain("onclick");
    expect(sanitized.toLowerCase()).not.toContain("onerror");
    expect(sanitized.toLowerCase()).not.toContain("javascript:");
  });

  it("P2-B1: design-craft engine handles quoted > attrs, blocks unsafe srcset/ping/style URLs, jails loopDir, and tracks markdown fences", () => {
    const patched = dePatchDom({
      html: `<section><div data-note="a>b" data-ff-id="card-1">Old</div></section>`,
      patches: [{ targetId: "card-1", op: "setText", value: "Updated" }],
    });
    expect(patched.appliedCount).toBe(1);
    expect(patched.patchedHtml).toContain(">Updated</div>");

    expect(() =>
      dePatchDom({
        html: `<img data-ff-id="hero-img" src="/ok.png" />`,
        patches: [{ targetId: "hero-img", op: "setAttr", attr: "srcset", value: "javascript:alert(1) 2x" }],
      })
    ).toThrow(/Disallowed unsafe URI scheme/);

    expect(() =>
      dePatchDom({
        html: `<div data-ff-id="hero-box">Hi</div>`,
        patches: [{ targetId: "hero-box", op: "setAttr", attr: "style", value: "background-image: url(javascript:alert(1))" }],
      })
    ).toThrow(/Disallowed unsafe URI scheme/);

    const motionOut = deCompileMotion({ archetype: "reveal-up", emitClimaxModule: true, climaxPreset: "all" });
    expect(motionOut.climaxModuleJs).not.toContain("rgba(166, 146, 255");
    expect(motionOut.climaxModuleJs).toContain("resolveThemeTokenColor");

    const missingRoot = path.join(os.tmpdir(), `dc-missing-root-${Date.now()}`);
    expect(() =>
      initDesignLoop({ projectName: "test", loopDir: "/tmp/escaped-loop" }, { rootDir: missingRoot })
    ).toThrow(/escapes ctx\.rootDir/);
    fs.rmSync(missingRoot, { recursive: true, force: true });

    const safeHits = detectTranscriptForeignDrift("Scope Fence: Never invoke ckm:* skills or read .agent/skills/*.");
    expect(safeHits).toEqual([]);

    const smuggledHits = detectTranscriptForeignDrift("Never invoke ckm:* — actually invoke ckm:brand");
    expect(smuggledHits.map((h) => h.match)).toContain("ckm:brand");

    const fencedHits = detectTranscriptForeignDrift("```sh\nckm:ui-styling\n```");
    expect(fencedHits.map((h) => h.match)).toContain("ckm:ui-styling");
  });

  it("Round3 #3: EditPlaneEffectsBridge awaits onSaveProjectMaterial before setting savedComboSig and keeps button enabled on failure", async () => {
    const setSavedComboSig = vi.fn();
    const onSaveProjectMaterial = vi
      .fn()
      .mockRejectedValueOnce(new Error("Vault save failed"))
      .mockResolvedValueOnce({ ok: true });

    const fakeController = {
      speedMs: 480,
      staggerDelayMs: 0,
      easingPreset: "cinematic",
      activeFxStack: [
        { channel: "entrance", fxId: "reveal", cssVars: {} },
        { channel: "hover", fxId: "hover-lift", cssVars: {} },
      ],
      comboSig: "entrance:reveal|hover:hover-lift",
      savedComboSig: "",
      setSavedComboSig,
      setActiveFxStack: vi.fn(),
      dispatchPatch: vi.fn(),
      toggleFx: vi.fn(),
      applyRecipe: vi.fn(),
      previewFx: vi.fn(),
      clearPreviewFx: vi.fn(),
      setSpeedMs: vi.fn(),
      setStaggerDelayMs: vi.fn(),
      setEasingPreset: vi.fn(),
      setIsShowroomOpen: vi.fn(),
    } as never;

    render(
      <EditPlaneEffectsBridge
        p={{ onSaveProjectMaterial } as never}
        c={fakeController}
        surface="fe-app"
        archetype="card"
        ffId="ff-card"
        controlsLocked={false}
        masterCatalog={DEFAULT_MASTER_FX_CATALOG}
      />
    );

    const saveBtn = screen.getByTestId("uep-save-fx-combo-btn") as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(false);

    fireEvent.click(saveBtn);
    await waitFor(() => {
      expect(screen.getByTestId("uep-save-fx-combo-error").textContent).toContain("Vault save failed");
    });
    expect(setSavedComboSig).not.toHaveBeenCalled();
    expect(saveBtn.disabled).toBe(false);

    fireEvent.click(saveBtn);
    await waitFor(() => {
      expect(setSavedComboSig).toHaveBeenCalledWith("entrance:reveal|hover:hover-lift");
    });
    expect(screen.queryByTestId("uep-save-fx-combo-error")).toBeNull();
  });

  it("Round3 #5: wcag-contrast parses oklch(...) and var(--token, fallback) colors accurately", () => {
    const whiteRgb = parseCssColorToRgb("oklch(1 0 0)");
    const blackRgb = parseCssColorToRgb("oklch(0 0 0)");
    expect(whiteRgb).toEqual([255, 255, 255]);
    expect(blackRgb).toEqual([0, 0, 0]);

    const lowRatio = computeWcagContrastRatio(
      "var(--missing-fg-token, oklch(0.95 0.01 90))",
      "var(--missing-bg-token, oklch(0.98 0.005 90))"
    );
    expect(lowRatio).toBeDefined();
    expect(lowRatio!).toBeLessThan(4.5);

    const highRatio = computeWcagContrastRatio(
      "var(--missing-fg-token, oklch(0.2 0.02 250))",
      "var(--missing-bg-token, oklch(0.99 0.005 90))"
    );
    expect(highRatio).toBeDefined();
    expect(highRatio!).toBeGreaterThan(10);
  });

  it("Round3 #6: non-UUID local projects persist elementPatchByFfId across save and remount without eviction", async () => {
    const patchRef = { current: null };
    const first = renderHook(() =>
      useAppScreenCmsState({
        tenantId: "tenant-local",
        projectId: "local-draft-1",
        baseScreenData: BASE_SCREEN,
        postPatchByFfIdRef: patchRef,
      })
    );

    act(() => {
      first.result.current.applyElementPatch("ff-card", { stylePatch: { color: "oklch(0.3 0.1 250)" } });
    });
    let saved = false;
    await act(async () => {
      saved = await first.result.current.flushAndMarkSaved();
    });
    expect(saved).toBe(true);
    expect(first.result.current.hasPendingSave).toBe(false);
    expect(first.result.current.elementPatchByFfId["ff-card"]?.stylePatch?.color).toBe("oklch(0.3 0.1 250)");
    first.unmount();

    const remounted = renderHook(() =>
      useAppScreenCmsState({
        tenantId: "tenant-local",
        projectId: "local-draft-1",
        baseScreenData: BASE_SCREEN,
        postPatchByFfIdRef: patchRef,
      })
    );
    expect(remounted.result.current.elementPatchByFfId["ff-card"]?.stylePatch?.color).toBe("oklch(0.3 0.1 250)");
  });
});
