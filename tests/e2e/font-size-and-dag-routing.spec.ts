import { test, expect } from "@playwright/test";

test.describe("Font-Size Scaling Containment & Hybrid DAG Edge Style + 4 Ports", () => {
  test("keeps WorkbenchShell inside viewport at 15px font size and renders 4 node ports + edge-style switcher", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const targetPort = process.env.TARGET_PORT || "4173";
    await page.goto(`http://127.0.0.1:${targetPort}/`, { waitUntil: "networkidle" });

    await page.evaluate(async () => {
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
      if (auth.sessionToken) {
        await fetch("/api/agent-settings", {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            "X-Cowok-Session-Token": auth.sessionToken,
          },
          body: JSON.stringify({
            providerId: "cowok-swarm",
            modelId: "cowok-swarm",
            vaultMode: "vault_0600",
            permissionMode: "auto_sandbox",
            onboardingDone: true,
          }),
        });
      }
      localStorage.setItem("cowok_pref_font_size", "15px");
      document.documentElement.setAttribute("data-font-size", "15px");
      document.documentElement.style.setProperty("--app-font-size", "15px");
    });

    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator('.workbench-shell[data-flow-hydrated="true"]')).toBeVisible({ timeout: 15000 });
    await page.evaluate(() => {
      document.documentElement.setAttribute("data-font-size", "15px");
      document.documentElement.style.setProperty("--app-font-size", "15px");
    });

    // 1. Assert zero horizontal/vertical overflow when scaled up to 15px (1.154 zoom)
    const layoutMetrics = await page.evaluate(() => {
      const shell = document.querySelector(".workbench-shell");
      const rect = shell?.getBoundingClientRect();
      return {
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
        scrollH: document.documentElement.scrollHeight,
        innerH: window.innerHeight,
        left: rect?.left ?? -1,
        right: rect?.right ?? -1,
        bottom: rect?.bottom ?? -1,
      };
    });
    expect(layoutMetrics.scrollW).toBeLessThanOrEqual(layoutMetrics.innerW + 1);
    expect(layoutMetrics.scrollH).toBeLessThanOrEqual(layoutMetrics.innerH + 1);
    expect(layoutMetrics.left).toBeGreaterThanOrEqual(0);
    expect(layoutMetrics.right).toBeLessThanOrEqual(layoutMetrics.innerW + 1);
    expect(layoutMetrics.bottom).toBeLessThanOrEqual(layoutMetrics.innerH + 1);

    // 2. Ensure at least one DAG node exists and verify all 4 ports + Hybrid edge style switcher
    if ((await page.locator(".dag-node-card").count()) === 0) {
      await page.getByRole("button", { name: /Thêm Node mới|Add New Node/i }).first().click();
      await expect(page.locator(".dag-node-card").first()).toBeVisible({ timeout: 10000 });
    }
    const firstNode = page.locator(".dag-node-card").first();
    await expect(firstNode.locator(".port-in")).toBeAttached();
    await expect(firstNode.locator(".port-top")).toBeAttached();
    await expect(firstNode.locator(".port-out-main")).toBeAttached();
    await expect(firstNode.locator(".port-out-branch")).toBeAttached();

    const styleBtn = page.getByTestId("dag-edge-style-btn");
    await expect(styleBtn).toBeVisible();
    await styleBtn.click();
    await expect(page.getByTestId("dag-edge-style-menu")).toBeVisible();
    await page.getByTestId("dag-edge-style-option-chamfer45").click();
    await expect(page.getByTestId("dag-edge-style-menu")).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem("cowok-dag-edge-style"))).toBe("chamfer45");
  });
});
