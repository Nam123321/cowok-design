/** @vitest-environment jsdom */
// @story 16.4
// @covers AC-01, AC-02, AC-03
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { apiCraftGovernance } from "../../../api/craft-governance";
import { apiPluginCenter } from "../../../api/plugin-center";
import { setGlobalLocale } from "../../../hooks/useTranslation";
import { SkillCatalogEnvelopeSchema, type OptionalPeerCatalogMeta } from "../../../lib/validations/ai-harness";
import {
  CraftLessonDetailEnvelopeSchema,
  CraftLessonsEnvelopeSchema,
  type CraftLessonSummary,
} from "../../../lib/validations/plugin-center";
import { ExternalGovernancePanel } from "../ExternalGovernancePanel";
import { LessonLibraryPanel } from "../LessonLibraryPanel";
import { PluginCenterWorkspace } from "../PluginCenterWorkspace";

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const ZONE1_HASH = "a".repeat(64);

const SAMPLE_LESSONS: CraftLessonSummary[] = [
  {
    id: "01-standard-app-core-anatomy",
    slug: "01-standard-app-core-anatomy",
    title: "Lesson 01 — Standard App Core Anatomy",
    description: "Baseline lifecycle screens before detailed sketching.",
    summary: "Baseline lifecycle screens before detailed sketching.",
    stageAffinity: "phase-0",
    tokenCostEstimate: 520,
    userGuideVisible: true,
    relPath: "lessons/01-standard-app-core-anatomy.md",
    path: "lessons/01-standard-app-core-anatomy.md",
  },
  {
    id: "08-web-motion-choreography-and-scroll",
    slug: "08-web-motion-choreography-and-scroll",
    title: "Lesson 08 — Web Motion Choreography",
    description: "60fps GPU-composited choreography and reduced-motion guards.",
    summary: "60fps GPU-composited choreography and reduced-motion guards.",
    stageAffinity: "phase-3",
    tokenCostEstimate: 480,
    userGuideVisible: true,
    relPath: "lessons/08-web-motion-choreography-and-scroll.md",
    path: "lessons/08-web-motion-choreography-and-scroll.md",
  },
];

function buildSamplePeers(includeSceneviewWeb: boolean): OptionalPeerCatalogMeta[] {
  return [
    {
      packId: "motion-hyperframes",
      kind: "local-jit-pack",
      governanceTier: "CORE_FORGE_ABSORBED",
      active: false,
      jitInjected: false,
      defaultOptIn: false,
      optInEnabled: false,
      localPath: "optional-packs/motion-hyperframes",
      triggers: ["motion"],
      negativeKeywords: ["crud"],
      purpose: "Core absorbed 60fps CSS choreography pack",
    },
    {
      packId: "hyperframes-peer",
      kind: "external-cli-peer",
      governanceTier: "EXTERNAL_CLI_PEER",
      active: false,
      jitInjected: false,
      defaultOptIn: false,
      optInEnabled: false,
      cliBinary: "hyperframes",
      versionPin: "0.4.0",
      peerStatus: {
        cliBinary: "hyperframes",
        versionPin: "0.4.0",
        status: "missing",
        available: false,
        fallbackActive: true,
        fallbackLabel: "hyperframes CLI missing — using CSS/DOM storyboard fallback",
        airgapped: false,
      },
      triggers: ["hyperframes render"],
      negativeKeywords: ["crud"],
      purpose: "Unforked heygen-com/hyperframes CLI peer",
    },
    {
      packId: "sceneview-web",
      kind: "local-jit-pack",
      governanceTier: "OPT_IN_SPECIALIST",
      active: includeSceneviewWeb,
      jitInjected: includeSceneviewWeb,
      defaultOptIn: false,
      optInEnabled: includeSceneviewWeb,
      localPath: "optional-packs/sceneview-web",
      triggers: [".glb", ".3mf", "ar viewer"],
      negativeKeywords: ["three.js", "r3f", "glsl"],
      purpose: "Opt-in .glb / .3mf / AR viewer specialist",
    },
  ];
}

describe("Story 16.4 3-Tier Registry Governance & User Lesson Library UI", () => {
  beforeEach(() => {
    setGlobalLocale("vi-VN");
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    setGlobalLocale("vi-VN");
  });

  it("renders LessonLibraryPanel, filters by stage_affinity, opens RightDrawer safely, and pins Zone 2 without mutating Zone 1 hash", async () => {
    const getCraftLessons = vi.fn(async () => ({
      ok: true as const,
      requestId: "req-lessons-1",
      data: {
        lessons: SAMPLE_LESSONS,
        tier1IndexSha256: ZONE1_HASH,
      },
    }));
    const getCraftLessonDetail = vi.fn(async (slug: string) => ({
      ok: true as const,
      requestId: "req-lesson-detail-1",
      data: {
        lesson: SAMPLE_LESSONS[0],
        markdown: `# ${slug}\nAlways sketch 4 states.<script>alert(1)</script>`,
        tier1IndexSha256: ZONE1_HASH,
      },
    }));
    const onPinZone2 = vi.fn();

    render(
      <LessonLibraryPanel
        projectId={PROJECT_ID}
        activeSessionId="sess-164"
        port={{ getCraftLessons, getCraftLessonDetail }}
        onPinZone2={onPinZone2}
      />
    );

    await waitFor(() => expect(screen.getByTestId("lesson-card-01-standard-app-core-anatomy")).toBeTruthy());
    expect(screen.getByTestId("lesson-library-panel")).toBeTruthy();
    expect(screen.getByTestId("lesson-library-zone1-hash").textContent).toContain(ZONE1_HASH.slice(0, 12));

    // Filter via AdvancedFilterBar [5.22] stage chip
    fireEvent.click(screen.getByTestId("lesson-stage-chip-phase-3"));
    expect(screen.queryByTestId("lesson-card-01-standard-app-core-anatomy")).toBeNull();
    expect(screen.getByTestId("lesson-card-08-web-motion-choreography-and-scroll")).toBeTruthy();

    // Reset to all and open RightDrawer [5.25]
    fireEvent.click(screen.getByTestId("lesson-stage-chip-all"));
    fireEvent.click(screen.getByTestId("lesson-open-btn-01-standard-app-core-anatomy"));

    await waitFor(() => expect(screen.getByTestId("lesson-reader-drawer")).toBeTruthy());
    await waitFor(() =>
      expect(screen.getByTestId("lesson-reader-markdown").textContent).toContain("Always sketch 4 states.")
    );
    expect(screen.getByTestId("lesson-reader-markdown").textContent).not.toContain("<script>");

    // Pin to Zone 2 and verify Zone 1 hash remains invariant
    fireEvent.click(screen.getByTestId("lesson-library-pin-zone2-btn"));
    expect(onPinZone2).toHaveBeenCalledWith(SAMPLE_LESSONS[0]);
    expect(screen.getByTestId("lesson-library-zone2-toast")).toBeTruthy();
    expect(screen.getByTestId("lesson-library-zone2-pinned").textContent).toContain("01-standard-app-core-anatomy");
    expect(screen.getByTestId("lesson-library-zone1-hash").textContent).toContain(ZONE1_HASH.slice(0, 12));

    // Unpin from Zone 2 via drawer button
    fireEvent.click(screen.getByTestId("lesson-library-unpin-zone2-btn"));
    expect(screen.queryByTestId("lesson-library-zone2-pinned")).toBeNull();
  });

  it("displays 3-tier governance badges, hyperframes fallback banner, and sceneview-web default false toggle", async () => {
    const getSkillsCatalog = vi.fn(async (opts?: { includeSceneviewWeb?: boolean }) => ({
      ok: true as const,
      requestId: "req-cat-164",
      data: {
        catalogSha256: "b".repeat(64),
        tier1IndexSha256: ZONE1_HASH,
        totalSkills: 10,
        bucketCounts: {
          design_craft: 10,
          host_skills: 0,
          upstream_verbatim: 0,
          sqlite_plugin: 0,
          learn_card: 0,
        },
        skills: [],
        warnings: [],
        optionalPeers: buildSamplePeers(Boolean(opts?.includeSceneviewWeb)),
      },
    }));

    render(<ExternalGovernancePanel projectId={PROJECT_ID} port={{ getSkillsCatalog }} />);

    await waitFor(() => expect(screen.getByTestId("external-governance-panel")).toBeTruthy());
    const badges = screen.getAllByTestId("plugin-governance-tier-badge").map((el) => el.textContent);
    expect(badges).toEqual(["CORE_FORGE_ABSORBED", "EXTERNAL_CLI_PEER", "OPT_IN_SPECIALIST"]);

    const fallbackBanner = screen.getByTestId("hyperframes-peer-fallback-banner");
    expect(fallbackBanner.textContent).toContain("hyperframes CLI missing — using CSS/DOM storyboard fallback");

    const toggle = screen.getByTestId("sceneview-web-optin-toggle") as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    expect(screen.getByTestId("governance-zone1-hash").textContent).toContain(ZONE1_HASH.slice(0, 12));

    // Toggle sceneview-web Opt-In ON and verify Zone-1 hash stays unchanged
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(getSkillsCatalog).toHaveBeenCalledWith({ projectId: PROJECT_ID, includeSceneviewWeb: true })
    );
    expect(screen.getByTestId("governance-peer-status-sceneview-web").textContent).toContain("Zone 2");
    expect(screen.getByTestId("governance-zone1-hash").textContent).toContain(ZONE1_HASH.slice(0, 12));
  });

  it("switches to LessonLibraryPanel inside PluginCenterWorkspace and validates Zod schemas", async () => {
    vi.spyOn(apiPluginCenter, "getPluginRegistry").mockResolvedValue([]);
    vi.spyOn(apiPluginCenter, "listLearnCards").mockResolvedValue([]);
    vi.spyOn(apiPluginCenter, "subscribePluginEvents").mockResolvedValue(undefined);
    vi.spyOn(apiPluginCenter, "getHarnessMetrics").mockResolvedValue({
      ok: true,
      data: {
        scope: "project",
        projectId: PROJECT_ID,
        summary: {
          totalEvents: 0,
          firstTryHitRate: 0,
          reRequestRate: 0,
          gropingCount: 0,
          primaryGoalDriftRate: 0,
          cacheHitRatio: 0,
          statelessProbeCount: 0,
          tokensIn: 0,
          tokensOut: 0,
          cachedTokens: 0,
          p50LatencyMs: 0,
          p95LatencyMs: 0,
        },
        breakdown: [],
      },
    });
    vi.spyOn(apiCraftGovernance, "getSkillsCatalog").mockResolvedValue({
      ok: true,
      requestId: "req-ws-1",
      data: {
        catalogSha256: "b".repeat(64),
        tier1IndexSha256: ZONE1_HASH,
        totalSkills: 0,
        bucketCounts: {
          design_craft: 0,
          host_skills: 0,
          upstream_verbatim: 0,
          sqlite_plugin: 0,
          learn_card: 0,
        },
        skills: [],
        warnings: [],
        optionalPeers: buildSamplePeers(false),
      },
    });
    vi.spyOn(apiCraftGovernance, "getCraftLessons").mockResolvedValue({
      ok: true,
      requestId: "req-ws-2",
      data: { lessons: SAMPLE_LESSONS, tier1IndexSha256: ZONE1_HASH },
    });

    render(
      <PluginCenterWorkspace
        projectId={PROJECT_ID}
        hostSlotId="plugin-center-registry-catalog"
        cardSchemaVersion={1}
      />
    );

    fireEvent.click(screen.getByTestId("plugin-center-tab-lessons"));
    await waitFor(() => expect(screen.getByTestId("lesson-library-panel")).toBeTruthy());

    // Zod runtime validation checks (MG-05)
    expect(() =>
      CraftLessonsEnvelopeSchema.parse({ ok: true, requestId: "r1", data: { lessons: [], tier1IndexSha256: "short" } })
    ).toThrow();
    expect(() =>
      CraftLessonDetailEnvelopeSchema.parse({ ok: false, requestId: "r1", data: {} })
    ).toThrow();
    expect(() =>
      SkillCatalogEnvelopeSchema.parse({
        ok: true,
        requestId: "r1",
        data: {
          catalogSha256: "b".repeat(64),
          tier1IndexSha256: ZONE1_HASH,
          totalSkills: 0,
          bucketCounts: {},
          skills: [],
          optionalPeers: [{ packId: "x", kind: "k", governanceTier: "INVALID", active: false, jitInjected: false }],
        },
      })
    ).toThrow();
  });
});
