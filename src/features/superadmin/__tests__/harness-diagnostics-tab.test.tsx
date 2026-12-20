// @vitest-environment jsdom
// @story 16.3
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HarnessDiagnosticsTab } from "../HarnessDiagnosticsTab";
import {
  SuperadminHarnessDiagnosticsDataSchema,
  type SuperadminHarnessDiagnosticsData,
} from "../../../lib/validations/cloud-admin-harness";

const SAMPLE_DIAGNOSTICS: SuperadminHarnessDiagnosticsData = {
  kAnonymityMin: 5,
  suppressedBelowKCount: 2,
  summary: {
    totalQualifiedCohorts: 2,
    suppressedBelowKCount: 2,
    weightedFirstTryHitRate: 0.88,
    weightedGropingRate: 0.04,
    avgLatencyMs: 124,
    officialSharePct: 75,
    customPrivateSharePct: 25,
    activeCanaryCount: 1,
    rolledBackCanaryCount: 0,
  },
  cohorts: [
    {
      stage: "phase-2-brand-visual-studio",
      entityKind: "plugin",
      entityBucket: "design-craft",
      visibilityBucket: "official_catalog",
      sampleCount: 11,
      firstTryHitRate: 0.91,
      gropingRate: 0.02,
      avgLatencyMs: 110,
    },
    {
      stage: "phase-3-synthesis-polish",
      entityKind: "plugin",
      entityBucket: "custom_private",
      visibilityBucket: "custom_private",
      sampleCount: 6,
      firstTryHitRate: 0.8,
      gropingRate: 0.08,
      avgLatencyMs: 155,
    },
  ],
  sessionSignatures: [
    {
      adapterKind: "agy",
      modelFamily: "claude_sonnet",
      decisionTierUsed: "LOCAL_FTS5_BM25",
      sessionCount: 9,
      avgDriftRate: 0.03,
      avgGropingPerSession: 0.22,
      avgCorrectionRate: 0.05,
      avgCacheHitRatio: 0.82,
      statelessProbeSessions: 1,
    },
  ],
  canaryExperiments: [
    {
      experimentKey: "exp-163-jit",
      treatmentVersion: "v2.1-jit",
      controlVersion: "v2.0-base",
      canaryPercent: 25,
      cohortSampleCount: 12,
      status: "active",
      rollbackReason: null,
      updatedAt: 1700000000000,
    },
  ],
};

describe("Story 16.3 SuperAdmin HarnessDiagnosticsTab", () => {
  afterEach(() => {
    cleanup();
  });
  it("validates SuperadminHarnessDiagnosticsDataSchema and renders KPI strip, cohorts, session signatures & canary controls for SUPER_ADMIN", async () => {
    expect(() => SuperadminHarnessDiagnosticsDataSchema.parse(SAMPLE_DIAGNOSTICS)).not.toThrow();
    const onUpsert = vi.fn().mockResolvedValue(true);
    const onEval = vi.fn().mockResolvedValue(true);

    render(
      <HarnessDiagnosticsTab
        diagnostics={SAMPLE_DIAGNOSTICS}
        operatorRole="SUPER_ADMIN"
        loading={false}
        submitting={false}
        error={null}
        onRefresh={vi.fn()}
        onUpsertCanary={onUpsert}
        onEvaluateCanary={onEval}
      />
    );

    expect(screen.getByTestId("superadmin-harness-privacy-banner")).toBeTruthy();
    expect(screen.getByTestId("superadmin-harness-kpi-strip")).toBeTruthy();
    expect(screen.getByTestId("superadmin-harness-cohorts-table").textContent).toContain("design-craft");
    expect(screen.getByTestId("superadmin-harness-cohorts-table").textContent).toContain("custom_private");
    expect(screen.getByTestId("superadmin-harness-signatures-table").textContent).toContain("LOCAL_FTS5_BM25");

    fireEvent.click(screen.getByTestId("superadmin-canary-eval-exp-163-jit"));
    await waitFor(() => expect(onEval).toHaveBeenCalledWith(expect.objectContaining({ experimentKey: "exp-163-jit", action: "evaluate" })));

    fireEvent.click(screen.getByTestId("superadmin-canary-upsert-btn"));
    await waitFor(() => expect(onUpsert).toHaveBeenCalled());
  });

  it("blocks diagnostics & canary mutations behind RBAC notice when operatorRole is not SUPER_ADMIN", () => {
    render(
      <HarnessDiagnosticsTab
        diagnostics={SAMPLE_DIAGNOSTICS}
        operatorRole="SUPPORT_AGENT"
        loading={false}
        submitting={false}
        error={null}
        onRefresh={vi.fn()}
        onUpsertCanary={vi.fn()}
        onEvaluateCanary={vi.fn()}
      />
    );

    expect(screen.getByTestId("superadmin-harness-rbac-notice")).toBeTruthy();
    expect(screen.queryByTestId("superadmin-canary-table")).toBeNull();
  });

  it("renders AiOpsHealthCard with live metrics and wiring checks when aiOpsHealth is provided", () => {
    const withAiOps: SuperadminHarnessDiagnosticsData = {
      ...SAMPLE_DIAGNOSTICS,
      aiOpsHealth: {
        botFleetEvents: 14,
        deRuntimeEvents: 6,
        fleetSwarmEvents: 3,
        jitUnusedRate: 0.12,
        gropingErrorCount: 1,
        avgPromptTokensIn: 1420,
        contextAssembliesTotal: 9,
        avgContextAssemblyTokens: 2150,
        decisionAuditTotal: 11,
        qcGateRunsTotal: 5,
        evalBenchmarkRunsTotal: 2,
        openCrashGroupsCount: 0,
        droppedTelemetryEvents: 0,
        wiringChecks: {
          craftRecipesIndexed: true,
          referenceArchetypesHealthy: true,
          deToolBridgeReady: true,
          botFleetTelemetryWired: true,
        },
      },
    };
    expect(() => SuperadminHarnessDiagnosticsDataSchema.parse(withAiOps)).not.toThrow();
    render(
      <HarnessDiagnosticsTab
        diagnostics={withAiOps}
        operatorRole="SUPER_ADMIN"
        loading={false}
        submitting={false}
        error={null}
        onRefresh={vi.fn()}
        onUpsertCanary={vi.fn()}
        onEvaluateCanary={vi.fn()}
      />
    );
    expect(screen.getByTestId("superadmin-ai-ops-health")).toBeTruthy();
    expect(screen.getByTestId("superadmin-ai-ops-check-recipes").textContent).toMatch(/OK|Khớp/);
    expect(screen.getByTestId("superadmin-ai-ops-check-archetypes").textContent).toMatch(/OK|Khớp/);
    expect(screen.getByTestId("superadmin-ai-ops-check-de-bridge").textContent).toMatch(/OK|Khớp/);
    expect(screen.getByTestId("superadmin-ai-ops-check-bot-telemetry").textContent).toMatch(/OK|Khớp/);
  });

  it("supports optional tenantId upsert, Anti-Goodhart paired evaluation controls, and Anti-Goodhart rollback badge", async () => {
    const onUpsert = vi.fn().mockResolvedValue(true);
    const onEval = vi.fn().mockResolvedValue(true);
    const withRollback: SuperadminHarnessDiagnosticsData = {
      ...SAMPLE_DIAGNOSTICS,
      canaryExperiments: [
        ...SAMPLE_DIAGNOSTICS.canaryExperiments,
        {
          experimentKey: "exp-184-ag",
          treatmentVersion: "v18.4-cache",
          controlVersion: "v18.3-base",
          canaryPercent: 0,
          cohortSampleCount: 10,
          status: "rolled_back",
          rollbackReason: "anti_goodhart_regression:cache_hit=+0.140,drift=+0.100,qc_retry=+0.130",
          updatedAt: 1700000100000,
        },
      ],
    };

    render(
      <HarnessDiagnosticsTab
        diagnostics={withRollback}
        operatorRole="SUPER_ADMIN"
        loading={false}
        submitting={false}
        error={null}
        onRefresh={vi.fn()}
        onUpsertCanary={onUpsert}
        onEvaluateCanary={onEval}
      />
    );

    expect(screen.getByTestId("superadmin-canary-anti-goodhart-badge-exp-184-ag")).toBeTruthy();

    fireEvent.change(screen.getByTestId("superadmin-canary-tenant-input"), { target: { value: "tenant-alpha" } });
    fireEvent.click(screen.getByTestId("superadmin-canary-upsert-btn"));
    await waitFor(() =>
      expect(onUpsert).toHaveBeenCalledWith(expect.objectContaining({ tenantId: "tenant-alpha" }))
    );

    fireEvent.click(screen.getByTestId("superadmin-canary-ag-toggle-exp-163-jit"));
    expect(screen.getByTestId("superadmin-canary-ag-panel-exp-163-jit")).toBeTruthy();
    fireEvent.click(screen.getByTestId("superadmin-canary-ag-submit-exp-163-jit"));
    await waitFor(() =>
      expect(onEval).toHaveBeenCalledWith(
        expect.objectContaining({
          experimentKey: "exp-163-jit",
          action: "evaluate",
          treatmentCacheHitRatio: 0.86,
          controlCacheHitRatio: 0.72,
          treatmentDriftRate: 0.14,
          controlDriftRate: 0.04,
          treatmentQcRetryRate: 0.18,
          controlQcRetryRate: 0.05,
        })
      )
    );
  });
});
