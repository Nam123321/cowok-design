// @vitest-environment jsdom
// @story 04.1
// @implements AC-03 (Project slug collision auto-retry & localized conflict message)
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiHarnessDaemon } from "../../src/api/harness-daemon";
import { useProjectCreationActions } from "../../src/pages/workbench/hooks/useWorkbenchProjectCreation";

function createDeps() {
  const showToast = vi.fn();
  const setProjects = vi.fn();
  const setSessions = vi.fn();
  const setActiveProjectId = vi.fn();
  const setActiveSessionIdState = vi.fn();
  const t = vi.fn((key: string, fallback: string) => `${key}::${fallback}`);

  return {
    deps: {
      justNowText: "just now",
      sessionsRef: { current: [] },
      activeSessionIdRef: { current: "" },
      activeProjectIdRef: { current: "" },
      setProjects,
      setSessions,
      setActiveProjectId,
      setActiveSessionIdState,
      showToast,
      t,
    },
    showToast,
    setProjects,
  };
}

describe("useProjectCreationActions slug collision handling", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("retries once with a unique slug suffix when createProject fails with UNIQUE_CONSTRAINT on projects.slug", async () => {
    const createProjectSpy = vi
      .spyOn(apiHarnessDaemon, "createProject")
      .mockRejectedValueOnce(
        new Error("Validation failed: UNIQUE_CONSTRAINT [create_project_isolated_tx]: UNIQUE constraint failed: projects.slug")
      )
      .mockResolvedValueOnce({
        id: "proj-retry-1",
        slug: "finpulse-retry",
        name: "FinPulse",
        workspace_root: null,
        product_brief: "",
        provenance: "scratch",
        created_at: Date.now(),
        updated_at: Date.now(),
      });
    vi.spyOn(apiHarnessDaemon, "createSession").mockResolvedValue({
      id: "sess-retry-1",
      projectId: "proj-retry-1",
      tenantId: "local-default",
      title: "Session 1",
      entryKind: "fe-dag",
      activeMode: "warm",
      pinned: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    } as never);

    const { deps, showToast } = createDeps();
    const { result } = renderHook(() => useProjectCreationActions(deps));

    result.current.handleCreateNewProject("FinPulse", "Initial session", "scratch");

    await waitFor(() => {
      expect(createProjectSpy).toHaveBeenCalledTimes(2);
    });
    const firstSlug = createProjectSpy.mock.calls[0]?.[0]?.slug;
    const secondSlug = createProjectSpy.mock.calls[1]?.[0]?.slug;
    expect(firstSlug).toBe("finpulse");
    expect(secondSlug).toMatch(/^finpulse-[a-z0-9]+$/);
    expect(secondSlug).not.toBe(firstSlug);
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "success" })
      );
    });
  });

  it("shows localized workbench.projectSlugConflict message when retry also collides", async () => {
    const createProjectSpy = vi
      .spyOn(apiHarnessDaemon, "createProject")
      .mockRejectedValue(
        new Error("Validation failed: UNIQUE_CONSTRAINT [create_project_isolated_tx]: UNIQUE constraint failed: projects.slug")
      );

    const { deps, showToast } = createDeps();
    const { result } = renderHook(() => useProjectCreationActions(deps));

    result.current.handleCreateNewProject("FinPulse", "Initial session", "scratch");

    await waitFor(() => {
      expect(createProjectSpy).toHaveBeenCalledTimes(2);
      expect(showToast).toHaveBeenCalledWith({
        kind: "danger",
        message: expect.stringContaining("workbench.projectSlugConflict::"),
      });
    });
    const toastMsg = showToast.mock.calls[0]?.[0]?.message ?? "";
    expect(toastMsg).not.toContain("UNIQUE constraint failed");
  });
});
