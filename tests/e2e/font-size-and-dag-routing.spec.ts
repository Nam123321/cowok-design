import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const QA_SCREENSHOT_DIR = path.join(os.tmpdir(), "cowok-font-size-scroll-qa");

async function assertFullLayoutContainmentAndScroll(page: Page, expectedFontSize: string) {
  const metrics = await page.evaluate(() => {
    const shell = document.querySelector(".workbench-shell") as HTMLElement | null;
    const topNav = document.querySelector('[data-testid="workbench-top-nav"], .workbench-top-nav') as HTMLElement | null;
    const sidebar = document.querySelector(".workbench-main-sidebar") as HTMLElement | null;
    const composer = document.querySelector('[data-testid="chat-composer-wrapper"]') as HTMLElement | null;
    const stream = document.querySelector('[data-testid="chat-message-stream"]') as HTMLElement | null;
    return {
      fontSizeAttr: document.documentElement.dataset.fontSize,
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
      scrollH: document.documentElement.scrollHeight,
      innerH: window.innerHeight,
      shellScrollTop: shell?.scrollTop ?? -1,
      topNavTop: topNav?.getBoundingClientRect().top ?? -1,
      sidebarTop: sidebar?.getBoundingClientRect().top ?? -1,
      sidebarBottom: sidebar?.getBoundingClientRect().bottom ?? -1,
      composerTop: composer?.getBoundingClientRect().top ?? -1,
      composerBottom: composer?.getBoundingClientRect().bottom ?? -1,
      streamScrollH: stream?.scrollHeight ?? 0,
      streamClientH: stream?.clientHeight ?? 0,
    };
  });

  expect(metrics.fontSizeAttr).toBe(expectedFontSize);
  expect(metrics.scrollW).toBeLessThanOrEqual(metrics.innerW + 1);
  expect(metrics.scrollH).toBeLessThanOrEqual(metrics.innerH + 1);
  expect(metrics.shellScrollTop).toBe(0);
  expect(metrics.topNavTop).toBeGreaterThanOrEqual(0);
  expect(metrics.topNavTop).toBeLessThanOrEqual(2);
  expect(Math.abs(metrics.sidebarBottom - metrics.innerH)).toBeLessThanOrEqual(3);
  expect(metrics.composerTop).toBeGreaterThan(metrics.sidebarTop);
  expect(metrics.composerBottom).toBeLessThanOrEqual(metrics.innerH + 2);
  expect(metrics.streamScrollH).toBeGreaterThan(metrics.streamClientH + 200);
}

test.describe("Font-Size Scaling Containment & Hybrid DAG Edge Style + 4 Ports", () => {
  test("verifies full-height layout, real wheel scrolling across 12px–15px font sizes, 4 node ports, and Settings roundtrip", async ({
    page,
  }) => {
    fs.mkdirSync(QA_SCREENSHOT_DIR, { recursive: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    const targetPort = process.env.TARGET_PORT || "4173";
    await page.goto(`http://127.0.0.1:${targetPort}/`, { waitUntil: "networkidle" });

    // 1. Seed session auth + 25 long messages in active conversation so chat stream genuinely overflows
    const seeded = await page.evaluate(async () => {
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
          slug: `fontsize-qa-${Date.now()}`,
          name: "FontSize Scroll QA",
          product_brief: "Verify 12px-15px layout containment and long chat scrolling",
        }),
      });
      const proj = (await projRes.json()) as { id: string };
      const sessRes = await fetch(`/api/projects/${proj.id}/sessions`, {
        method: "POST",
        headers,
        body: JSON.stringify({ title: "Long Scroll Chat", entryKind: "fe-dag" }),
      });
      const sess = (await sessRes.json()) as { id: string };

      for (let i = 1; i <= 20; i += 1) {
        const msgRes = await fetch(`/api/chat-sessions/${sess.id}/messages`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            role: i % 2 === 1 ? "user" : "assistant",
            projectId: proj.id,
            proseMarkdown: `Turn ${i}: Kiểm tra bố cục toàn khung khi thay đổi cỡ chữ từ 12px đến 15px, đảm bảo sidebar trái full chiều cao, top nav cố định ở mép trên và khung trò chuyện cuộn lên xuống mượt mà.\n\n- Mục kiểm thử ${i}.1\n- Mục kiểm thử ${i}.2`,
          }),
        });
        if (!msgRes.ok) {
          throw new Error(`POST message ${i} failed: ${msgRes.status} ${await msgRes.text()}`);
        }
      }
      return { projectId: proj.id, sessionId: sess.id };
    });

    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator('.workbench-shell[data-flow-hydrated="true"]')).toBeVisible({ timeout: 15000 });
    await page.getByTestId(`project-row-${seeded.projectId}`).getByText("Long Scroll Chat").click();
    await expect(page.getByText("Turn 20:")).toBeVisible({ timeout: 10000 });

    // 2. Switch font size to 15px via real Settings UI
    await page.getByTestId("sidebar-footer-settings-btn").click();
    await page.getByTestId("settings-nav-general").click();
    await page.getByTestId("settings-subtab-appearance").click();
    await page.getByTestId("settings-fontsize-15px").click();
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(QA_SCREENSHOT_DIR, "03-settings-15px.png") });
    await page.getByTestId("settings-back-to-workbench-btn").click();
    await expect(page.locator('.workbench-shell[data-flow-hydrated="true"]')).toBeVisible({ timeout: 10000 });

    // Verify 15px containment & real mouse-wheel scrolling up and down
    await assertFullLayoutContainmentAndScroll(page, "15px");
    const streamBox = await page.getByTestId("chat-message-stream").boundingBox();
    expect(streamBox).not.toBeNull();
    await page.mouse.move(streamBox!.x + streamBox!.width / 2, streamBox!.y + streamBox!.height / 2);
    await page.mouse.wheel(0, -600);
    await page.waitForTimeout(250);
    const afterWheelUp = await page.getByTestId("chat-message-stream").evaluate((el) => el.scrollTop);
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(250);
    const afterWheelDown = await page.getByTestId("chat-message-stream").evaluate((el) => el.scrollTop);
    expect(afterWheelDown).toBeGreaterThan(afterWheelUp);
    await page.screenshot({ path: path.join(QA_SCREENSHOT_DIR, "01-workbench-15px-long-chat.png") });

    // 3. Verify 14px & compact viewport + 12px containment & real wheel scrolling
    await page.getByTestId("sidebar-footer-settings-btn").click();
    await page.getByTestId("settings-nav-general").click();
    await page.getByTestId("settings-subtab-appearance").click();
    await page.getByTestId("settings-fontsize-14px").click();
    await page.getByTestId("settings-back-to-workbench-btn").click();
    await expect(page.locator('.workbench-shell[data-flow-hydrated="true"]')).toBeVisible({ timeout: 10000 });
    await assertFullLayoutContainmentAndScroll(page, "14px");

    await page.setViewportSize({ width: 1024, height: 680 });
    await page.getByTestId("sidebar-footer-settings-btn").click();
    await page.getByTestId("settings-nav-general").click();
    await page.getByTestId("settings-subtab-appearance").click();
    await page.getByTestId("settings-fontsize-12px").click();
    await page.getByTestId("settings-back-to-workbench-btn").click();
    await expect(page.locator('.workbench-shell[data-flow-hydrated="true"]')).toBeVisible({ timeout: 10000 });
    await assertFullLayoutContainmentAndScroll(page, "12px");
    const compactStreamBox = await page.getByTestId("chat-message-stream").boundingBox();
    expect(compactStreamBox).not.toBeNull();
    await page.mouse.move(compactStreamBox!.x + compactStreamBox!.width / 2, compactStreamBox!.y + compactStreamBox!.height / 2);
    await page.mouse.wheel(0, -500);
    await page.waitForTimeout(200);
    const compactUp = await page.getByTestId("chat-message-stream").evaluate((el) => el.scrollTop);
    await page.mouse.wheel(0, 350);
    await page.waitForTimeout(200);
    const compactDown = await page.getByTestId("chat-message-stream").evaluate((el) => el.scrollTop);
    expect(compactDown).toBeGreaterThan(compactUp);
    await page.screenshot({ path: path.join(QA_SCREENSHOT_DIR, "02-workbench-12px-compact.png") });

    // 4. Verify 4 node ports + Hybrid edge style switcher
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
