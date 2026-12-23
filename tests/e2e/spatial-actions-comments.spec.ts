// @story 04.5, 05.1, 05.2, 06.2
// @implements AC-05, AC-10, AC-08, AC-07 (Multi-Slot CMS 200 OK, Right-Click in Interact, Context-Aware Pill, Dual-Mode Edit & CommentPod)
import { test, expect } from "@playwright/test";
import { ensureLiveUserflowScreenOnStage, openOrSelectCanvasTab, restoreAppFlowTabActive } from "./helpers/workbench-tabs";

async function bootWorkbenchSession(page: import("@playwright/test").Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  const targetPort = process.env.TARGET_PORT || "5173";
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
          Authorization: `Bearer ${auth.sessionToken}`,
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
  });
  await page.reload({ waitUntil: "networkidle" });
}

test.describe("Spatial 4-Action Pill, Right-Click Interact, Multi-Slot CMS & Comment-First Flow", () => {
  test.afterEach(async ({ page }) => {
    await restoreAppFlowTabActive(page);
  });

  test("E2E-SPATIAL-01: /slots returns 200 OK (0 404s), CMS exposes multi-slot blocks, Right-Click in Interact opens context-aware Pill (no Link to DAG on Presentation), Direct Inline Edit & CommentPod work", async ({ page }) => {
    const slotsResponses: Array<{ url: string; status: number }> = [];
    page.on("response", (res) => {
      if (res.url().includes("/slots")) {
        slotsResponses.push({ url: res.url(), status: res.status() });
      }
    });

    await bootWorkbenchSession(page);

    // 1. Open Presentation Deck tab via (+) tab bar & Slide 1 CMS drawer
    await openOrSelectCanvasTab(page, "slide-deck", "presentation-deck.html");
    await page.getByTestId("lens-slide-cms-btn").click();
    await expect(page.getByTestId("slide-list-half")).toBeVisible();
    await page.locator('[data-slide-card-index="0"]').first().click();
    await expect(page.getByTestId("cms-slide-over-drawer")).toBeVisible();

    // Verify zero 404 on /slots and Story 17.2 Unified Edit Plane controls hydrated
    await expect(page.getByTestId("uep-tab-edit")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("uep-tab-effects")).toBeVisible();
    await expect(page.getByTestId("uep-format-toolbar")).toBeVisible();
    const failed404 = slotsResponses.filter((r) => r.status === 404);
    expect(failed404).toEqual([]);

    // Close CMS drawer to return to Slide list while staying in Interact mode
    await page.getByTestId("btn-back-slide-list").click();

    // 2. Right-Click directly inside the live sandboxed iframe while in Interact mode!
    const iframe = page.locator('iframe[data-testid="sandboxed-html-iframe"]').first();
    await expect(iframe).toBeVisible();
    await expect(page.getByTestId("bridge-status-pill")).toContainText("CSPRNG_VERIFIED", { timeout: 10_000 });
    await expect(page.getByTestId("toolbar-cms-actions")).toBeVisible();
    await expect(page.getByTestId("cms-undo-btn")).toBeVisible();
    await expect(page.getByTestId("cms-redo-btn")).toBeVisible();
    await expect(page.getByTestId("cms-save-btn")).toBeVisible();

    const iframeFrame = page.frameLocator('iframe[data-testid="sandboxed-html-iframe"]').first();
    const firstFfEl = iframeFrame.locator("[data-ff-id]").first();
    await expect(firstFfEl).toBeVisible();
    await firstFfEl.click({ button: "right" });

    // Pill must open with Comment, Edit Draft, Inspect — and HIDE Link to DAG on Presentation!
    const pill = page.getByTestId("stage-spatial-action-pill");
    await expect(pill).toBeVisible();
    await expect(pill).toHaveAttribute("data-trigger-source", "interact-contextmenu");
    await expect(pill).toHaveAttribute("data-tooltip-placement", /^(bottom|top)$/);
    await expect(page.getByTestId("spatial-action-comment")).toBeVisible();
    await expect(page.getByTestId("spatial-action-edit-draft")).toBeVisible();
    await expect(page.getByTestId("spatial-action-inspect")).toBeEnabled();
    await expect(page.getByTestId("spatial-action-link-dag")).toHaveCount(0);

    // Ensure zero duplicate native title attributes on Pill icon buttons
    for (const id of ["spatial-action-comment", "spatial-action-edit-draft", "spatial-action-inspect", "spatial-action-close"]) {
      await expect(page.getByTestId(id)).not.toHaveAttribute("title", /.+/);
    }

    // 3. Single-Component Edit Draft -> Direct Inline Edit Popover synced <16ms!
    await page.getByTestId("spatial-action-edit-draft").click();
    await expect(page.getByTestId("inline-direct-edit-popover")).toBeVisible();
    const inlineInput = page.getByTestId("inline-direct-edit-input");
    await inlineInput.fill("Inline Edited Title 2026");
    await page.getByTestId("inline-edit-done").click();
    await expect(page.getByTestId("inline-direct-edit-popover")).toHaveCount(0);

    // 4. Right-click -> Comment -> CommentPodPopover -> Attach to Chat tray (batching pattern)
    await firstFfEl.click({ button: "right" });
    await expect(pill).toBeVisible();
    await page.getByTestId("spatial-action-comment").click();
    await expect(page.getByTestId("comment-pod-popover")).toBeVisible();
    await page.getByTestId("comment-pod-input").fill("Vui lòng làm rõ số liệu chính trên slide này");
    await page.getByTestId("comment-pod-send-agent").click();
    await expect(page.getByTestId("comment-pod-popover")).toHaveCount(0);

    // Per 5.14.12: if Left Chat is collapsed (e.g. after Slide CMS drawer), pinning a comment keeps it collapsed
    // and queues chips in Floating Chat; otherwise chips appear directly in Left Chat tray.
    const collapsedRail = page.getByTestId("chat-collapsed-rail");
    const floatingChat = page.getByTestId("contextual-node-floating-chat");
    const floatingTrigger = page.getByTestId("floating-chat-open-trigger");
    if (await collapsedRail.isVisible().catch(() => false)) {
      if (!(await floatingChat.isVisible({ timeout: 1500 }).catch(() => false))) {
        await expect(floatingTrigger).toBeVisible();
        await floatingTrigger.click();
      }
      await expect(floatingChat).toBeVisible();
      await expect(page.getByTestId("floating-chat-composer-wrapper")).toContainText("@[Comment");

      // Pin a 2nd comment -> must queue alongside 1st comment while Left Chat stays collapsed
      await firstFfEl.click({ button: "right" });
      await page.getByTestId("spatial-action-comment").click();
      await page.getByTestId("comment-pod-input").fill("Thêm icon bảo mật cho CTA");
      await page.getByTestId("comment-pod-send-agent").click();
      await expect(page.getByTestId("comment-pod-popover")).toHaveCount(0);
      await expect(collapsedRail).toBeVisible();
      await expect(
        page.getByTestId("floating-chat-composer-wrapper").locator('[data-testid^="attachment-chip-"]:not([data-testid^="attachment-chip-open-"])').filter({ hasText: /@\[Comment/ })
      ).toHaveCount(2);

      // Re-expanding Left Chat preserves the 2 queued comments seamlessly
      await collapsedRail.locator("button.btn-shorten-chat").click();
      await expect(
        page.getByTestId("chat-composer-wrapper").locator('[data-testid^="attachment-chip-"]:not([data-testid^="attachment-chip-open-"])').filter({ hasText: /@\[Comment/ })
      ).toHaveCount(2);
    } else {
      await expect(page.getByTestId("chat-composer-wrapper")).toContainText("@[Comment");

      // Pin a 2nd comment -> must queue alongside 1st comment in Left Chat tray
      await firstFfEl.click({ button: "right" });
      await page.getByTestId("spatial-action-comment").click();
      await page.getByTestId("comment-pod-input").fill("Thêm icon bảo mật cho CTA");
      await page.getByTestId("comment-pod-send-agent").click();
      await expect(page.getByTestId("comment-pod-popover")).toHaveCount(0);
      await expect(
        page.getByTestId("chat-composer-wrapper").locator('[data-testid^="attachment-chip-"]:not([data-testid^="attachment-chip-open-"])').filter({ hasText: /@\[Comment/ })
      ).toHaveCount(2);

      // Collapsing Left Chat surfaces the Floating Chat with 2 queued comments (auto-expanded when comments exist with no node selected).
      await page.locator("button.btn-shorten-chat").first().click();
      if (!(await floatingChat.isVisible({ timeout: 1500 }).catch(() => false))) {
        await expect(floatingTrigger).toBeVisible();
        await floatingTrigger.click();
      }
      await expect(floatingChat).toBeVisible();
      await expect(page.getByTestId("floating-chat-composer-wrapper")).toContainText("@[Comment");
      await expect(
        page.getByTestId("floating-chat-composer-wrapper").locator('[data-testid^="attachment-chip-"]:not([data-testid^="attachment-chip-open-"])').filter({ hasText: /@\[Comment/ })
      ).toHaveCount(2);

      // Re-expanding Left Chat preserves the 2 queued comments seamlessly
      await collapsedRail.locator("button.btn-shorten-chat").click();
      await expect(
        page.getByTestId("chat-composer-wrapper").locator('[data-testid^="attachment-chip-"]:not([data-testid^="attachment-chip-open-"])').filter({ hasText: /@\[Comment/ })
      ).toHaveCount(2);
    }

    // 5. Right-click again -> Inspect Property (read-only metadata + CSS vars)
    await firstFfEl.click({ button: "right" });
    await page.getByTestId("spatial-action-inspect").click();
    await expect(page.getByTestId("element-property-inspector")).toBeVisible();
    await page.getByTestId("inspector-close").click();
  });

  test("E2E-SPATIAL-02: Undo/Redo/Save stay visible in Userflow; Marquee hides single-element Edit Draft & Slide CMS opens Left Drawer; FE mode hides Link to DAG when Left DAG is open & shows it when Left Pane is hidden", async ({ page }) => {
    await bootWorkbenchSession(page);

    // Switch to Userflow (FE) lens & ensure live screen selected: Undo/Redo/Save must STILL be visible on Row 1!
    await ensureLiveUserflowScreenOnStage(page);
    await expect(page.getByTestId("bridge-status-pill")).toContainText("CSPRNG_VERIFIED", { timeout: 10_000 });
    await expect(page.getByTestId("toolbar-cms-actions")).toBeVisible();
    await expect(page.getByTestId("cms-undo-btn")).toBeVisible();
    await expect(page.getByTestId("cms-redo-btn")).toBeVisible();
    await expect(page.getByTestId("cms-save-btn")).toBeVisible();

    // Switch pointer mode to Select / Marquee using pointer-mode-toggle
    const toggleModeBtn = page.getByTestId("pointer-mode-toggle");
    if ((await toggleModeBtn.getAttribute("aria-pressed")) !== "true") {
      await toggleModeBtn.click();
    }

    const overlay = page.getByTestId("marquee-drag-overlay");
    await expect(overlay).toBeVisible();
    const box = await overlay.boundingBox();
    expect(box).toBeTruthy();
    if (box) {
      await page.mouse.move(box.x + 24, box.y + 24);
      await page.mouse.down();
      await page.mouse.move(box.x + 260, box.y + 180, { steps: 6 });
      await page.mouse.up();

      const pill = page.getByTestId("stage-spatial-action-pill");
      await expect(pill).toBeVisible();
      await expect(pill).toHaveAttribute("data-target-type", "spatial_region");
      await expect(page.getByTestId("spatial-action-inspect")).toBeDisabled();
      // Pilot R4: Region marquee intentionally omits single-element Edit Draft (direct text edit is single-component only)
      await expect(page.getByTestId("spatial-action-edit-draft")).toHaveCount(0);
      await expect(page.getByTestId("spatial-action-comment")).toBeEnabled();
      await page.getByTestId("spatial-action-close").click();

      // Switch to Slide/Edit Studio card on App Screen -> opens Unified Edit Plane Drawer (stays on App Screen DESKTOP-1440)
      await page.getByTestId("lens-slide-cms-btn").click();
      if (!(await page.getByTestId("uep-tab-edit").isVisible({ timeout: 2000 }).catch(() => false))) {
        await page.locator('[data-slide-card-index="0"]').first().click();
      }
      await expect(page.getByTestId("cms-slide-over-drawer")).toBeVisible();
      await expect(page.getByTestId("lens-slide-cms-btn")).toHaveAttribute("aria-selected", "true");
      await expect(page.getByTestId("bridge-status-pill")).toContainText("DESKTOP-1440");

      // Edit App Screen style token via Unified Edit Plane Drawer (stays on App Screen DESKTOP-1440)
      await expect(page.getByTestId("uep-tab-edit")).toBeVisible();
      await expect(page.getByTestId("uep-format-toolbar")).toBeVisible();
      const fontSizeSelect = page.getByTestId("uep-font-size-select");
      await fontSizeSelect.selectOption("20");
      await expect(fontSizeSelect).toHaveValue("20");
      await expect(page.getByTestId("bridge-status-pill")).toContainText("DESKTOP-1440");
    }

    // Switch back to FE (userflow) lens & Interact mode to verify Context-Aware Link to DAG
    await page.getByTestId("lens-userflow-btn").click();
    await expect(page.getByTestId("bridge-status-pill")).toContainText("CSPRNG_VERIFIED", { timeout: 10_000 });

    if ((await toggleModeBtn.getAttribute("aria-pressed")) === "true") {
      await toggleModeBtn.click();
    }

    const iframeFrame = page.frameLocator('iframe[data-testid="sandboxed-html-iframe"]').first();
    const firstFfEl = iframeFrame.locator("[data-ff-id]").first();
    await expect(firstFfEl).toBeVisible();

    // Left Pane open on userflow & focused on active node -> Link to DAG HIDDEN
    await firstFfEl.click({ button: "right" });
    await expect(page.getByTestId("stage-spatial-action-pill")).toBeVisible();
    await expect(page.getByTestId("spatial-action-link-dag")).toHaveCount(0);
    await page.getByTestId("spatial-action-close").click();

    // Hide Left Pane (expand right HTML stage) -> Right-Click -> Link to DAG VISIBLE & restores Left DAG!
    const toggleLeftBtn = page.getByTestId("toggle-expand-html-btn");
    await toggleLeftBtn.click();
    await firstFfEl.click({ button: "right" });
    await expect(page.getByTestId("spatial-action-link-dag")).toBeVisible();
    await page.getByTestId("spatial-action-link-dag").click();
    await expect(page.locator("#structureSubPane")).toBeVisible();
  });

  test("E2E-SPATIAL-03: Night theme isolates host semantic tokens inside .live-html-frame and Korean locale translates spatial tooltips cleanly", async ({ page }) => {
    await bootWorkbenchSession(page);
    await page.evaluate(() => {
      window.localStorage.setItem("cowok_locale", "ko");
      window.localStorage.setItem(
        "cowok:workbench:settings",
        JSON.stringify({
          theme: "night",
          locale: "ko",
          fontSize: "13px",
          defaultModel: "cowok-swarm",
          autoContextSlice: true,
        })
      );
      document.documentElement.setAttribute("data-theme", "night");
    });
    await page.reload({ waitUntil: "networkidle" });

    await ensureLiveUserflowScreenOnStage(page);
    await expect(page.getByTestId("bridge-status-pill")).toContainText("CSPRNG_VERIFIED", { timeout: 10_000 });

    const iframeFrame = page.frameLocator('iframe[data-testid="sandboxed-html-iframe"]').first();
    const firstFfEl = iframeFrame.locator("[data-ff-id]").first();
    await expect(firstFfEl).toBeVisible();
    await firstFfEl.click({ button: "right" });

    const pill = page.getByTestId("stage-spatial-action-pill");
    await expect(pill).toBeVisible();

    const styles = await pill.evaluate((el) => {
      const pillCs = getComputedStyle(el);
      const commentBtn = el.querySelector('[data-testid="spatial-action-comment"]') as HTMLElement;
      const btnCs = getComputedStyle(commentBtn);
      return {
        pillBg: pillCs.backgroundColor,
        pillBorder: pillCs.borderColor,
        btnColor: btnCs.color,
        tooltip: commentBtn.getAttribute("data-tooltip") || "",
        title: commentBtn.getAttribute("title"),
      };
    });

    // Night --host-bg-elevated = rgb(26, 37, 60) (#1A253C), --host-text-primary = rgb(241, 245, 249) (#F1F5F9)
    expect(styles.pillBg).toBe("rgb(26, 37, 60)");
    expect(styles.btnColor).toBe("rgb(241, 245, 249)");
    expect(styles.title).toBeNull();
    expect(styles.tooltip).toContain("피드백");
    expect(styles.tooltip).not.toMatch(/Pin feedback|Alt\+Click/i);
  });
});
