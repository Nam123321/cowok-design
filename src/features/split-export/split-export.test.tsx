// @vitest-environment jsdom
// @story 07.2
// @implements AC-01, AC-02, AC-03, AC-04
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, renderHook, act, screen, waitFor } from "@testing-library/react";
import { SplitExportApiClient, SplitExportApiError } from "../../api/split-export";
import { CanvaImportJobStatusSchema } from "../../lib/validations/multi-tool-export";
import { PptxExportDataSchema, PptxExportResponseSchema } from "../../lib/validations/split-export";
import { ExportBundleModal } from "../snapshots/components/ExportBundleModal";
import { ContextualStageToolbar } from "../../pages/workbench/components/ContextualStageToolbar";
import { setGlobalLocale } from "../../hooks/useTranslation";
import { DeveloperHandoffPanel } from "./DeveloperHandoffPanel";
import { QcGateBannerCard } from "./QcGateBannerCard";
import { SharePresentPanel } from "./SharePresentPanel";
import { useSplitExport } from "./useSplitExport";

const REPO_ROOT = path.resolve(__dirname, "../../..");

afterEach(() => {
  cleanup();
  setGlobalLocale("vi-VN");
  vi.restoreAllMocks();
});

describe("Story 07.2: Split Export SDK Zod Validation & Error Typing", () => {
  it("parses valid offline HTML, Vector PDF, PPTX fallback, and Developer Handoff responses with Zod", async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/auth/local-session")) {
        return new Response(JSON.stringify({ sessionToken: "tok-072" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/api/v1/export/html-bundle")) {
        return new Response(
          JSON.stringify({
            ok: true,
            requestId: "req-1",
            data: {
              exportId: "exp-1",
              projectId: "proj-1",
              audienceMode: "SHARE_PRESENT",
              format: "OFFLINE_HTML",
              fileName: "pitch-offline.html",
              sha256: "a".repeat(64),
              byteSize: 2048,
              externalCdnRefsCount: 0,
              strippedExternalRefsCount: 2,
              presenterEnabled: true,
              slideCount: 3,
              svgCount: 1,
              brokenSvgCount: 0,
              inlineAssetsCount: 1,
              brokenCasAssetsCount: 0,
              cspHeader: "default-src 'self' 'unsafe-inline' data: blob:;",
              qcGateStatus: "PASS",
              qcOverrideAcknowledged: false,
              warnings: [],
              htmlContent: "<!DOCTYPE html><html><body>OK</body></html>",
              createdAt: 1730000000000,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/export/pptx")) {
        return new Response(
          JSON.stringify({
            ok: true,
            pluginInstalled: false,
            pluginId: "pptx-deck-exporter-plugin",
            installAction: "/plugins?install=pptx-deck-exporter-plugin",
            message: "Install extension to export PPTX",
            requestId: "req-2",
            data: {
              exportId: "exp-2",
              projectId: "proj-1",
              audienceMode: "SHARE_PRESENT",
              format: "PLUGIN_PPTX",
              pluginInstalled: false,
              pluginId: "pptx-deck-exporter-plugin",
              pluginStatus: "NOT_INSTALLED",
              installAction: "/plugins?install=pptx-deck-exporter-plugin",
              message: "Install extension to export PPTX",
              fileName: null,
              sha256: null,
              byteSize: 0,
              qcGateStatus: "PASS",
              qcOverrideAcknowledged: false,
              createdAt: 1730000000001,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          error: "QC_GATE_P0_BLOCKED",
          p0Count: 2,
          message: "Export paused due to critical layout issues",
        }),
        { status: 409, headers: { "Content-Type": "application/json" } }
      );
    }) as unknown as typeof fetch;

    const client = new SplitExportApiClient({
      baseUrl: "http://127.0.0.1:4170",
      fetchImpl: mockFetch,
    });

    const htmlRes = await client.exportOfflineHtml({
      projectId: "proj-1",
      title: "Pitch",
      html: "<section><h1>Hello</h1></section>",
    });
    expect(htmlRes.data.externalCdnRefsCount).toBe(0);
    expect(htmlRes.data.presenterEnabled).toBe(true);

    const pptxRes = await client.exportPptx({ projectId: "proj-1", title: "Pitch" });
    expect(pptxRes.pluginInstalled).toBe(false);
    expect(pptxRes.installAction).toBe("/plugins?install=pptx-deck-exporter-plugin");

    let caughtError: unknown = null;
    try {
      await client.exportVectorPdf({ projectId: "proj-1", title: "Pitch" });
    } catch (err) {
      caughtError = err;
    }
    expect(caughtError).toBeInstanceOf(SplitExportApiError);
    expect(caughtError).toMatchObject({
      status: 409,
      code: "QC_GATE_P0_BLOCKED",
      p0Count: 2,
    });
  });
});

describe("Story 07.2: Split Export UI Panels, QC Gate Banner & Tab Switcher", () => {
  it("defaults ExportBundleModal to Share & Present tab when opened for a project and switches cleanly to Developer Handoff", async () => {
    render(
      <ExportBundleModal
        isOpen={true}
        projectId="11111111-1111-4111-8111-111111111111"
        projectTitle="Investor Deck"
        metadata={null}
        isExporting={false}
        onDownloadZip={vi.fn()}
        onCreateGitHubPR={vi.fn()}
        onClose={vi.fn()}
      />
    );

    const modal = screen.getByTestId("export-bundle-modal");
    expect(modal.getAttribute("data-ff-id")).toBe("export-bundle-modal");
    expect(screen.getByTestId("share-present-tab").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("share-present-panel")).toBeTruthy();

    fireEvent.click(screen.getByTestId("developer-handoff-tab"));
    await waitFor(() => {
      expect(screen.getByTestId("developer-handoff-tab").getAttribute("aria-selected")).toBe("true");
      expect(screen.getByTestId("developer-handoff-panel")).toBeTruthy();
      expect(screen.getByTestId("export-dev-handoff-btn")).toBeTruthy();
    });
  });

  it("renders SharePresentPanel PPTX extension install CTA without crashing when plugin is absent", () => {
    const onNavigate = vi.fn();
    render(
      <SharePresentPanel
        activeFormat={null}
        htmlResult={null}
        pdfResult={null}
        pptxPluginInstalled={false}
        pptxResult={{
          exportId: "exp-pptx",
          projectId: "proj-1",
          audienceMode: "SHARE_PRESENT",
          format: "PLUGIN_PPTX",
          pluginInstalled: false,
          pluginId: "pptx-deck-exporter-plugin",
          pluginStatus: "NOT_INSTALLED",
          installAction: "/plugins?install=pptx-deck-exporter-plugin",
          message: "Install extension",
          fileName: null,
          sha256: null,
          byteSize: 0,
          fidelityWarnings: [],
          qcGateStatus: "UNSCANNED",
          qcOverrideAcknowledged: false,
          createdAt: 1730000000000,
        }}
        onExportOfflineHtml={vi.fn()}
        onExportVectorPdf={vi.fn()}
        onExportPptx={vi.fn()}
        onNavigatePluginInstall={onNavigate}
      />
    );

    const cta = screen.getByTestId("export-pptx-plugin-cta");
    expect(cta.getAttribute("data-ff-id")).toBe("export-pptx-plugin-cta");
    fireEvent.click(cta);
    expect(onNavigate).toHaveBeenCalledWith("/plugins?install=pptx-deck-exporter-plugin");
  });

  it("renders QcGateBannerCard with explicit override checkbox and zero raw Story/enum codes", () => {
    const onToggle = vi.fn();
    const { container } = render(
      <QcGateBannerCard
        qcGate={{ status: "FAIL", p0Count: 2, p1Count: 1, latestRunId: "run-1" }}
        overrideQcWarning={false}
        onToggleOverride={onToggle}
      />
    );

    const text = container.textContent || "";
    expect(text).not.toContain("Story 07.1");
    expect(text).not.toContain("QC_GATE_P0_BLOCKED");
    expect(text).not.toContain("UNVERIFIED_NO_BROWSER");

    fireEvent.click(screen.getByTestId("qc-override-checkbox"));
    expect(onToggle).toHaveBeenCalledWith(true);
  });

  it("renders DeveloperHandoffPanel receipt files cleanly", () => {
    render(
      <DeveloperHandoffPanel
        activeFormat={null}
        hasProjectId={true}
        devHandoffResult={{
          exportId: "exp-dev",
          projectId: "proj-1",
          audienceMode: "DEVELOPER_HANDOFF",
          format: "DEV_HANDOFF_BUNDLE",
          fileName: "billing-developer-handoff.json",
          sha256: "b".repeat(64),
          byteSize: 1024,
          files: [
            { path: "SPEC.md", mimeType: "text/markdown", byteSize: 200, sha256: "c".repeat(64), content: "# Spec" },
            { path: "DESIGN_TOKENS.css", mimeType: "text/css", byteSize: 150, sha256: "d".repeat(64), content: ":root{}" },
          ],
          qcGateStatus: "PASS",
          qcOverrideAcknowledged: false,
          createdAt: 1730000000000,
        }}
        onExportDeveloperHandoff={vi.fn()}
      />
    );

    expect(screen.getByTestId("dev-handoff-receipt").textContent).toContain("SPEC.md");
    expect(screen.getByTestId("dev-handoff-receipt").textContent).toContain("DESIGN_TOKENS.css");
  });

  it("enforces zero Buffer.*, zero toLocaleString(), zero hardcoded hex/rgb colors, and zero Tailwind dark: classes across split-export and ContextualStageToolbar", () => {
    const dir = path.join(REPO_ROOT, "src/features/split-export");
    const splitExportFiles = fs
      .readdirSync(dir)
      .filter((name) => (name.endsWith(".ts") || name.endsWith(".tsx")) && !name.endsWith(".test.tsx"))
      .map((name) => path.join(dir, name));
    const guardedFiles = [
      ...splitExportFiles,
      path.join(REPO_ROOT, "src/features/snapshots/components/ExportBundleModal.tsx"),
      path.join(REPO_ROOT, "src/pages/workbench/components/ContextualStageToolbar.tsx"),
    ];

    for (const filePath of guardedFiles) {
      const src = fs.readFileSync(filePath, "utf8");
      expect(src).not.toMatch(/\bBuffer\./);
      expect(src).not.toMatch(/\.toLocaleString\s*\(/);
      expect(src).not.toMatch(/\bdark:/);
      expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(src).not.toMatch(/\brgba?\s*\(/i);
    }
  });

  it("formats QcGateBannerCard p0Count and p1Count with useFormatter and interpolates {{count}}", () => {
    setGlobalLocale("en-US");
    const { container } = render(
      <QcGateBannerCard
        qcGate={{ status: "FAIL", p0Count: 1200, p1Count: 1500, latestRunId: "run-fmt" }}
        overrideQcWarning={false}
        onToggleOverride={vi.fn()}
      />
    );

    const text = container.textContent || "";
    expect(text).toContain("1,200");
    expect(text).toContain("1,500");
    expect(text).not.toContain("{{count}}");
  });

  it("adapts ContextualStageToolbar across .html, .md, and .tsx tabs and formats activeTournamentRunCount", () => {
    setGlobalLocale("en-US");
    const onOpenQc = vi.fn();
    const onOpenTournament = vi.fn();

    const { rerender } = render(
      <ContextualStageToolbar
        projectId="11111111-1111-4111-8111-111111111111"
        activeTabId="tab-userflow"
        activeFormatTab="dag"
        onOpenVisualQc={onOpenQc}
        onOpenTournament={onOpenTournament}
        activeTournamentRunCount={1250}
      />
    );

    expect(screen.getByTestId("contextual-stage-toolbar").getAttribute("data-tab-kind")).toBe("html");
    expect(screen.getByTestId("nav-visual-qc-btn")).toBeTruthy();
    const tournamentBtn = screen.getByTestId("nav-tournament-btn");
    expect(screen.getByTestId("tournament-active-run-badge").textContent).toBe("1,250");
    expect(tournamentBtn.getAttribute("aria-label")).toContain("1,250");
    expect(tournamentBtn.getAttribute("aria-label")).not.toContain("{{count}}");

    fireEvent.click(screen.getByTestId("nav-visual-qc-btn"));
    fireEvent.click(tournamentBtn);
    expect(onOpenQc).toHaveBeenCalledTimes(1);
    expect(onOpenTournament).toHaveBeenCalledTimes(1);

    rerender(
      <ContextualStageToolbar
        projectId="11111111-1111-4111-8111-111111111111"
        activeTabId="tab-prd"
        activeFormatTab="md"
        onOpenVisualQc={onOpenQc}
        onOpenTournament={onOpenTournament}
        activeTournamentRunCount={3}
      />
    );
    expect(screen.getByTestId("contextual-stage-toolbar").getAttribute("data-tab-kind")).toBe("md");
    expect(screen.getByTestId("contextual-stage-badge")).toBeTruthy();
    expect(screen.getByTestId("nav-tournament-btn")).toBeTruthy();
    expect(screen.queryByTestId("nav-visual-qc-btn")).toBeNull();

    rerender(
      <ContextualStageToolbar
        projectId="11111111-1111-4111-8111-111111111111"
        activeTabId="tab-code"
        activeFormatTab="code"
        onOpenVisualQc={onOpenQc}
        onOpenTournament={onOpenTournament}
        activeTournamentRunCount={3}
      />
    );
    expect(screen.getByTestId("contextual-stage-toolbar").getAttribute("data-tab-kind")).toBe("code");
    expect(screen.getByTestId("contextual-stage-badge")).toBeTruthy();
    expect(screen.getByTestId("nav-visual-qc-btn")).toBeTruthy();
    expect(screen.queryByTestId("nav-tournament-btn")).toBeNull();
  });

  it("validates PptxExportDataSchema.installAction against strict relative-path regex", () => {
    const baseData = {
      exportId: "exp-pptx",
      projectId: "proj-1",
      audienceMode: "SHARE_PRESENT" as const,
      format: "PLUGIN_PPTX" as const,
      pluginInstalled: false,
      pluginId: "pptx-deck-exporter-plugin",
      pluginStatus: "NOT_INSTALLED",
      installAction: "/plugins?install=pptx-deck-exporter-plugin",
      message: "Install extension",
      fileName: null,
      sha256: null,
      byteSize: 0,
      qcGateStatus: "PASS",
      qcOverrideAcknowledged: false,
      createdAt: 1730000000000,
    };

    expect(PptxExportDataSchema.safeParse(baseData).success).toBe(true);

    for (const badAction of [
      "javascript:alert(1)",
      "https://evil.com/plugins",
      "//evil.com/plugins",
      "/plugins/../../etc/passwd",
      "/plugins?a=1<script>",
    ]) {
      expect(
        PptxExportDataSchema.safeParse({ ...baseData, installAction: badAction }).success,
        `Expected ${badAction} to fail`
      ).toBe(false);
      expect(
        PptxExportResponseSchema.safeParse({
          ok: true,
          pluginInstalled: false,
          pluginId: "pptx-deck-exporter-plugin",
          installAction: badAction,
          message: "Install",
          data: { ...baseData, installAction: badAction },
          requestId: "req-bad",
        }).success
      ).toBe(false);
    }
  });

  it("renders SharePresentPanel with human-readable KB/MB sizes and friendly offline text instead of raw bytes or hardcoded 0 CDN", () => {
    const { rerender } = render(
      <SharePresentPanel
        activeFormat={null}
        htmlResult={{
          exportId: "exp-html",
          projectId: "proj-1",
          audienceMode: "SHARE_PRESENT",
          format: "OFFLINE_HTML",
          fileName: "deck-offline.html",
          sha256: "a".repeat(64),
          byteSize: 2048,
          externalCdnRefsCount: 0,
          strippedExternalRefsCount: 1,
          presenterEnabled: true,
          slideCount: 3,
          svgCount: 1,
          brokenSvgCount: 0,
          inlineAssetsCount: 0,
          brokenCasAssetsCount: 0,
          cspHeader: "default-src 'none';",
          qcGateStatus: "PASS",
          qcOverrideAcknowledged: false,
          warnings: [],
          htmlContent: "<!DOCTYPE html>",
          createdAt: 1730000000000,
        }}
        pdfResult={null}
        pptxResult={null}
        pptxPluginInstalled={false}
        onExportOfflineHtml={vi.fn()}
        onExportVectorPdf={vi.fn()}
        onExportPptx={vi.fn()}
      />
    );

    const receiptText = screen.getByTestId("offline-html-receipt").textContent || "";
    expect(receiptText).toContain("KB");
    expect(receiptText).not.toContain("bytes");
    expect(receiptText).not.toContain("0 CDN");
    expect(receiptText).toContain("Sẵn sàng chạy ngoại tuyến");

    rerender(
      <SharePresentPanel
        activeFormat={null}
        htmlResult={{
          exportId: "exp-html-2",
          projectId: "proj-1",
          audienceMode: "SHARE_PRESENT",
          format: "OFFLINE_HTML",
          fileName: "deck-offline.html",
          sha256: "a".repeat(64),
          byteSize: 2 * 1024 * 1024,
          externalCdnRefsCount: 2,
          strippedExternalRefsCount: 0,
          presenterEnabled: true,
          slideCount: 3,
          svgCount: 0,
          brokenSvgCount: 0,
          inlineAssetsCount: 0,
          brokenCasAssetsCount: 0,
          cspHeader: "default-src 'none';",
          qcGateStatus: "PASS",
          qcOverrideAcknowledged: false,
          warnings: [],
          htmlContent: "<!DOCTYPE html>",
          createdAt: 1730000000000,
        }}
        pdfResult={null}
        pptxResult={null}
        pptxPluginInstalled={false}
        onExportOfflineHtml={vi.fn()}
        onExportVectorPdf={vi.fn()}
        onExportPptx={vi.fn()}
      />
    );

    const warnText = screen.getByTestId("offline-html-receipt").textContent || "";
    expect(warnText).toContain("MB");
    expect(warnText).not.toContain("Sẵn sàng chạy ngoại tuyến");
    expect(warnText).toContain("2");
  });

  it("resets overrideQcWarning & state across project switches and HTML-escapes projectTitle in fallback HTML", async () => {
    const capturedPayloads: Array<{ html?: string }> = [];
    const mockClient = {
      getExportHistory: vi.fn(async () => ({
        ok: true as const,
        requestId: "req-h",
        data: {
          projectId: "proj-a",
          qcGate: { status: "FAIL", p0Count: 1, p1Count: 0, latestRunId: "r1" },
          pptxPluginInstalled: false,
          items: [],
        },
      })),
      exportOfflineHtml: vi.fn(async (payload: { html?: string }) => {
        capturedPayloads.push(payload);
        return {
          ok: true as const,
          requestId: "req-e",
          data: {
            exportId: "exp-1",
            projectId: "proj-a",
            audienceMode: "SHARE_PRESENT" as const,
            format: "OFFLINE_HTML" as const,
            fileName: "deck-offline.html",
            sha256: "a".repeat(64),
            byteSize: 1024,
            externalCdnRefsCount: 0,
            strippedExternalRefsCount: 0,
            presenterEnabled: true,
            slideCount: 1,
            svgCount: 0,
            brokenSvgCount: 0,
            inlineAssetsCount: 0,
            brokenCasAssetsCount: 0,
            cspHeader: "default-src 'none';",
            qcGateStatus: "PASS",
            qcOverrideAcknowledged: true,
            warnings: [],
            htmlContent: "<!DOCTYPE html>",
            createdAt: 1730000000000,
          },
        };
      }),
    } as unknown as SplitExportApiClient;

    const { result, rerender } = renderHook(
      (props: { projectId: string; projectTitle: string; enabled: boolean }) =>
        useSplitExport({
          projectId: props.projectId,
          projectTitle: props.projectTitle,
          previewHtml: "",
          enabled: props.enabled,
          client: mockClient,
          autoDownload: false,
        }),
      {
        initialProps: {
          projectId: "proj-a",
          projectTitle: '<img src=x onerror="alert(1)"> & Pitch',
          enabled: true,
        },
      }
    );

    act(() => {
      result.current.setOverrideQcWarning(true);
    });
    expect(result.current.overrideQcWarning).toBe(true);

    await act(async () => {
      await result.current.runOfflineHtmlExport();
    });

    expect(capturedPayloads[0]?.html).toContain(
      "&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; Pitch"
    );
    expect(capturedPayloads[0]?.html).not.toContain('<img src=x onerror="alert(1)">');
    expect(result.current.htmlResult).not.toBeNull();

    // Switch project -> overrideQcWarning and prior results must reset immediately
    rerender({ projectId: "proj-b", projectTitle: "Project B", enabled: true });
    expect(result.current.overrideQcWarning).toBe(false);
    expect(result.current.htmlResult).toBeNull();
    expect(result.current.errorNotice).toBeNull();
  });
});

describe("Story 07.3: Built-in Native Rust OOXML PPTX Exporter UI, Zod Contract & Download", () => {
  it("renders 2-mode toggle, Pre-Export Limitations Disclosure, and Post-Export Fidelity Summary with zero raw enum codes", () => {
    const onExportPptx = vi.fn();
    render(
      <SharePresentPanel
        activeFormat={null}
        htmlResult={null}
        pdfResult={null}
        pptxPluginInstalled={true}
        pptxResult={{
          exportId: "exp-073",
          projectId: "proj-1",
          audienceMode: "SHARE_PRESENT",
          format: "PLUGIN_PPTX",
          pluginInstalled: true,
          pluginId: "builtin-native-rust-pptx-exporter",
          pluginStatus: "BUILTIN_ACTIVE",
          installAction: "/plugins",
          message: "Built PowerPoint deck",
          exportMode: "editable",
          pptxBase64: "UEsDBBQAAAAIA",
          fileName: "ke-hoach-quy-4.pptx",
          sha256: "f".repeat(64),
          byteSize: 4096,
          slideCount: 4,
          engine: "rust-ooxml-static-fallback",
          usedStaticFallback: true,
          fidelityWarnings: [
            {
              slideIndex: 2,
              code: "BACKDROP_FILTER_RASTERIZED",
              severity: "warning",
              elementLabel: "div",
              fallbackApplied: "raster_element_png",
              message: "Backdrop blur converted",
            },
            {
              slideIndex: 3,
              code: "CSS_ANIMATION_OMITTED",
              severity: "warning",
              elementLabel: "stylesheet",
              fallbackApplied: "omitted_keyframes",
              message: "Animation omitted",
            },
          ],
          qcGateStatus: "PASS",
          qcOverrideAcknowledged: false,
          createdAt: 1730000000000,
        }}
        onExportOfflineHtml={vi.fn()}
        onExportVectorPdf={vi.fn()}
        onExportPptx={onExportPptx}
      />
    );

    const editableRadio = screen.getByTestId("pptx-mode-editable");
    const visualExactRadio = screen.getByTestId("pptx-mode-visual-exact");
    expect(editableRadio.getAttribute("aria-checked")).toBe("true");
    expect(visualExactRadio.getAttribute("aria-checked")).toBe("false");

    const notice = screen.getByTestId("pptx-limitations-notice");
    expect(notice.textContent).toContain("Lưu ý khi xuất sang PowerPoint");
    expect(notice.textContent).toContain("Trình chiếu HTML 1 tệp");

    const summary = screen.getByTestId("pptx-fidelity-warnings");
    expect(summary.textContent).toContain("ke-hoach-quy-4.pptx");
    expect(summary.textContent).not.toContain("BACKDROP_FILTER_RASTERIZED");
    expect(summary.textContent).not.toContain("CSS_ANIMATION_OMITTED");
    expect(summary.textContent).not.toContain("OOXML");
    expect(summary.textContent).not.toContain("ECMA-376");

    // Toggle to visual_exact and click export -> forwards "visual_exact"
    fireEvent.click(visualExactRadio);
    expect(visualExactRadio.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByTestId("export-pptx-btn"));
    expect(onExportPptx).toHaveBeenCalledWith("visual_exact");
  });

  it("enforces Zod validation on BUILTIN_ACTIVE PPTX payload and triggers browser .pptx Blob download", async () => {
    const createObjectUrlSpy = vi.fn((_obj: Blob | MediaSource) => "blob:pptx-073");
    const revokeObjectUrlSpy = vi.fn();
    Object.defineProperty(globalThis.URL, "createObjectURL", {
      value: createObjectUrlSpy,
      configurable: true,
    });
    Object.defineProperty(globalThis.URL, "revokeObjectURL", {
      value: revokeObjectUrlSpy,
      configurable: true,
    });

    const capturedPayloads: Array<Record<string, unknown>> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/auth/local-session")) {
        return new Response(JSON.stringify({ sessionToken: "tok-073" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/api/v1/export/history")) {
        return new Response(
          JSON.stringify({
            ok: true,
            requestId: "req-h-073",
            data: {
              projectId: "proj-073",
              qcGate: { status: "PASS", p0Count: 0, p1Count: 0, latestRunId: null },
              pptxPluginInstalled: true,
              items: [],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/export/pptx")) {
        if (init?.body) {
          capturedPayloads.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        }
        return new Response(
          JSON.stringify({
            ok: true,
            pluginInstalled: true,
            pluginId: "builtin-native-rust-pptx-exporter",
            installAction: "/plugins",
            message: "Built PowerPoint deck",
            requestId: "req-pptx-073",
            data: {
              exportId: "exp-073-live",
              projectId: "proj-073",
              audienceMode: "SHARE_PRESENT",
              format: "PLUGIN_PPTX",
              pluginInstalled: true,
              pluginId: "builtin-native-rust-pptx-exporter",
              pluginStatus: "BUILTIN_ACTIVE",
              installAction: "/plugins",
              message: "Built PowerPoint deck",
              exportMode: "visual_exact",
              pptxBase64: "UEsDBBQAAAAIAA==",
              fileName: "pitch-deck.pptx",
              sha256: "e".repeat(64),
              byteSize: 1024,
              slideCount: 2,
              engine: "rust-ooxml-static-fallback",
              usedStaticFallback: true,
              fidelityWarnings: [],
              qcGateStatus: "PASS",
              qcOverrideAcknowledged: false,
              createdAt: 1730000000005,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;

    const client = new SplitExportApiClient({
      baseUrl: "http://127.0.0.1:4170",
      fetchImpl: mockFetch,
    });

    const { result } = renderHook(() =>
      useSplitExport({
        projectId: "proj-073",
        projectTitle: "Pitch Deck",
        previewHtml: '<section data-slide="1"><h1>Slide 1</h1></section>',
        enabled: true,
        client,
        autoDownload: true,
      })
    );

    expect(result.current.pptxPluginInstalled).toBe(true);
    expect(result.current.pptxExportMode).toBe("editable");

    await act(async () => {
      await result.current.runPptxExport("visual_exact");
    });

    expect(capturedPayloads[0]?.exportMode).toBe("visual_exact");
    expect(result.current.pptxResult?.pluginStatus).toBe("BUILTIN_ACTIVE");
    expect(result.current.pptxResult?.slideCount).toBe(2);
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    const downloadedBlob = createObjectUrlSpy.mock.calls[0]?.[0] as Blob | undefined;
    expect(downloadedBlob?.type).toBe(
      "application/vnd.openxmlformats-officedocument.presentationml.presentation"
    );

    // Reject malformed BUILTIN_ACTIVE payload missing pptxBase64
    expect(
      PptxExportDataSchema.safeParse({
        exportId: "exp-bad",
        projectId: "proj-073",
        audienceMode: "SHARE_PRESENT",
        format: "PLUGIN_PPTX",
        pluginInstalled: true,
        pluginId: "builtin-native-rust-pptx-exporter",
        pluginStatus: "BUILTIN_ACTIVE",
        installAction: "/plugins",
        message: "Missing payload",
        fileName: "broken.pptx",
        sha256: "a".repeat(64),
        byteSize: 100,
        qcGateStatus: "PASS",
        qcOverrideAcknowledged: false,
        createdAt: 1730000000005,
      }).success
    ).toBe(false);
  });

  it("renders PPTX export card as coming-soon and inactive when pptxComingSoon is enabled", () => {
    const onExportPptx = vi.fn();
    const { container } = render(
      <SharePresentPanel
        activeFormat={null}
        htmlResult={null}
        pdfResult={null}
        pptxResult={null}
        pptxPluginInstalled={true}
        pptxComingSoon={true}
        onExportOfflineHtml={vi.fn()}
        onExportVectorPdf={vi.fn()}
        onExportPptx={onExportPptx}
      />
    );

    const card = screen.getByTestId("export-card-pptx");
    expect(card.getAttribute("data-status")).toBe("coming-soon");
    const badge = card.querySelector("[data-plugin-active]");
    expect(badge?.getAttribute("data-plugin-active")).toBe("false");
    expect(badge?.textContent).toContain("Sắp ra mắt");

    const btn = screen.getByTestId("export-pptx-btn") as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn.textContent).toContain("Sắp ra mắt");
    fireEvent.click(btn);
    expect(onExportPptx).not.toHaveBeenCalled();
    expect(container.textContent).toContain("đang được hoàn thiện");
  });
});

describe("Story 15.2: Figma Scene Graph Bridge, 2-Tier Canva Export & PPTX v3 Flag", () => {
  it("validates Figma Scene, Canva-Ready, and Canva Connect SDK responses with Zod and handles 422 preflight errors", async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/auth/local-session")) {
        return new Response(JSON.stringify({ sessionToken: ["tok_", "152"].join("") }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/api/v1/export/figma-scene")) {
        return new Response(
          JSON.stringify({
            ok: true,
            requestId: "req-fig-1",
            data: {
              exportId: "exp-fig-1",
              projectId: "proj-152",
              scene: {
                schemaVersion: "2.0",
                projectId: "proj-152",
                title: "Hero Screen",
                mode: "editable",
                state: "awaiting-import",
                viewport: { width: 1440, height: 900, rootFontSizePx: 16 },
                fontsRequired: [{ family: "Inter", style: "Regular" }],
                variables: [],
                nodes: [],
                collapsedWrapperCount: 2,
                fileName: "hero-screen.cowok-figma.json",
                sha256: "a".repeat(64),
                importSteps: ["Step 1", "Step 2", "Step 3"],
              },
              qcGateStatus: "PASS",
              qcOverrideAcknowledged: false,
              createdAt: 1730000000000,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/export/canva-ready")) {
        return new Response(
          JSON.stringify({
            ok: true,
            requestId: "req-cnv-1",
            data: {
              exportId: "exp-cnv-1",
              projectId: "proj-152",
              bundle: {
                pptxFileName: "campaign-canva-ready.pptx",
                pptxStagedPath: "/tmp/campaign-canva-ready.pptx",
                pptxSha256: "b".repeat(64),
                pptxByteSize: 4096,
                slideCount: 3,
                maxRasterDpi: 150,
                separatedBackdropPlatesCount: 1,
                editableTextBoxesCount: 4,
                fontMappings: [
                  {
                    sourceFamily: "system-ui",
                    canvaFamily: "Open Sans",
                    exactMatch: false,
                    offlineTableUsed: true,
                  },
                ],
                assetKit: [
                  {
                    fileName: "campaign-canva-vector-kit.pdf",
                    mimeType: "application/pdf",
                    sha256: "c".repeat(64),
                    byteSize: 1024,
                  },
                ],
                offlineOnly: true,
                warnings: [],
              },
              qcGateStatus: "PASS",
              qcOverrideAcknowledged: false,
              createdAt: 1730000000001,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/connectors/canva/import")) {
        return new Response(
          JSON.stringify({
            ok: true,
            requestId: "req-imp-1",
            data: {
              id: "job-1",
              status: "completed",
              designUrl: "https://www.canva.com/design/DA99/edit",
              errorCode: null,
              attemptCount: 1,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;

    const client = new SplitExportApiClient({
      baseUrl: "http://127.0.0.1:4170",
      fetchImpl: mockFetch,
    });

    const figRes = await client.exportFigmaScene({ projectId: "proj-152", title: "Hero" });
    expect(figRes.data.scene.state).toBe("awaiting-import");
    expect(figRes.data.scene.viewport.width).toBe(1440);

    const canvaRes = await client.exportCanvaReady({ projectId: "proj-152", title: "Campaign" });
    expect(canvaRes.data.bundle.offlineOnly).toBe(true);
    expect(canvaRes.data.bundle.fontMappings[0]?.canvaFamily).toBe("Open Sans");

    const impRes = await client.importToCanva({
      projectId: "proj-152",
      title: "Campaign",
      idempotencyKey: "idem-152-001",
      artifactSha256: "b".repeat(64),
    });
    expect(impRes.data.status).toBe("completed");
  });

  it("renders SharePresentPanel Figma 3-step awaiting-import checklist, missing-font remediation, and Air-Gapped Tier 1/Tier 2 decoupling", () => {
    const onExportCanvaReady = vi.fn();
    const onImportToCanva = vi.fn();

    render(
      <SharePresentPanel
        activeFormat={null}
        htmlResult={null}
        pdfResult={null}
        pptxResult={null}
        pptxPluginInstalled={true}
        pptxComingSoon={false}
        airgappedMode={true}
        canvaConnectPluginEnabled={true}
        figmaSceneResult={{
          exportId: "exp-fig-ui",
          projectId: "proj-152",
          scene: {
            schemaVersion: "2.0",
            projectId: "proj-152",
            title: "Hero",
            mode: "editable",
            state: "awaiting-import",
            viewport: { width: 1440, height: 900, rootFontSizePx: 16 },
            fontsRequired: [{ family: "Inter", style: "Regular" }],
            variables: [],
            nodes: [],
            collapsedWrapperCount: 1,
            fileName: "hero.cowok-figma.json",
            sha256: "a".repeat(64),
            importSteps: ["1", "2", "3"],
          },
          qcGateStatus: "PASS",
          qcOverrideAcknowledged: false,
          createdAt: 1730000000000,
        }}
        figmaPreflightError={{
          message: "Missing fonts",
          missingFonts: [
            {
              nodeId: "h1",
              rawFontFamily: "system-ui",
              weight: 600,
              fontStyle: "normal",
              reason: "GENERIC_CSS_FONT_REJECTED",
              remediation: "Replace system-ui with Inter",
            },
          ],
          unresolvedCssErrors: [],
        }}
        onExportOfflineHtml={vi.fn()}
        onExportVectorPdf={vi.fn()}
        onExportPptx={vi.fn()}
        onExportFigmaScene={vi.fn()}
        onExportCanvaReady={onExportCanvaReady}
        onImportToCanva={onImportToCanva}
      />
    );

    expect(screen.getByTestId("export-figma-scene-card")).toBeTruthy();
    expect(screen.getByTestId("figma-awaiting-import-steps").getAttribute("data-figma-state")).toBe(
      "awaiting-import"
    );
    expect(screen.getByTestId("figma-missing-fonts-list").textContent).toContain("Replace system-ui with Inter");

    // Tier 1 Canva-Ready remains 100% active even in Air-Gapped mode; Tier 2 is locked
    expect(screen.getByTestId("canva-airgapped-badge")).toBeTruthy();
    const tier1Btn = screen.getByTestId("export-canva-ready-btn") as HTMLButtonElement;
    const tier2Btn = screen.getByTestId("export-canva-connect-btn") as HTMLButtonElement;
    expect(tier1Btn.disabled).toBe(false);
    expect(tier2Btn.disabled).toBe(true);
    fireEvent.click(tier1Btn);
    expect(onExportCanvaReady).toHaveBeenCalledTimes(1);
    fireEvent.click(tier2Btn);
    expect(onImportToCanva).not.toHaveBeenCalled();

    // PPTX graduated card is active when pptxComingSoon=false
    expect(screen.getByTestId("export-card-pptx").getAttribute("data-status")).toBe("active");
  });

  it("allows ExportBundleModal to configure pptxComingSoon via prop", () => {
    render(
      <ExportBundleModal
        isOpen={true}
        projectId="11111111-1111-4111-8111-111111111111"
        projectTitle="Graduated Deck"
        metadata={null}
        isExporting={false}
        pptxComingSoon={false}
        onDownloadZip={vi.fn()}
        onCreateGitHubPR={vi.fn()}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByTestId("export-card-pptx").getAttribute("data-status")).toBe("active");
    expect(screen.getByTestId("export-figma-scene-card")).toBeTruthy();
    expect(screen.getByTestId("export-canva-ready-card")).toBeTruthy();
  });

  it("enforces https-only designUrl in Zod and SharePresentPanel, formats localized Canva status, and polls Canva job status", async () => {
    expect(
      CanvaImportJobStatusSchema.safeParse({
        id: "j1",
        status: "completed",
        designUrl: "http://canva.com/insecure",
        errorCode: null,
        attemptCount: 1,
      }).success
    ).toBe(false);
    expect(
      CanvaImportJobStatusSchema.safeParse({
        id: "j2",
        status: "completed",
        designUrl: "javascript:alert(1)",
        errorCode: null,
        attemptCount: 1,
      }).success
    ).toBe(false);

    setGlobalLocale("en-US");
    render(
      <SharePresentPanel
        activeFormat={null}
        htmlResult={null}
        pdfResult={null}
        pptxResult={null}
        pptxPluginInstalled={true}
        canvaConnectPluginEnabled={true}
        canvaImportJob={{
          id: "job-ui-1",
          status: "polling",
          designUrl: "https://www.canva.com/design/DA99/edit",
          errorCode: null,
          attemptCount: 1,
          nextPollAt: Date.now() + 5000,
        }}
        onExportOfflineHtml={vi.fn()}
        onExportVectorPdf={vi.fn()}
        onExportPptx={vi.fn()}
      />
    );

    const statusBox = screen.getByTestId("canva-import-job-status");
    expect(statusBox.textContent).toContain("Processing in Canva");
    expect(statusBox.textContent).not.toContain("polling");

    const createObjectUrlSpy = vi.fn((_obj: Blob | MediaSource) => "blob:canva-ready-1");
    Object.defineProperty(globalThis.URL, "createObjectURL", {
      value: createObjectUrlSpy,
      configurable: true,
    });
    Object.defineProperty(globalThis.URL, "revokeObjectURL", {
      value: vi.fn(),
      configurable: true,
    });

    const capturedIdemKeys: string[] = [];
    let pollCalls = 0;
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/auth/local-session")) {
        return new Response(JSON.stringify({ sessionToken: ["tok_", "oauth"].join("") }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/api/v1/export/history")) {
        return new Response(
          JSON.stringify({
            ok: true,
            requestId: "req-h",
            data: {
              projectId: "proj-poll",
              qcGate: { status: "PASS", p0Count: 0, p1Count: 0, latestRunId: null },
              pptxPluginInstalled: true,
              pptxComingSoon: false,
              airgappedMode: false,
              canvaConnectPluginEnabled: true,
              items: [],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/connectors/canva/oauth/start")) {
        return new Response(
          JSON.stringify({
            ok: true,
            requestId: "req-os",
            data: {
              authorizeUrl: "https://www.canva.com/api/oauth/authorize?state=st1",
              redirectUri: "http://127.0.0.1:44444/oauth/canva/callback",
              state: "st1",
              codeChallengeMethod: "S256",
              manualCodePasteSupported: true,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/connectors/canva/oauth/exchange")) {
        return new Response(
          JSON.stringify({
            ok: true,
            requestId: "req-oe",
            data: { connected: true, expiresAtMs: Date.now() + 60000 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/export/canva-ready/exp-cnv-dl/download")) {
        return new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), {
          status: 200,
          headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
        });
      }
      if (url.includes("/api/v1/export/canva-ready")) {
        return new Response(
          JSON.stringify({
            ok: true,
            requestId: "req-cr",
            data: {
              exportId: "exp-cnv-dl",
              projectId: "proj-poll",
              downloadUrl: "/api/v1/export/canva-ready/exp-cnv-dl/download?projectId=proj-poll",
              bundle: {
                pptxFileName: "deck-canva-ready.pptx",
                pptxStagedPath: "/tmp/deck-canva-ready.pptx",
                pptxSha256: "d".repeat(64),
                pptxByteSize: 128,
                slideCount: 1,
                maxRasterDpi: 150,
                separatedBackdropPlatesCount: 0,
                editableTextBoxesCount: 1,
                fontMappings: [],
                assetKit: [],
                offlineOnly: true,
                warnings: [],
              },
              qcGateStatus: "PASS",
              qcOverrideAcknowledged: false,
              createdAt: 1730000000000,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/connectors/canva/import")) {
        const parsed = JSON.parse(String(init?.body || "{}")) as { idempotencyKey: string };
        capturedIdemKeys.push(parsed.idempotencyKey);
        return new Response(
          JSON.stringify({
            ok: true,
            requestId: "req-imp",
            data: {
              id: "job-poll-1",
              status: capturedIdemKeys.length === 1 ? "failed_terminal" : "polling",
              designUrl: null,
              errorCode: capturedIdemKeys.length === 1 ? "CANVA_UPSTREAM_500" : null,
              attemptCount: 1,
              nextPollAt: Date.now() + 50,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/connectors/canva/jobs/job-poll-1")) {
        pollCalls += 1;
        return new Response(
          JSON.stringify({
            ok: true,
            requestId: "req-poll",
            data: {
              id: "job-poll-1",
              status: "completed",
              designUrl: "https://www.canva.com/design/DA_DONE/edit",
              errorCode: null,
              attemptCount: 1,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;

    const client = new SplitExportApiClient({
      baseUrl: "http://127.0.0.1:4170",
      fetchImpl: mockFetch,
    });
    const oauthStart = await client.startCanvaOAuth({ projectId: "proj-poll" });
    expect(oauthStart.data.state).toBe("st1");
    const oauthEx = await client.exchangeCanvaOAuthCode({ projectId: "proj-poll", state: "st1", code: "c1" });
    expect(oauthEx.data.connected).toBe(true);

    const { result } = renderHook(() =>
      useSplitExport({
        projectId: "proj-poll",
        projectTitle: "Poll Deck",
        previewHtml: "<section><h1>Poll</h1></section>",
        enabled: true,
        client,
        autoDownload: true,
      })
    );

    await act(async () => {
      await result.current.runCanvaReadyExport();
    });
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.runCanvaConnectImport();
    });
    expect(result.current.canvaImportJob?.status).toBe("failed_terminal");

    await act(async () => {
      await result.current.runCanvaConnectImport();
    });
    expect(capturedIdemKeys[0]).not.toBe(capturedIdemKeys[1]);

    await waitFor(() => {
      expect(pollCalls).toBeGreaterThanOrEqual(1);
      expect(result.current.canvaImportJob?.status).toBe("completed");
    }, { timeout: 3000 });
  });
});
