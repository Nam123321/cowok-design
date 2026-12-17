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

  it("never leaks raw JSON from step.tool_end ev.summary into step.summary", () => {
    const started = reduceBotFleetStreamEvent(
      { active: true, startedAtMs: 1, focusText: "", activatedSkills: [], steps: [], streamingText: "" },
      {
        projectId: "p1",
        eventType: "step.tool_start",
        executionId: "ex-json",
        sessionId: "s-1",
        toolName: "cowok_project_context",
        summary: "Đang đọc ngữ cảnh dự án...",
        timestampMs: 2,
      }
    );
    const ended = reduceBotFleetStreamEvent(started, {
      projectId: "p1",
      eventType: "step.tool_end",
      executionId: "ex-json",
      sessionId: "s-1",
      toolName: "cowok_project_context",
      summary: '{"resolvedProject":{"id":"1"}}',
      durationMs: 12,
      timestampMs: 14,
    });
    expect(ended.steps).toHaveLength(1);
    expect(ended.steps[0]?.summary).toBe("Đang đọc ngữ cảnh dự án...");
    expect(ended.steps[0]?.summary).not.toContain("resolvedProject");

    const orphanEnd = reduceBotFleetStreamEvent(
      { active: true, startedAtMs: 1, focusText: "", activatedSkills: [], steps: [], streamingText: "" },
      {
        projectId: "p1",
        eventType: "step.tool_end",
        executionId: "ex-json-2",
        sessionId: "s-1",
        toolName: "cowok_write_spec",
        summary: '{"resolvedProject":{"id":"1"}}',
        timestampMs: 20,
      }
    );
    expect(orphanEnd.steps).toHaveLength(1);
    expect(orphanEnd.steps[0]?.summary).toBe("Đang ghi đặc tả dự án...");
    expect(orphanEnd.steps[0]?.summary).not.toContain("{");
  });

  it("guards rapid same-tick double-click on spec-save-as-v1-btn so putHiddenSpec runs strictly once", async () => {
    const projectId = "11111111-1111-4111-8111-111111111111";
    let resolveSave!: (val: Awaited<ReturnType<typeof cognitiveStudioApi.putHiddenSpec>>) => void;
    const putSpy = vi.spyOn(cognitiveStudioApi, "putHiddenSpec").mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        })
    );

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
        onSpecsUpdated={vi.fn()}
      />
    );

    const saveV1Btn = screen.getByTestId("spec-save-as-v1-btn");
    fireEvent.click(saveV1Btn);
    fireEvent.click(saveV1Btn);
    expect(putSpy).toHaveBeenCalledTimes(1);

    resolveSave({
      ok: true,
      requestId: "req-once",
      data: {
        specKey: "01_PRODUCT_BRIEF",
        title: "PROJECT_CONTEXT",
        revision: 1,
        contentSha256: "sha1",
        contentMarkdown: "# 01 · Product Brief\nAuto-synthesized preview.",
        updatedAt: 2000,
      },
    });

    await waitFor(() => {
      expect(screen.queryByTestId("spec-synthesized-preview-banner")).toBeNull();
    });
    expect(putSpy).toHaveBeenCalledTimes(1);
  });

  it("preserves dirty draft when background initialMarkdown updates on the same spec", () => {
    const projectId = "11111111-1111-4111-8111-111111111111";
    const item = {
      kind: "tier1" as const,
      canonicalKey: "PROJECT_CONTEXT",
      legacyKey: "01_PRODUCT_BRIEF",
      filename: "PROJECT_CONTEXT.md",
    };

    const { rerender } = render(
      <SessionOverviewDetailPane
        projectId={projectId}
        item={item}
        specs={[
          {
            specKey: "01_PRODUCT_BRIEF",
            title: "PROJECT_CONTEXT",
            revision: 1,
            contentSha256: "sha1",
            contentMarkdown: "# Initial Server Content",
            updatedAt: 1000,
          },
        ]}
        isNarrowViewport={false}
        onBack={vi.fn()}
        onClosePanel={vi.fn()}
        onSpecsUpdated={vi.fn()}
      />
    );

    fireEvent.click(screen.getByTestId("overview-detail-mode-edit"));
    const editor = screen.getByTestId("hidden-spec-markdown-editor") as HTMLTextAreaElement;
    fireEvent.change(editor, { target: { value: "# User Unsaved Draft" } });
    expect(editor.value).toBe("# User Unsaved Draft");

    rerender(
      <SessionOverviewDetailPane
        projectId={projectId}
        item={item}
        specs={[
          {
            specKey: "01_PRODUCT_BRIEF",
            title: "PROJECT_CONTEXT",
            revision: 2,
            contentSha256: "sha2",
            contentMarkdown: "# Background Updated Content",
            updatedAt: 2000,
          },
        ]}
        isNarrowViewport={false}
        onBack={vi.fn()}
        onClosePanel={vi.fn()}
        onSpecsUpdated={vi.fn()}
      />
    );

    expect((screen.getByTestId("hidden-spec-markdown-editor") as HTMLTextAreaElement).value).toBe("# User Unsaved Draft");
  });

  it("renders reload-hidden-spec-btn conflict banner on 409 STALE_MAPPING and reloads cleanly", async () => {
    const projectId = "11111111-1111-4111-8111-111111111111";
    const err409 = Object.assign(new Error("STALE_MAPPING"), {
      status: 409,
      details: { expectedRevision: 1, currentRevision: 2 },
    });
    vi.spyOn(cognitiveStudioApi, "putHiddenSpec").mockRejectedValue(err409);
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
            revision: 1,
            contentSha256: "sha1",
            contentMarkdown: "# Server v1",
            updatedAt: 1000,
          },
        ]}
        isNarrowViewport={false}
        onBack={vi.fn()}
        onClosePanel={vi.fn()}
        onSpecsUpdated={onSpecsUpdated}
      />
    );

    fireEvent.click(screen.getByTestId("overview-detail-mode-edit"));
    fireEvent.change(screen.getByTestId("hidden-spec-markdown-editor"), { target: { value: "# Local edit" } });
    fireEvent.click(screen.getByTestId("save-hidden-spec-btn"));

    const conflictBanner = await screen.findByTestId("hidden-spec-occ-conflict-banner");
    expect(conflictBanner.textContent).toContain("STALE_MAPPING (rev 1 vs 2)");
    const reloadBtn = screen.getByTestId("reload-hidden-spec-btn");
    fireEvent.click(reloadBtn);

    expect(onSpecsUpdated).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("hidden-spec-occ-conflict-banner")).toBeNull();
    expect((screen.getByTestId("hidden-spec-markdown-editor") as HTMLTextAreaElement).value).toBe("# Server v1");
  });
});
