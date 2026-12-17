// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as cognitiveStudioApi from "@/api/cognitive-studio";
import { SessionOverviewDetailPane } from "@/pages/workbench/components/SessionOverviewDetailPane";
import { reduceBotFleetStreamEvent } from "@/pages/workbench/hooks/useBotFleetLiveStream";
import { handleSingleWorkbenchUiEvent } from "@/pages/workbench/hooks/useWorkbenchStageEvents";

describe("Spec Persistence, Live Refresh & Synthesized Preview UX", () => {
  beforeEach(() => {
    window.localStorage.setItem("cowok.locale", "vi");
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("dispatches cowok:specs-updated when SPECS_UPDATED UI event arrives", () => {
    const listener = vi.fn();
    window.addEventListener("cowok:specs-updated", listener);
    try {
      handleSingleWorkbenchUiEvent({
        kind: "SPECS_UPDATED",
        projectId: "11111111-1111-4111-8111-111111111111",
        brandStudio: {} as never,
      });
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("cowok:specs-updated", listener);
    }
  });

  it("shows synthesized preview banner when revision === 0 and saves to v1 cleanly", async () => {
    const projectId = "11111111-1111-4111-8111-111111111111";
    const putSpy = vi.spyOn(cognitiveStudioApi, "putHiddenSpec").mockResolvedValue({
      ok: true,
      requestId: "req-save",
      data: {
        specKey: "01_PRODUCT_BRIEF",
        title: "PROJECT_CONTEXT",
        revision: 1,
        contentSha256: "sha1",
        contentMarkdown: "# 01 · Product Brief\nAuto-synthesized preview.",
        updatedAt: 2000,
      },
    });

    const onSpecsUpdated = vi.fn();
    render(
      <SessionOverviewDetailPane
        projectId={projectId}
        item={{
          kind: "tier1",
          canonicalKey: "PROJECT_CONTEXT",
          legacyKey: "01_PRODUCT_BRIEF",
          filename: "PROJECT_CONTEXT.md",
        }}
        specs={[
          {
            specKey: "01_PRODUCT_BRIEF",
            title: "PROJECT_CONTEXT",
            revision: 0,
            contentSha256: "sha0",
            contentMarkdown: "# 01 · Product Brief\nAuto-synthesized preview.",
            updatedAt: 1000,
          },
        ]}
        isNarrowViewport={false}
        onBack={vi.fn()}
        onClosePanel={vi.fn()}
        onSpecsUpdated={onSpecsUpdated}
      />
    );

    const banner = screen.getByTestId("spec-synthesized-preview-banner");
    expect(banner.textContent).toContain("chưa lưu thành Spec chính thức");
    fireEvent.click(screen.getByTestId("spec-save-as-v1-btn"));

    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId,
          specKey: "01_PRODUCT_BRIEF",
          expectedRevision: 0,
        })
      );
      expect(onSpecsUpdated).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByTestId("spec-synthesized-preview-banner")).toBeNull();
  });

  it("humanizes cowok_export_and_specs and cowok_discover in live bot-fleet activity stream", () => {
    const s1 = reduceBotFleetStreamEvent(
      { active: true, startedAtMs: 1, focusText: "", activatedSkills: [], steps: [], streamingText: "" },
      {
        projectId: "p1",
        eventType: "step.tool_start",
        executionId: "ex-1",
        sessionId: "s-1",
        toolName: "cowok_export_and_specs",
        focus: "Đang chạy cowok_export_and_specs...",
        timestampMs: 2,
      }
    );
    expect(s1.focusText).toBe("Đang lưu & đồng bộ đặc tả dự án...");

    const s2 = reduceBotFleetStreamEvent(s1, {
      projectId: "p1",
      eventType: "step.tool_start",
      executionId: "ex-1",
      sessionId: "s-1",
      toolName: "cowok_discover",
      focus: "Đang chạy cowok_discover...",
      timestampMs: 3,
    });
    expect(s2.focusText).toBe("Đang tra cứu công cụ & kỹ năng thiết kế...");
  });
});
