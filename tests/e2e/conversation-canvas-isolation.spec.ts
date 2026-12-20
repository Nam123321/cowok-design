import { test, expect } from "@playwright/test";

test.describe("Per-Conversation Canvas Isolation", () => {
  test("creates Session A artifacts, verifies Session B & standalone New Conversation start clean, and restores Session A on switch back", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const targetPort = process.env.TARGET_PORT || "4173";
    await page.goto(`http://127.0.0.1:${targetPort}/`, { waitUntil: "networkidle" });

    const ctx = await page.evaluate(async () => {
      const bootCap = document.querySelector('meta[name="cowok-boot-cap"]')?.getAttribute("content")?.trim() || "";
      const authRes = await fetch("/api/auth/local-session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(bootCap ? { "X-Cowok-Boot-Cap": bootCap } : {}),
        },
        body: JSON.stringify({ role: "editor" }),
      });
      const auth = (await authRes.json()) as { sessionToken?: string };
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...(auth.sessionToken ? { "X-Cowok-Session-Token": auth.sessionToken } : {}),
      };

      await fetch("/api/agent-settings", {
        method: "PUT",
        headers,
        body: JSON.stringify({
          providerId: "cowok-swarm",
          modelId: "cowok-swarm",
          vaultMode: "vault_0600",
          permissionMode: "auto_sandbox",
          onboardingDone: true,
        }),
      });

      const projRes = await fetch("/api/projects", {
        method: "POST",
        headers,
        body: JSON.stringify({
          slug: `iso-proj-${Date.now()}`,
          name: "Isolation Project",
          product_brief: "Per-conversation isolation E2E",
        }),
      });
      const proj = (await projRes.json()) as { id: string };

      const s1Res = await fetch(`/api/projects/${proj.id}/sessions`, {
        method: "POST",
        headers,
        body: JSON.stringify({ title: "Session A", entryKind: "fe-dag" }),
      });
      const s1 = (await s1Res.json()) as { id: string };

      await fetch(`/api/projects/${proj.id}/flow/deploy-draft`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          draftId: crypto.randomUUID(),
          portalKey: "default",
          sessionId: s1.id,
          expectedGraphVersion: 1,
          createdNodes: [
            {
              screenKey: "sess-a-screen",
              title: "Session A Exclusive Screen",
              nodeType: "screen",
              routePath: "/sess-a",
              posX: 120,
              posY: 90,
            },
          ],
        }),
      });

      await fetch(`/api/projects/${proj.id}/workspace-tabs?sessionId=${encodeURIComponent(s1.id)}`, {
        method: "PUT",
        headers,
        body: JSON.stringify({
          tabs: [
            { id: "tab-userflow", title: "app-flow.html", iconName: "globe", format: "dag", filePath: "src/pages/app-flow.html", isClosable: true },
            { id: "tab-spec-a", title: "SPEC-A.md", iconName: "wiki", format: "md", filePath: "SPEC-A.md", isClosable: true },
          ],
          activeTabId: "tab-userflow",
        }),
      });

      return { projectId: proj.id, sessionAId: s1.id };
    });

    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator('.workbench-shell[data-flow-hydrated="true"]')).toBeVisible({ timeout: 15000 });

    const projectGroup = page.getByTestId(`project-row-${ctx.projectId}`);
    await expect(projectGroup).toBeVisible({ timeout: 10000 });
    await projectGroup.getByText("Session A").click();

    await expect(page.locator(".dag-node-card")).toHaveCount(1, { timeout: 10000 });
    await expect(page.locator(".dag-node-card").first()).toContainText("Session A Exclusive Screen");
    await expect(page.getByTestId("canvas-tab-tab-spec-a")).toBeVisible();

    // Create Session B in the same project via quick-add button
    await projectGroup.hover();
    await page.getByTestId(`project-quick-add-btn-${ctx.projectId}`).click();
    await page.getByTestId("quick-popup-entry-fe-dag").click();

    await expect(page.locator('.workbench-shell[data-flow-hydrated="true"]')).toBeVisible({ timeout: 10000 });
    await expect(page.locator(".dag-node-card")).toHaveCount(0, { timeout: 10000 });
    await expect(page.getByTestId("canvas-tab-tab-spec-a")).toHaveCount(0);
    await expect(page.getByTestId("canvas-tab-tab-userflow")).toBeVisible();

    // Switch back to Session A and verify node + SPEC-A.md tab restore
    await projectGroup.getByText("Session A").click();
    await expect(page.locator(".dag-node-card")).toHaveCount(1, { timeout: 10000 });
    await expect(page.locator(".dag-node-card").first()).toContainText("Session A Exclusive Screen");
    await expect(page.getByTestId("canvas-tab-tab-spec-a")).toBeVisible();

    // Create Standalone New Conversation -> clean empty canvas
    await page.locator(".btn-new-conversation").click();
    await page.getByTestId("tab-standalone-btn").click();
    await page.locator('form button[type="submit"]').click();

    await expect(page.locator(".dag-node-card")).toHaveCount(0, { timeout: 10000 });
    await expect(page.getByTestId("canvas-tab-tab-spec-a")).toHaveCount(0);
    await expect(page.getByTestId("canvas-tab-tab-userflow")).toBeVisible();
  });
});
