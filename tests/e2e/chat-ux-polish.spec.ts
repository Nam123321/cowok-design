import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

test.describe("Chat UX Polish R26 E2E (Items 1–7)", () => {
  test("verifies file strip above bubble, collapsible long user bubble, inline quote + list keys, zero jump, sanitized tool sync, and auto-hide dock", async ({
    page,
  }, testInfo) => {
    const qaDir = process.env.QA_DIR || testInfo.outputPath("chat-ux-polish-qa");
    fs.mkdirSync(qaDir, { recursive: true });
    await page.setViewportSize({ width: 1360, height: 860 });
    const targetPort = process.env.TARGET_PORT || "4173";
    await page.goto(`http://127.0.0.1:${targetPort}/`, { waitUntil: "networkidle" });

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
          slug: `chat-ux-qa-${Date.now()}`,
          name: "Chat UX Polish QA",
          product_brief: "Verify all 7 chat UX polish items",
        }),
      });
      const proj = (await projRes.json()) as { id: string };
      const sessRes = await fetch(`/api/projects/${proj.id}/sessions`, {
        method: "POST",
        headers,
        body: JSON.stringify({ title: "Polish UX Thread", entryKind: "fe-dag" }),
      });
      const sess = (await sessRes.json()) as { id: string };

      const longHumanPrompt = [
        "1. Giọng nói là đa ngôn ngữ, không chỉ phục vụ Việt Nam.",
        "2. Phần chất lượng và tính nhất quán cần liên kết với brand guideline, giọng đọc, nhạc nền, tiếng động, hình mở đầu và kết thúc cho toàn bộ dự án video studio.",
        "3. Chạm để sửa ngữ cảnh: ngoài thao tác gắn thẻ thì trên mỗi màn hình cho phép chọn vùng rồi bình luận hoặc quote nhanh vào khung chat để agent xử lý chính xác.",
        "4. Tách phần đính kèm file/thư mục lên phía trên bong bóng chat thay vì gộp chung thành chuỗi thô bên trong đoạn text.",
        "5. Giới hạn chiều cao mặc định của tin nhắn dài từ người dùng và thêm nút Xem thêm / Thu gọn gọn gàng.",
        "6. Loại bỏ thông tin JSON kỹ thuật thô khỏi phản hồi mặc định của Agent.",
        "7. Tự động ẩn nút nổi cuộn xuống và đánh dấu cho tới khi người dùng cuộn khung chat.",
        "8. Đảm bảo ô nhập chat mở rộng tới max-height 168px không làm nhảy giật khung chat.",
        "@[File: chatops-ai-video-studio-blueprint.md], @[File: mvp-prd-flowops-studio-v2.md]",
      ].join("\n");

      const legacyToolDumpReply = [
        "Tôi đã thực thi đồng bộ công cụ workspace cho dự án:",
        '- **cowok_project_context**: {"nodeCount":117,"projectId":"1564be97-175c-40e6-b08d-9cf606dc9d51","resolvedProject":{"brandIdentityExcerpt":"# 02"}}',
        '- **cowok_userflow_graph**: {"code":"INVALID_PORTAL_KEY","message":"Invalid portalKey"}',
        "",
        "Hãy chọn phần bạn muốn tôi triển khai tiếp theo: khung chat đa ngôn ngữ hoặc luồng dựng video.",
      ].join("\n");

      const seedTurns = [
        ...Array.from({ length: 6 }, (_, i) => ({
          role: i % 2 === 0 ? "user" : "assistant",
          proseMarkdown:
            i % 2 === 0
              ? `Yêu cầu khởi tạo ${i + 1}: Vui lòng đồng bộ ngữ cảnh và danh sách màn hình cơ bản.`
              : `Đã ghi nhận yêu cầu ${i + 1} và cập nhật bảng cấu trúc dự án cùng các thẻ thành phần thiết kế liên quan cho ứng dụng.`,
        })),
        { role: "user", proseMarkdown: longHumanPrompt },
        { role: "assistant", proseMarkdown: legacyToolDumpReply },
      ];

      for (const turn of seedTurns) {
        const msgRes = await fetch(`/api/chat-sessions/${sess.id}/messages`, {
          method: "POST",
          headers,
          body: JSON.stringify({ ...turn, projectId: proj.id }),
        });
        if (!msgRes.ok) {
          throw new Error(`POST message failed: ${msgRes.status} ${await msgRes.text()}`);
        }
      }
      return { projectId: proj.id, sessionId: sess.id };
    });

    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator('.workbench-shell[data-flow-hydrated="true"]')).toBeVisible({ timeout: 15000 });
    await page.getByTestId(`project-row-${seeded.projectId}`).getByText("Polish UX Thread").click();
    await expect(page.getByTestId("chat-human-attachments-row")).toBeVisible({ timeout: 10000 });

    // Wait briefly for initial smooth scroll animation to settle, then verify attachment strip sits strictly ABOVE human bubble
    await page.waitForTimeout(350);
    const pairBoxes = await page.evaluate(() => {
      const strip = document.querySelector('[data-testid="chat-human-attachments-row"]') as HTMLElement | null;
      const bubbles = document.querySelectorAll('[data-testid="chat-human-bubble"]');
      const longB = bubbles[bubbles.length - 1] as HTMLElement | undefined;
      if (!strip || !longB) return null;
      const sr = strip.getBoundingClientRect();
      const br = longB.getBoundingClientRect();
      return { stripBottom: sr.bottom, bubbleTop: br.top };
    });
    expect(pairBoxes).not.toBeNull();
    expect(pairBoxes!.stripBottom).toBeLessThanOrEqual(pairBoxes!.bubbleTop + 2);
    const longBubble = page.getByTestId("chat-human-bubble").last();
    await expect(longBubble).not.toContainText("@[File:");
    await expect(page.getByTestId("chat-human-attachment-chip").first()).toContainText("chatops-ai-video-studio-blueprint.md");

    // Item 5: Long user bubble starts collapsed (<= 190px body) with Xem thêm -> toggles to Thu gọn
    const toggleBtn = page.locator('[data-testid^="chat-human-expand-toggle-"]').last();
    await expect(toggleBtn).toBeVisible();
    await expect(toggleBtn).toContainText("Xem thêm");
    const bodyLocator = page.locator('[data-testid^="chat-human-bubble-body-"]').last();
    const collapsedBox = await bodyLocator.boundingBox();
    expect(collapsedBox).not.toBeNull();
    expect(collapsedBox!.height).toBeLessThanOrEqual(190);
    await toggleBtn.click();
    await expect(toggleBtn).toContainText("Thu gọn");
    const expandedBox = await bodyLocator.boundingBox();
    expect(expandedBox!.height).toBeGreaterThan(collapsedBox!.height + 40);
    await toggleBtn.click();
    await expect(toggleBtn).toContainText("Xem thêm");

    // Item 6: Raw tool JSON fallback collapsed cleanly behind toggle drawer
    const proseDrawer = page.getByTestId("chat-tech-details-card").first();
    await expect(proseDrawer).toBeVisible();
    await expect(page.getByTestId("chat-message-prose").last()).not.toContainText("INVALID_PORTAL_KEY");

    // Item 7: Ensure resting state has dock hidden after any toggle scroll settles, reveal on mouse wheel, then auto-hide again
    const stream = page.getByTestId("chat-message-stream");
    const scrollBtnIfOpen = page.getByTestId("chat-scroll-bottom-btn");
    if (await scrollBtnIfOpen.isVisible().catch(() => false)) {
      await scrollBtnIfOpen.click();
    } else {
      await stream.evaluate((el) => {
        el.dataset.programmaticScrollAt = String(Date.now());
        el.scrollTop = el.scrollHeight;
      });
    }
    await page.waitForTimeout(2600);
    await expect(page.getByTestId("chat-floating-nav-dock")).toHaveCount(0);

    const streamBox = await stream.boundingBox();
    await page.mouse.move(streamBox!.x + streamBox!.width / 2, streamBox!.y + streamBox!.height / 2);
    await page.mouse.wheel(0, -320);
    await expect(page.getByTestId("chat-floating-nav-dock")).toBeVisible({ timeout: 5000 });
    await page.screenshot({ path: path.join(qaDir, "01-chat-bubbles-attachments-dock-revealed.png") });

    // Clicking scroll-to-bottom button scrolls back to bottom and dock auto-hides after idle
    await page.getByTestId("chat-scroll-bottom-btn").click();
    await page.waitForTimeout(2600);
    await expect(page.getByTestId("chat-floating-nav-dock")).toHaveCount(0);

    // Item 2 + Item 3 + Item 4: Shortened inline quote at caret, 1. + Shift+Enter -> 2., and max-height 168px zero scroll jump
    const ta = page.getByTestId("chat-composer-textarea");
    await ta.click();
    await ta.type("1. Kiem tra ");
    await page.evaluate(() => {
      window.dispatchEvent(
        new CustomEvent("cowok:insert-composer-token", {
          detail: { token: '@[Quote: "khung chat đa ngôn…"]', fullText: "khung chat đa ngôn ngữ", kind: "quote" },
        })
      );
    });
    await expect(ta).toHaveAttribute("data-raw-value", /1\. Kiem tra @\[Quote: "khung chat đa ngôn…"\]/);
    await expect(page.locator("#chatAttachmentTray")).toHaveCount(0);

    await page.keyboard.press("Shift+Enter");
    await expect(ta).toHaveAttribute("data-raw-value", /2\. $/);

    // Fill to exceed 168px max-height while stream is at bottom and assert scroll remains pinned to bottom with zero upward jump
    await ta.fill(Array.from({ length: 12 }, (_, i) => `${i + 1}. Dòng kiểm tra chiều cao tối đa composer số ${i + 1}`).join("\n"));
    await page.waitForTimeout(100);
    const heightAtMax = await ta.evaluate((el) => parseFloat(getComputedStyle(el).height));
    expect(heightAtMax).toBeLessThanOrEqual(168.5);
    expect(heightAtMax).toBeGreaterThanOrEqual(160);

    const beforeTypeMetrics = await stream.evaluate((el) => ({
      scrollTop: el.scrollTop,
      gapToBottom: el.scrollHeight - el.scrollTop - el.clientHeight,
    }));
    expect(beforeTypeMetrics.gapToBottom).toBeLessThanOrEqual(4);

    await page.keyboard.press("Shift+Enter");
    await ta.type("Gõ thêm ở chiều cao tối đa");
    await page.waitForTimeout(100);
    const afterTypeMetrics = await stream.evaluate((el) => ({
      scrollTop: el.scrollTop,
      gapToBottom: el.scrollHeight - el.scrollTop - el.clientHeight,
    }));
    expect(afterTypeMetrics.gapToBottom).toBeLessThanOrEqual(4);
    expect(await ta.evaluate((el) => parseFloat(getComputedStyle(el).height))).toBeCloseTo(heightAtMax, 0);
    await page.screenshot({ path: path.join(qaDir, "02-chat-inline-quote-max-composer.png") });

    // Step 4 / UI Spec Preview Banner -> 1-click Save v1
    await page.getByTestId("nav-session-overview-btn").click();
    await expect(page.getByTestId("session-overview-panel")).toBeVisible({ timeout: 5000 });
    await page.getByTestId("session-overview-panel").getByText("PROJECT_CONTEXT.md").click();
    await expect(page.getByTestId("spec-synthesized-preview-banner")).toBeVisible({ timeout: 5000 });
    await page.getByTestId("spec-save-as-v1-btn").click();
    await expect(page.getByTestId("spec-synthesized-preview-banner")).toBeHidden({ timeout: 10000 });
    await expect(page.getByTestId("overview-detail-spec-rev")).toContainText("1");
    await expect(page.getByTestId("session-overview-master-pane")).toContainText("1/4", { timeout: 10000 });
    await page.screenshot({ path: path.join(qaDir, "03-spec-save-v1-live.png") });
  });
});
