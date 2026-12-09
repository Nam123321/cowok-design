// @vitest-environment jsdom
// @story 17.3
// @implements AC-01, AC-02, AC-03, AC-04 (Brand Binary Ingest, Persona DAG Lens Bar, 2-Layer R31..R36 QC, PASS_WITH_USER_WAIVER, SNAP-SYNC Badges, MCP 5 Laws & Formatting Guardian)
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BrandAssetsApiClient } from "../../src/api/brand-assets";
import {
  BrandAssetIngestResponseSchema,
  CompileSpecConstraintsResponseSchema,
  CreateDesignWaiverResponseSchema,
  DesignExceptionWaiverSchema,
  ListDesignWaiversResponseSchema,
  type BrandAssetIngestResponse,
  type DeclaredDisplayMode,
  type DesignExceptionWaiver,
  type SpecQcRuleEvaluation,
} from "../../src/lib/validations/brand-assets";
import {
  CreateSnapshotSchema,
  VersionSnapshotDtoSchema,
  type VersionSnapshotResponse,
} from "../../src/lib/validations/version-snapshot";
import { QcRunResponseDataSchema, type QcRunResponseData } from "../../src/lib/validations/visual-qc";
import { LaunchpadPrdPanel } from "../../src/features/flow/components/LaunchpadPanels";
import { ProjectLaunchpadModal } from "../../src/features/flow/components/ProjectLaunchpadModal";
import { DagCanvas2D } from "../../src/features/flow/components/DagCanvas2D";
import { DagEdgeCaseLensBar } from "../../src/features/flow/components/DagEdgeCaseLensBar";
import { ProjectReadinessModal } from "../../src/features/visual-qc/ProjectReadinessModal";
import { DrawerSidebar } from "../../src/features/snapshots/components/DrawerSidebar";
import { SnapshotDetailInspector } from "../../src/features/snapshots/components/SnapshotDetailInspector";
import { extractSnapshotSyncWaiverMeta } from "../../src/features/snapshots/utils/snapshot-waiver-meta";

const REPO_ROOT = path.resolve(__dirname, "../..");
const LOCALES = ["vi", "en", "zh", "ja", "ko", "fr", "es", "pt", "it"] as const;
const PROJECT_ID = "11111111-1111-4111-8111-111111111730";
const SNAPSHOT_UUID = "22222222-2222-4222-8222-222222221730";
const SAMPLE_SHA256 = "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90";

const FOUR_MODES: DeclaredDisplayMode[] = [
  { id: "warm", label: "Warm Paper" },
  { id: "dim", label: "Dim Studio" },
  { id: "night", label: "Night Ink" },
  { id: "low-chroma", label: "Low Chroma" },
];

const ONE_MODE: DeclaredDisplayMode[] = [{ id: "light", label: "Light Only" }];

function sampleIngestResponse(): BrandAssetIngestResponse {
  return {
    asset: {
      id: "asset-brand-01",
      tenantId: "default",
      projectId: PROJECT_ID,
      assetSlot: "primary_logo",
      displayModeId: "warm",
      relativePath: ".cowok-design/assets/brand/primary_logo-warm.pdf",
      mimeType: "application/pdf",
      byteSize: 24576,
      sha256Hex: SAMPLE_SHA256,
      provenanceStatus: "CONFIRMED",
      constraintsJson: "{}",
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
    },
    declaredModes: FOUR_MODES,
    missingAssetPrompts: [
      {
        assetSlot: "primary_logo",
        displayModeId: "night",
        prompt: "Supply inverted brand logo for Night Ink display mode.",
        recommendedFormats: ["svg", "png", "webp"],
        required: true,
      },
    ],
    syncedSpecKeys: ["02_BRAND_IDENTITY.md", "04_DESIGN_TOKENS.md"],
  };
}

function sampleRunResult(): QcRunResponseData {
  return {
    qcRunId: "qc-run-173",
    projectId: PROJECT_ID,
    targetKind: "APP_SCREEN",
    targetId: "screen-home",
    layoutSha1: "b".repeat(40),
    viewports: [1440, 390],
    verdict: "PASS",
    p0Count: 0,
    p1Count: 1,
    ssimScore: 0.96,
    issues: [
      {
        id: "r16-contrast-01",
        ruleId: "R16_WCAG_CONTRAST",
        category: "a11y",
        severity: "P1",
        message: "Subtle caption contrast warning",
        viewportWidth: 1440,
        ffId: "ff-caption",
        bbox: null,
        deterministicFixable: true,
        suggestedFix: null,
        targetNodeId: null,
      },
    ],
    autofixAttempt: 0,
    maxAutofixAttempts: 3,
    cacheHit: false,
    usedFallback: false,
    fallbackMode: null,
    flowCompleteness: null,
    rulesEvaluated: 36,
    breakerStatus: {
      isOpen: false,
      consecutiveCrashes: 0,
      totalCrashes: 0,
      totalRestarts: 0,
      lastCrashReason: null,
    },
    createdAt: 1700000000000,
  };
}

function sampleSyncSnapshot(): VersionSnapshotResponse {
  return {
    id: SNAPSHOT_UUID,
    tenantId: "default",
    projectId: PROJECT_ID,
    versionTag: "SNAP-SYNC-004",
    label: "Project-wide token sync & hero waiver",
    description: "Synced 04_DESIGN_TOKENS.md and 09_QA_ACCEPTANCE.md",
    trigger: "auto_proposal_apply",
    treeSha256: SAMPLE_SHA256,
    files: [{ path: ".cowok-design/specs/09_QA_ACCEPTANCE.md", content: "# QA" }],
    waiverIds: ["waiver-hero-01", "waiver-cta-02"],
    refactoredScreenIds: ["SCR-HOME", "SCR-PRICING", "SCR-CHECKOUT"],
    updatedSpecKeys: ["02_BRAND_IDENTITY.md", "04_DESIGN_TOKENS.md", "09_QA_ACCEPTANCE.md"],
    createdAt: "2026-11-30T14:00:00Z",
  };
}

function sampleWaiver(): DesignExceptionWaiver {
  return {
    id: "waiver-hero-01",
    tenantId: "default",
    projectId: PROJECT_ID,
    screenId: "SCR-HOME",
    elementFfId: "ff-hero",
    exemptedRuleCodes: ["R32"],
    conflictSummary: "Custom hero gradient",
    userNote: "Brand approved",
    patchSha256: SAMPLE_SHA256,
    snapshotId: SNAPSHOT_UUID,
    status: "ACTIVE",
    createdBy: "human",
    createdAt: 1700000002000,
  };
}

function buildMockBrandFetch(calls: Array<{ url: string; init?: RequestInit }>): typeof fetch {
  return async (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith("/assets/ingest")) {
      return new Response(JSON.stringify({ ok: true, data: sampleIngestResponse() }), { status: 200 });
    }
    if (url.endsWith("/constraints/compile-from-spec")) {
      return new Response(
        JSON.stringify({
          projectId: PROJECT_ID,
          declaredModes: FOUR_MODES,
          activeWaiversSha256: SAMPLE_SHA256,
          compiledRules: [
            {
              ruleCode: "R31",
              sourceSpecKey: "02_BRAND_IDENTITY.md",
              sourceSpecSha256: SAMPLE_SHA256,
              provenanceStatus: "CONFIRMED",
              effectiveSeverity: "BLOCKER",
              compiledContractJson: "{}",
            },
          ],
          compiledAt: 1700000001000,
        }),
        { status: 200 }
      );
    }
    if (url.endsWith("/waivers") && init?.method === "POST") {
      return new Response(JSON.stringify(sampleWaiver()), { status: 200 });
    }
    return new Response(
      JSON.stringify({
        projectId: PROJECT_ID,
        activeWaiversSha256: SAMPLE_SHA256,
        waivers: [sampleWaiver()],
      }),
      { status: 200 }
    );
  };
}

afterEach(() => {
  cleanup();
});

describe("Story 17.3: Brand Binary Ingest, Persona DAG Lens Bar, 2-Layer R31..R36 QC & Formatting Guardian", () => {
  it("validates BrandAssetsApiClient Zod .parse() contracts and real multipart FormData upload", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const client = new BrandAssetsApiClient({
      baseUrl: "http://127.0.0.1:4199",
      getSessionToken: () => "tok-173",
      fetchImpl: buildMockBrandFetch(calls),
    });

    const pdfFile = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "brand-guide.pdf", {
      type: "application/pdf",
    });
    const ingested = await client.ingestBrandAsset(PROJECT_ID, {
      file: pdfFile,
      assetSlot: "primary_logo",
      displayModeId: "warm",
      declaredModes: ["warm", "dim", "night", "low-chroma"],
    });
    expect(BrandAssetIngestResponseSchema.parse(ingested).asset.sha256Hex).toBe(SAMPLE_SHA256);
    expect(calls[0].init?.body).toBeInstanceOf(FormData);
    const sentForm = calls[0].init?.body as FormData;
    expect(sentForm.get("declaredModes")).toBe(JSON.stringify(["warm", "dim", "night", "low-chroma"]));
    expect(sentForm.get("declaredModesJson")).toBeNull();

    const compiled = await client.compileConstraintsFromSpec(PROJECT_ID);
    expect(CompileSpecConstraintsResponseSchema.parse(compiled).declaredModes).toHaveLength(4);
    expect(String(calls[1].init?.body)).not.toContain("forceRecompile");

    const createdWaiver = await client.createDesignWaiver(PROJECT_ID, {
      screenId: "SCR-HOME",
      elementFfId: "ff-hero",
      exemptedRuleCodes: ["R32"],
      conflictSummary: "Custom hero gradient",
      userNote: "Brand approved",
      patchSha256: SAMPLE_SHA256,
      snapshotId: SNAPSHOT_UUID,
    });
    expect(DesignExceptionWaiverSchema.parse(createdWaiver).status).toBe("ACTIVE");

    const listed = await client.listDesignWaivers(PROJECT_ID);
    expect(ListDesignWaiversResponseSchema.parse(listed).waivers).toHaveLength(1);

    const parsedSnap = VersionSnapshotDtoSchema.parse(sampleSyncSnapshot());
    expect(parsedSnap.waiverIds).toEqual(["waiver-hero-01", "waiver-cta-02"]);
    expect(
      CreateSnapshotSchema.parse({
        label: "SNAP-SYNC-004",
        waiverIds: ["waiver-hero-01"],
        refactoredScreenIds: ["SCR-HOME"],
        updatedSpecKeys: ["09_QA_ACCEPTANCE.md"],
      }).updatedSpecKeys
    ).toEqual(["09_QA_ACCEPTANCE.md"]);
  });

  it("uploads real binary brand files in LaunchpadPrdPanel (no [File: ...] stub) and renders SHA-256, N modes & missingAssetPrompts", async () => {
    const onSelectFile = vi.fn();
    const ingestSpy = vi.fn().mockResolvedValue(sampleIngestResponse());

    render(
      React.createElement(LaunchpadPrdPanel, {
        projectId: PROJECT_ID,
        prdFileName: null,
        declaredModes: ["warm", "dim", "night", "low-chroma"],
        onSelectFile,
        ingestBrandAssetFn: ingestSpy,
      })
    );

    const input = screen.getByTestId("launchpad-prd-file-input") as HTMLInputElement;
    const brandPdf = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "brand-guide.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(input, { target: { files: [brandPdf] } });

    await waitFor(() => {
      expect(ingestSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("brand-asset-sha256-badge").textContent).toContain("a1b2c3d4e5f6");
    });

    for (const mode of FOUR_MODES) {
      expect(screen.getByTestId(`brand-mode-chip-${mode.id}`).textContent).toBe(mode.label);
    }
    expect(screen.getByTestId("missing-asset-prompt-night-primary_logo")).toBeTruthy();
    expect(onSelectFile).toHaveBeenCalledTimes(1);
    expect(onSelectFile.mock.calls[0][1]).not.toContain("[File:");
  });

  it("surfaces active target_personas chips, ProvenanceStatus badges & E1..E6 counts in DagEdgeCaseLensBar", () => {
    render(
      React.createElement(DagEdgeCaseLensBar, {
        projectId: PROJECT_ID,
        nodes: [],
        showEdgeCaseFlows: true,
        onToggleEdgeCaseFlows: vi.fn(),
        primaryClusterCount: 5,
        edgeCaseBranchCount: 9,
        lastSummary: null,
        onSynthesized: vi.fn(),
        targetPersonas: [
          { id: "ops-lead", label: "Ops Director", provenanceStatus: "CONFIRMED" },
          { id: "first-time", label: "First-Time Buyer", provenanceStatus: "INFERRED" },
        ],
        provenanceCounts: { CONFIRMED: 6, INFERRED: 3, MISSING: 2 },
        edgeCaseCategoryCounts: { E1: 2, E3: 4, E6: 1 },
      })
    );

    expect(screen.getByTestId("dag-persona-chip-ops-lead").textContent).toContain("Ops Director");
    expect(screen.getByTestId("dag-persona-chip-first-time").textContent).toContain("First-Time Buyer");
    expect(screen.getByTestId("dag-provenance-badge-CONFIRMED").textContent).toContain("6");
    expect(screen.getByTestId("dag-provenance-badge-INFERRED").textContent).toContain("3");
    expect(screen.getByTestId("dag-provenance-badge-MISSING").textContent).toContain("2");
    expect(screen.getByTestId("dag-edge-case-chip-E1").textContent).toContain("E1");
    expect(screen.getByTestId("dag-edge-case-chip-E3").textContent).toContain("4");
    expect(screen.getByTestId("dag-edge-case-chip-E6").textContent).toContain("1");
  });

  it("renders 1-mode vs 4-mode Layer 2 R31..R36 evaluations and PASS_WITH_USER_WAIVER audit trail in ProjectReadinessModal", () => {
    const onOpenAuditTrail = vi.fn();
    const oneModeEval: SpecQcRuleEvaluation[] = [
      {
        ruleCode: "R31",
        sourceSpecKey: "02_BRAND_IDENTITY.md",
        modeId: "light",
        provenanceStatus: "CONFIRMED",
        effectiveSeverity: "BLOCKER",
        status: "PASS",
        message: "Official logo SHA-256 verified for light mode.",
      },
    ];

    const { rerender } = render(
      React.createElement(ProjectReadinessModal, {
        open: true,
        runResult: sampleRunResult(),
        isRunning: false,
        onClose: vi.fn(),
        onRunQc: vi.fn(),
        onDeterministicFix: vi.fn(),
        declaredModes: ONE_MODE,
        specRuleEvaluations: oneModeEval,
      })
    );

    expect(screen.getByTestId("qc-layer1-section")).toBeTruthy();
    expect(screen.getByTestId("qc-layer2-spec-rules-section")).toBeTruthy();
    expect(screen.getByTestId("qc-declared-mode-chip-light").textContent).toBe("Light Only");
    expect(screen.queryByTestId("qc-declared-mode-chip-night")).toBeNull();

    const fourModeEvals: SpecQcRuleEvaluation[] = [
      {
        ruleCode: "R31",
        sourceSpecKey: "02_BRAND_IDENTITY.md",
        modeId: "warm",
        provenanceStatus: "CONFIRMED",
        effectiveSeverity: "BLOCKER",
        status: "FAIL",
        message: "Missing clearspace padding on Warm Paper header logo.",
      },
      {
        ruleCode: "R32",
        sourceSpecKey: "04_DESIGN_TOKENS.md",
        modeId: "night",
        provenanceStatus: "INFERRED",
        effectiveSeverity: "WARN",
        status: "PASS_WITH_USER_WAIVER",
        message: "Intentional high-glow hero token approved by user waiver.",
        waiverId: "waiver-hero-01",
        auditTrailPath: ".cowok-design/specs/09_QA_ACCEPTANCE.md#waiver-hero-01",
      },
      {
        ruleCode: "R36",
        sourceSpecKey: "06_DATA_CONTRACT.md",
        modeId: "low-chroma",
        provenanceStatus: "MISSING",
        effectiveSeverity: "INFO",
        status: "INFO",
        message: "Empty-state schema not yet declared in 06_DATA_CONTRACT.md.",
      },
    ];

    rerender(
      React.createElement(ProjectReadinessModal, {
        open: true,
        runResult: sampleRunResult(),
        isRunning: false,
        onClose: vi.fn(),
        onRunQc: vi.fn(),
        onDeterministicFix: vi.fn(),
        declaredModes: FOUR_MODES,
        specRuleEvaluations: fourModeEvals,
        activeWaivers: [sampleWaiver()],
        onOpenAuditTrail,
      })
    );

    for (const mode of FOUR_MODES) {
      expect(screen.getByTestId(`qc-declared-mode-chip-${mode.id}`)).toBeTruthy();
    }
    expect(screen.getByTestId("spec-rule-provenance-R31-warm").textContent).toMatch(/BLOCKER|Chặn phát hành|Cần sửa bắt buộc/);
    expect(screen.getByTestId("spec-rule-provenance-R32-night").textContent).toMatch(/WARN|Cảnh báo|Đạt \(có ngoại lệ\)|PASS_WITH_USER_WAIVER/);
    expect(screen.getByTestId("spec-rule-provenance-R36-low-chroma").textContent).toMatch(/INFO|Thông tin|Gợi ý bổ sung/);
    expect(screen.getByTestId("spec-rule-waiver-badge-R32-night").getAttribute("data-status")).toBe(
      "PASS_WITH_USER_WAIVER"
    );
    expect(screen.getByTestId("qc-active-waivers-count").textContent).toContain("1");

    fireEvent.click(screen.getByTestId("spec-rule-waiver-audit-link-R32-night"));
    expect(onOpenAuditTrail).toHaveBeenCalledWith(
      ".cowok-design/specs/09_QA_ACCEPTANCE.md#waiver-hero-01",
      "waiver-hero-01"
    );
  });

  it("renders waiverIds, refactoredScreenIds & updatedSpecKeys badges on SNAP-SYNC snapshots", () => {
    const snap = sampleSyncSnapshot();
    render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(DrawerSidebar, {
          snapshots: [snap],
          onClose: vi.fn(),
          onSelect: vi.fn(),
          onOpenExport: vi.fn(),
        }),
        React.createElement(SnapshotDetailInspector, {
          selected: { kind: "snapshot", item: snap },
          onCloseDetail: vi.fn(),
          onRequestRevertSnapshot: vi.fn(),
        })
      )
    );

    expect(screen.getAllByTestId(`snapshot-waivers-badge-${snap.id}`)[0].textContent).toContain("2");
    expect(screen.getAllByTestId(`snapshot-refactored-screens-badge-${snap.id}`)[0].textContent).toContain("3");
    expect(screen.getAllByTestId(`snapshot-updated-specs-badge-${snap.id}`)[0].textContent).toContain("3");
    expect(screen.getByTestId("snapshot-detail-waiver-ids").textContent).toContain("waiver-hero-01");
    expect(screen.getByTestId("snapshot-detail-refactored-screens").textContent).toContain("SCR-PRICING");
    expect(screen.getByTestId("snapshot-detail-updated-specs").textContent).toContain("09_QA_ACCEPTANCE.md");
  });

  it("embeds the 5 Constitutional Living Spec SSOT Laws in mcp/instructions.md and enforces 9-locale & Formatting Guardian parity", () => {
    const instructions = fs.readFileSync(
      path.join(REPO_ROOT, "packages/design-craft/mcp/instructions.md"),
      "utf8"
    );
    expect(instructions).toContain("Confirmed Project Spec SSOT > User Locked Receipt > creative-direction Baseline");
    expect(instructions).toContain("Probe-Before-Ask");
    expect(instructions).toContain("cowok://projects/{project}/specs/{specKey}");
    expect(instructions).toContain("PROJECT_CONTEXT.md");
    expect(instructions).toContain("01_PRODUCT_BRIEF.md");
    expect(instructions).toContain("QA_AND_BINDING.md");
    expect(instructions).toContain("09_QA_ACCEPTANCE.md");
    expect(instructions).toContain("guard-edge-cases");
    expect(instructions).toContain("simulate-user");
    expect(instructions).toContain("R01..R36");
    expect(instructions).toContain("PASS_WITH_USER_WAIVER");

    const i18nBundle = Object.fromEntries(
      LOCALES.map((loc) => [
        loc,
        JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "src/i18n/locales", `${loc}.json`), "utf8")) as {
          specQc: Record<string, string>;
        },
      ])
    ) as Record<string, { specQc: Record<string, string> }>;
    const enKeys = Object.keys(i18nBundle.en.specQc).sort();
    expect(enKeys.length).toBeGreaterThanOrEqual(20);
    for (const loc of LOCALES) {
      expect(Object.keys(i18nBundle[loc].specQc).sort()).toEqual(enKeys);
      for (const k of enKeys) {
        expect(i18nBundle[loc].specQc[k].trim().length).toBeGreaterThan(0);
        if (loc !== "en" && k !== "kbUnit") {
          expect(i18nBundle[loc].specQc[k], `Raw English copy in ${loc}.specQc.${k}`).not.toBe(
            i18nBundle.en.specQc[k]
          );
        }
      }
    }

    const ownedFiles = [
      "src/lib/validations/brand-assets.ts",
      "src/lib/validations/version-snapshot.ts",
      "src/api/brand-assets.ts",
      "src/features/flow/components/LaunchpadPanels.tsx",
      "src/features/flow/components/DagEdgeCaseLensBar.tsx",
      "src/features/visual-qc/ProjectReadinessModal.tsx",
      "src/features/snapshots/utils/snapshot-waiver-meta.ts",
      "src/features/snapshots/components/SnapshotSyncWaiverBadges.tsx",
      "src/features/snapshots/components/DrawerSidebar.tsx",
      "src/features/snapshots/components/SnapshotDetailInspector.tsx",
      "src/features/snapshots/components/RevertConfirmModal.tsx",
    ];
    for (const rel of ownedFiles) {
      const src = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
      expect(src, `${rel} must not use .toLocaleString()`).not.toMatch(/\.toLocale(?:Date|Time)?String\(/);
      expect(src, `${rel} must not use Buffer.*`).not.toMatch(/\bBuffer\./);
      expect(src, `${rel} must not hardcode raw hex colors`).not.toMatch(/["']#[0-9a-fA-F]{3,8}["']/);
      expect(src, `${rel} must not hardcode currency symbols`).not.toMatch(/["'](?:USD|VND|\$|€|₫|£|¥)\s*\d/);
      expect(src, `${rel} must not emit [File: ...] stub`).not.toContain("[File:");
    }
  });

  it("matches exact Rust wire DTOs (P0-1), project_sync/SNAP-SYNC trigger (P0-5), PASS_WITH_USER_WAIVER (P1-1), DagCanvas2D lens props (P1-3), and Law 5 SKILL.md (P2-2)", async () => {
    const rustIngestWire = BrandAssetIngestResponseSchema.parse({
      asset: sampleIngestResponse().asset,
      declaredModes: ["warm", "night"],
      missingAssetPrompts: [
        {
          assetSlot: "primary_logo",
          displayModeId: "night",
          reason: "Missing dark mode logo variant",
          suggestedQuestion: "Upload an inverted SVG/PNG logo for night mode?",
        },
      ],
      syncedSpecs: [".cowok-design/specs/02_BRAND_IDENTITY.md", ".cowok-design/specs/04_DESIGN_TOKENS.md"],
    });
    expect(rustIngestWire.declaredModes).toEqual([
      { id: "warm", label: "warm" },
      { id: "night", label: "night" },
    ]);
    expect(rustIngestWire.missingAssetPrompts[0].prompt).toContain("inverted SVG/PNG");
    expect(rustIngestWire.syncedSpecKeys).toHaveLength(2);

    const rustCompileWire = CompileSpecConstraintsResponseSchema.parse({
      contract: {
        tenantId: "default",
        projectId: PROJECT_ID,
        declaredModes: [{ modeId: "warm", label: "Warm Paper", contrastFloorBps: 450 }],
        activeWaiversSha256: SAMPLE_SHA256,
        targetPersonas: ["Ops Director"],
        rules: [
          {
            ruleCode: "R31",
            sourceSpecKey: "02_BRAND_IDENTITY.md",
            sourceSpecSha256: SAMPLE_SHA256,
            provenanceStatus: "CONFIRMED",
            effectiveSeverity: "BLOCKER",
            precedenceTier: "CONFIRMED_PROJECT_SPEC_SSOT",
            summary: "Official logo required",
          },
        ],
        compiledAt: 1700000003000,
      },
      constraintsJson: "{\"declaredModes\":[\"warm\"]}",
      activeWaiversSha256: SAMPLE_SHA256,
      declaredModes: ["warm"],
      rulesCompiledCount: 1,
    });
    expect(rustCompileWire.projectId).toBe(PROJECT_ID);
    expect(rustCompileWire.declaredModes[0]).toMatchObject({ id: "warm", label: "Warm Paper", contrastFloor: 4.5 });
    expect(rustCompileWire.compiledRules).toHaveLength(1);
    expect(rustCompileWire.rulesCompiledCount).toBe(1);

    const waiverEnvelopeClient = new BrandAssetsApiClient({
      baseUrl: "http://127.0.0.1:4199",
      getSessionToken: () => "tok-173",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            ok: true,
            requestId: "req-waiver-01",
            data: CreateDesignWaiverResponseSchema.parse({
              waiver: sampleWaiver(),
              activeWaiversSha256: SAMPLE_SHA256,
              syncedSpecKey: "09_QA_ACCEPTANCE.md",
            }),
          }),
          { status: 201 }
        ),
    });
    const unwrappedWaiver = await waiverEnvelopeClient.createDesignWaiver(PROJECT_ID, {
      screenId: "SCR-HOME",
      elementFfId: "ff-hero",
      exemptedRuleCodes: ["R32"],
      conflictSummary: "Custom hero gradient",
      userNote: "Brand approved",
      patchSha256: SAMPLE_SHA256,
    });
    expect(unwrappedWaiver.id).toBe("waiver-hero-01");

    const syncSnap = VersionSnapshotDtoSchema.parse({
      ...sampleSyncSnapshot(),
      versionTag: "v1.4.0",
      snapshotTag: "SNAP-SYNC-009",
      trigger: "project_sync",
      waiverIds: undefined,
      refactoredScreenIds: undefined,
      updatedSpecKeys: undefined,
      metadata: {
        waiverIds: ["waiver-hero-01"],
        refactoredScreenIds: ["SCR-HOME"],
        updatedSpecKeys: ["09_QA_ACCEPTANCE.md"],
      },
    });
    const meta = extractSnapshotSyncWaiverMeta(syncSnap);
    expect(meta.isSyncSnapshot).toBe(true);
    expect(meta.waiverIds).toEqual(["waiver-hero-01"]);

    const waivedRun = QcRunResponseDataSchema.parse({
      ...sampleRunResult(),
      verdict: "PASS_WITH_USER_WAIVER",
      effectiveVerdict: "PASS_WITH_USER_WAIVER",
      waivedRuleCount: 1,
      dynamicRuleVerdicts: [
        {
          ruleCode: "R32",
          displayModeId: "night",
          provenanceStatus: "CONFIRMED",
          status: "PASS_WITH_USER_WAIVER",
          waiverId: "waiver-hero-01",
          elementFfId: "ff-hero",
          message: "Waived by user",
        },
      ],
    });
    render(
      React.createElement(ProjectReadinessModal, {
        open: true,
        runResult: waivedRun,
        isRunning: false,
        onClose: vi.fn(),
        onRunQc: vi.fn(),
        onDeterministicFix: vi.fn(),
      })
    );
    const verdictTile = screen.getByTestId("readiness-metric-verdict");
    expect(verdictTile.getAttribute("data-verdict")).toBe("PASS_WITH_USER_WAIVER");
    cleanup();

    render(
      React.createElement(DagCanvas2D, {
        projectId: PROJECT_ID,
        state: {
          projectId: PROJECT_ID,
          graphVersion: 1,
          layoutVersion: 1,
          draftId: null,
          deployStatus: "idle",
          conflictState: null,
          persistedNodeIds: ["n-e1"],
          ephemeralDraftNodeIds: [],
          activeFormatTab: "dag",
          viewport: { zoom: 1, panX: 0, panY: 0 },
          selectedNodeId: null,
          selectedNodeIds: [],
          selectedTransitionId: null,
          isDraftDirty: false,
          isMinimapOpen: false,
          clusters: [],
          nodes: [
            {
              id: "n-e1",
              screenKey: "fmea-empty-onboarding-fallback",
              title: "Empty Onboarding",
              nodeType: "screen",
              activeSubState: "DEFAULT",
              fixtureRef: "DEFAULT",
              routePath: "/empty",
              posX: 0,
              posY: 0,
              version: 1,
              note: "tier:EDGE_CASE provenance:CONFIRMED",
              status: "synced",
            },
          ],
          transitions: [],
          undoStack: [],
          redoStack: [],
          lastSyncedSnapshot: { graphVersion: 1, layoutVersion: 1, nodes: [], transitions: [] },
          lastLayoutSaveTimestamp: null,
          lastCoalescedNoteNodeId: null,
        },
        targetPersonas: [{ id: "treasury-lead", label: "Treasury Lead", provenanceStatus: "CONFIRMED" }],
        onSelectNode: vi.fn(),
        onSelectTransition: vi.fn(),
        onAddTransition: vi.fn(),
        onUpdateNodeNote: vi.fn(),
      })
    );
    expect(screen.getByTestId("dag-persona-chip-treasury-lead").textContent).toContain("Treasury Lead");
    expect(screen.getByTestId("dag-provenance-badge-CONFIRMED").textContent).toContain("1");
    expect(screen.getByTestId("dag-edge-case-chip-E1").textContent).toContain("1");
    cleanup();

    render(
      React.createElement(ProjectLaunchpadModal, {
        isOpen: true,
        onClose: vi.fn(),
        materialContext: {
          projectId: PROJECT_ID,
          projectName: "Demo",
          entryKind: "fe-dag",
          declaredModes: ["warm", "night"],
        },
      })
    );
    expect(screen.getByTestId("project-launchpad-modal")).toBeTruthy();

    const verifySkill = fs.readFileSync(
      path.join(REPO_ROOT, "packages/design-craft/skills/verify-handoff/SKILL.md"),
      "utf8"
    );
    expect(verifySkill).not.toContain("at this final step");
    expect(verifySkill).not.toContain("Only AFTER V1 is ready/approved");
    expect(verifySkill).toContain("R01..R36");
    expect(verifySkill).toContain("PASS_WITH_USER_WAIVER");
  });
});
