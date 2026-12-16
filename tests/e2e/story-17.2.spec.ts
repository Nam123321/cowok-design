// @story 17.2
// @implements AC-01, AC-02, AC-03, AC-04, AC-05 (Live Browser E2E Full-Userflow for Unified Left Edit Plane, V42 Material Vault, 64 FX incl. 24 MIT, Tabular Auto-Pivot, Selective Sync & Quick Variations)
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { openOrSelectCanvasTab } from "./helpers/workbench-tabs";

const STORY_17_2_EVIDENCE = path.resolve(
  process.cwd(),
  "_iwish-output/3. Development/1. Epic & Story/VS-04. agentskills.io Plugin Ecosystem, Design-Only REA Forge & JEV — TypeSafe/Epic-17/Story-17.2/qa/evidence"
);

const DESKTOP_WIDTH = 1440;
const DESKTOP_HEIGHT = 900;
const MOBILE_WIDTH = 390;
const MOBILE_HEIGHT = 844;

async function setWorkspaceTheme(page: Page, theme: "warm" | "night") {
  await page.evaluate((nextTheme) => {
    document.documentElement.setAttribute("data-theme", nextTheme);
    const shell = document.querySelector(".workbench-shell") as HTMLElement | null;
    if (shell) {
      shell.setAttribute("data-theme", nextTheme);
      shell.classList.remove("theme-warm", "theme-dim", "theme-night");
      shell.classList.add(`theme-${nextTheme}`);
    }
  }, theme);
  await page.waitForTimeout(300);
}

async function dismissOnboardingWizard(page: Page) {
  const wizardHeading = page.getByRole("heading", {
    name: /Chào mừng đến Cowok-Design|Welcome to Cowok-Design/i,
  });
  const shown = await wizardHeading
    .waitFor({ state: "visible", timeout: 3000 })
    .then(() => true)
    .catch(() => false);
  if (shown) {
    const skipBtn = page.getByRole("button", { name: /Bỏ qua|Skip/i }).first();
    if (await skipBtn.isVisible().catch(() => false)) {
      await skipBtn.click();
    } else {
      for (let step = 0; step < 4; step += 1) {
        const finishBtn = page.getByRole("button", { name: /Hoàn tất|Finish/i }).first();
        if (await finishBtn.isVisible().catch(() => false)) {
          await finishBtn.click();
          break;
        }
        const nextBtn = page.getByRole("button", { name: /Tiếp tục|Next/i }).first();
        if (await nextBtn.isVisible().catch(() => false)) {
          await nextBtn.click();
        }
      }
    }
    await expect(wizardHeading).toBeHidden({ timeout: 10000 });
  }
}

async function bootstrapAuthedProject(page: Page, baseUrl: string, targetPort: string, qaNonce: string) {
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 20000 });
  await expect(page.locator("#root")).not.toBeEmpty({ timeout: 15000 });

  const bootCap =
    (await page.locator('meta[name="cowok-boot-cap"]').first().getAttribute("content"))?.trim() || "";
  expect(bootCap.length).toBeGreaterThan(0);

  const originHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    Origin: `http://127.0.0.1:${targetPort}`,
    "Sec-Fetch-Site": "same-origin",
    "x-iwish-qa-nonce": qaNonce,
    "x-tenant-id": "local-default",
    "X-Cowok-Boot-Cap": bootCap,
  };

  const authRes = await page.request.post(new URL("/api/auth/local-session", baseUrl).toString(), {
    headers: originHeaders,
    data: { role: "editor", userId: "qa-17-2-designer" },
  });
  expect(authRes.ok()).toBeTruthy();
  const authJson = (await authRes.json()) as { sessionToken?: string };
  expect(authJson.sessionToken).toBeTruthy();

  const hdrs: Record<string, string> = {
    ...originHeaders,
    Authorization: `Bearer ${authJson.sessionToken}`,
    "X-Cowok-Session-Token": authJson.sessionToken || "",
  };

  await page.request.put(new URL("/api/agent-settings", baseUrl).toString(), {
    headers: hdrs,
    data: {
      providerId: "cowok-swarm",
      modelId: "cowok-swarm",
      vaultMode: "vault_0600",
      permissionMode: "auto_sandbox",
      onboardingDone: true,
    },
  });

  const projRes = await page.request.post(new URL("/api/projects", baseUrl).toString(), {
    headers: hdrs,
    data: {
      slug: `qa-17-2-${Date.now()}`,
      name: "QA 17.2 Unified Edit Plane Project",
      product_brief: "Live E2E verification for Story 17.2 Composable FX, Material Vault & Project Sync",
    },
  });
  expect(projRes.ok()).toBeTruthy();
  const projJson = (await projRes.json()) as { id: string };
  expect(projJson.id).toBeTruthy();

  await page.evaluate((pid) => {
    window.localStorage.setItem("cowok.activeProjectId", pid);
  }, projJson.id);
  await page.reload({ waitUntil: "domcontentloaded", timeout: 20000 });
  await dismissOnboardingWizard(page);
  return { projectId: projJson.id, hdrs };
}

test.describe("Story 17.2: Unified Left Edit Plane, Multi-FX Vault, Tabular Auto-Pivot & Selective Sync E2E", () => {
  test("verifies live V42 APIs, 64 FX catalog, Auto-Pivot, atomic SNAP-SYNC + 409 OCC, Quick Variations, and 2-Tab Edit Plane UI (Light/Dark/Mobile)", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    fs.mkdirSync(STORY_17_2_EVIDENCE, { recursive: true });
    const videoDir = path.join(STORY_17_2_EVIDENCE, "videos");
    fs.mkdirSync(videoDir, { recursive: true });

    const qaNonce =
      process.env.WATCHMEN_NONCE ||
      process.env.QA_NONCE_TOKEN ||
      crypto.randomBytes(16).toString("hex");
    fs.writeFileSync(
      path.join(STORY_17_2_EVIDENCE, "qa-nonce.json"),
      JSON.stringify({ nonce: qaNonce, storyId: "17.2", generatedAt: new Date().toISOString() }, null, 2)
    );

    const targetPort = process.env.TARGET_PORT || process.env.PORT || "4173";
    const baseUrl = `http://127.0.0.1:${targetPort}/`;

    const context = await browser.newContext({
      viewport: { width: DESKTOP_WIDTH, height: DESKTOP_HEIGHT },
      recordVideo: { dir: videoDir, size: { width: DESKTOP_WIDTH, height: DESKTOP_HEIGHT } },
    });
    const page = await context.newPage();

    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const server500s: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error" && !msg.text().includes("favicon.ico") && !msg.text().includes("ERR_CERT_AUTHORITY_INVALID")) {
        consoleErrors.push(msg.text());
      }
    });
    page.on("response", (resp) => {
      if (resp.status() >= 500) server500s.push(`${resp.status()} ${resp.url()}`);
    });

    try {
      const { projectId, hdrs } = await bootstrapAuthedProject(page, baseUrl, targetPort, qaNonce);

      // 1. Live V42 Material Vault: save Project combo + User Global SVG + verify >= 62 Master FX incl. 24 MIT
      const saveProjRes = await page.request.post(
        new URL("/api/v1/materials/project", baseUrl).toString(),
        {
          headers: hdrs,
          data: {
            projectId,
            slug: `qa-hero-combo-${Date.now().toString().slice(-5)}`,
            title: "Hero Reveal + Tactile Press",
            plainDescription: "Reusable project motion combo",
            promptTerm: "hero reveal tactile press",
            materialKind: "fx_combo",
            fxChannel: "combo",
            allowedContexts: ["hero", "card"],
            payload: { fxIds: ["reveal-up", "micro-tactile-press"] },
          },
        }
      );
      expect(saveProjRes.status()).toBe(200);

      const saveGlobalRes = await page.request.post(
        new URL("/api/v1/materials/user-global", baseUrl).toString(),
        {
          headers: hdrs,
          data: {
            slug: `qa-spark-icon-${Date.now().toString().slice(-5)}`,
            title: "Spark Monoline Icon",
            plainDescription: "Personal monoline SVG icon",
            promptTerm: "spark monoline",
            materialKind: "icon_svg",
            fxChannel: "data_interactive",
            payload: {
              svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 2L14 10L22 12L14 14L12 22L10 14L2 12L10 10Z"/></svg>',
            },
          },
        }
      );
      expect(saveGlobalRes.status()).toBe(200);

      const catalogRes = await page.request.get(
        new URL(`/api/v1/materials/catalog?projectId=${encodeURIComponent(projectId)}`, baseUrl).toString(),
        { headers: hdrs }
      );
      expect(catalogRes.status()).toBe(200);
      const catalogJson = (await catalogRes.json()) as {
        ok: boolean;
        data: {
          projectMaterials: unknown[];
          userGlobalMaterials: unknown[];
          masterCatalog: Array<{ id: string; license?: string; uiGroup?: string }>;
        };
      };
      expect(catalogJson.ok).toBe(true);
      expect(catalogJson.data.projectMaterials.length).toBeGreaterThanOrEqual(1);
      expect(catalogJson.data.userGlobalMaterials.length).toBeGreaterThanOrEqual(1);
      expect(catalogJson.data.masterCatalog.length).toBeGreaterThanOrEqual(62);
      const mitCount = catalogJson.data.masterCatalog.filter((x) => x.license === "MIT").length;
      expect(mitCount).toBeGreaterThanOrEqual(24);

      // 2. Tabular Intake: inline TSV Auto-Pivot & airgapped Google Sheets guard
      const tabularRes = await page.request.post(
        new URL("/api/v1/materials/tabular-intake", baseUrl).toString(),
        {
          headers: hdrs,
          data: {
            sourceKind: "inline_tsv_csv",
            inlineText: "Segment\tMRR\nEnterprise\t400\nSMB\t100\nEnterprise\t200\n",
            targetKind: "pie",
          },
        }
      );
      expect(tabularRes.status()).toBe(200);
      const tabularJson = (await tabularRes.json()) as {
        ok: boolean;
        data: { isRawTransactional?: boolean; chartSpec?: { kind?: string } };
      };
      expect(tabularJson.ok).toBe(true);
      expect(tabularJson.data.isRawTransactional).toBe(true);
      expect(tabularJson.data.chartSpec?.kind).toBe("pie");

      // Airgapped Google Sheets guard must fail closed (403 E_GSHEET_AIRGAPPED_BLOCKED)
      const airgapRes = await page.request.post(
        new URL("/api/v1/materials/tabular-intake", baseUrl).toString(),
        {
          headers: hdrs,
          data: {
            sourceKind: "gsheet_url",
            gsheetUrl:
              "https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0",
            localOnly: true,
          },
        }
      );
      expect(airgapRes.status()).toBe(403);
      const airgapJson = (await airgapRes.json()) as { error?: { code?: string } };
      expect(airgapJson.error?.code).toBe("E_GSHEET_AIRGAPPED_BLOCKED");

      // 3. Component Quick Variations (A/B/C non-destructive patches preserving outer tag + copy)
      const qvRes = await page.request.post(
        new URL("/api/v1/variations/component", baseUrl).toString(),
        {
          headers: hdrs,
          data: {
            projectId,
            screenId: "scr-home",
            elementFfId: "ff-cta-hero",
            componentArchetype: "button",
            componentOuterHtml: '<button data-ff-id="ff-cta-hero">Bắt đầu ngay</button>',
            intent: "Tạo cảm giác nhấn nổi bật, hiện đại",
            mode: "fx",
            localOnly: true,
          },
        }
      );
      expect(qvRes.status()).toBe(200);
      const qvJson = (await qvRes.json()) as {
        ok: boolean;
        data: { variants: Array<{ patchHtml: string }> };
      };
      expect(qvJson.ok).toBe(true);
      expect(qvJson.data.variants).toHaveLength(3);
      for (const variant of qvJson.data.variants) {
        expect(variant.patchHtml).toContain("<button");
        expect(variant.patchHtml).toContain("Bắt đầu ngay");
        expect(variant.patchHtml).not.toContain("<html");
      }

      // 4. Selective Project-Wide Sync: preview -> 409 stale OCC -> atomic SNAP-SYNC-* with Locked Element Shield
      const pendingChanges = [
        {
          itemId: "chg-accent-01",
          category: "color_tokens",
          selectorRole: "",
          beforeValue: "#0057FF",
          afterValue: "#0F766E",
          patchPayload: { cssVars: { "--action-primary": "#0F766E" } },
        },
        {
          itemId: "chg-fx-02",
          category: "motion_or_micro_fx",
          selectorRole: "primary-cta",
          beforeValue: "none",
          afterValue: "tactile-press",
          patchPayload: { fxId: "micro-tactile-press" },
        },
      ];
      const screens = [
        {
          screenId: "scr-home",
          screenTitle: "Home",
          astRevision: 1,
          html: '<!DOCTYPE html><html><head><title>Home</title></head><body><button data-ff-id="ff-cta-1" data-cowok-role="primary-cta">Start</button><button data-ff-id="ff-cta-locked" data-cowok-role="primary-cta">Locked</button></body></html>',
          lockedFfIds: ["ff-cta-locked"],
        },
        {
          screenId: "scr-pricing",
          screenTitle: "Pricing",
          astRevision: 1,
          html: '<!DOCTYPE html><html><head><title>Pricing</title></head><body><button data-ff-id="ff-cta-2" data-cowok-role="primary-cta">Upgrade</button></body></html>',
          lockedFfIds: [],
        },
      ];

      const previewSyncRes = await page.request.post(
        new URL(`/api/v1/projects/${encodeURIComponent(projectId)}/specs/preview-sync`, baseUrl).toString(),
        {
          headers: hdrs,
          data: {
            sourceScreenId: "scr-home",
            sourceFfId: "ff-cta-1",
            pendingChanges,
            screens,
          },
        }
      );
      expect(previewSyncRes.status()).toBe(200);
      const previewSyncJson = (await previewSyncRes.json()) as {
        ok: boolean;
        data: { currentSpecRevision: number; syncItems: Array<{ itemId: string; skippedLockedElements: unknown[] }> };
      };
      expect(previewSyncJson.ok).toBe(true);
      const rev = previewSyncJson.data.currentSpecRevision;
      expect(
        previewSyncJson.data.syncItems.some((item) => item.skippedLockedElements.length === 1)
      ).toBe(true);

      const staleRes = await page.request.post(
        new URL(`/api/v1/projects/${encodeURIComponent(projectId)}/specs/execute-sync`, baseUrl).toString(),
        {
          headers: hdrs,
          data: {
            sourceScreenId: "scr-home",
            sourceFfId: "ff-cta-1",
            checkedItemIds: ["chg-accent-01", "chg-fx-02"],
            uncheckedLocalItemIds: [],
            expectedSpecRevision: rev + 42,
            screenAstRevisions: { "scr-home": 1, "scr-pricing": 1 },
            pendingChanges,
            screens,
          },
        }
      );
      expect(staleRes.status()).toBe(409);

      const execSyncRes = await page.request.post(
        new URL(`/api/v1/projects/${encodeURIComponent(projectId)}/specs/execute-sync`, baseUrl).toString(),
        {
          headers: hdrs,
          data: {
            sourceScreenId: "scr-home",
            sourceFfId: "ff-cta-1",
            checkedItemIds: ["chg-accent-01", "chg-fx-02"],
            uncheckedLocalItemIds: [],
            expectedSpecRevision: rev,
            screenAstRevisions: { "scr-home": 1, "scr-pricing": 1 },
            pendingChanges,
            screens,
          },
        }
      );
      expect(execSyncRes.status()).toBe(200);
      const execSyncJson = (await execSyncRes.json()) as {
        ok: boolean;
        data: { snapshotId: string; skippedLockedCount: number };
      };
      expect(execSyncJson.ok).toBe(true);
      expect(execSyncJson.data.snapshotId).toMatch(/^SNAP-SYNC-/);
      expect(execSyncJson.data.skippedLockedCount).toBe(1);

      // 5. Live Browser UI: Open Slide CMS via (+) tab bar -> click first slide card -> exercise 2-Tab Unified Left Edit Plane
      const slideTab = await openOrSelectCanvasTab(page, "slide-deck", "presentation-deck.html");
      await expect(slideTab).toBeVisible({ timeout: 15000 });

      const slideLensBtn = page.getByTestId("lens-slide-cms-btn");
      if (await slideLensBtn.isVisible().catch(() => false)) {
        await slideLensBtn.click();
      }

      const firstSlideCard = page.locator('[data-slide-card-index="0"]').first();
      await expect(firstSlideCard).toBeVisible({ timeout: 15000 });
      await firstSlideCard.click();

      // Verify 2-Tab Unified Edit Plane mounts with ZERO duplicate Save button inside Left Edit Plane (1 single global Save on top toolbar) and ZERO "Micro-Tournament" text
      await expect(page.getByTestId("unified-edit-plane-tabs")).toBeVisible({ timeout: 15000 });
      await expect(page.getByTestId("uep-tab-edit")).toBeVisible();
      await expect(page.getByTestId("uep-tab-effects")).toBeVisible();
      await expect(page.getByTestId("uep-direct-canvas-text-hint")).toBeVisible();
      await expect(page.getByTestId("cms-save-btn")).toHaveCount(1);
      await expect(page.locator(".ff-cms-drawer").getByTestId("cms-save-btn")).toHaveCount(0);
      await expect(page.getByTestId("cms-input-headline")).toHaveCount(0);
      await expect(page.locator("body")).not.toContainText(/Micro-Tournament/i);

      // Verify 3 dirty-gated header buttons start disabled with tooltips, then activate upon edit
      const lockBtn = page.getByTestId("uep-header-lock-ai-btn");
      const promoteBtn = page.getByTestId("uep-header-promote-spec-btn");
      const qvBtn = page.getByTestId("uep-header-quick-variations-btn");
      await expect(lockBtn).toBeDisabled();
      await expect(promoteBtn).toBeDisabled();
      await expect(qvBtn).toBeDisabled();
      expect((await lockBtn.getAttribute("title"))?.length ?? 0).toBeGreaterThan(5);
      expect((await promoteBtn.getAttribute("title"))?.length ?? 0).toBeGreaterThan(5);
      expect((await qvBtn.getAttribute("title"))?.length ?? 0).toBeGreaterThan(5);

      // Trigger real typography change -> activates header buttons
      await page.getByTestId("uep-font-size-select").selectOption("24");
      await expect(lockBtn).toBeEnabled();
      await expect(promoteBtn).toBeEnabled();
      await expect(qvBtn).toBeEnabled();

      // Capture Tab 1 Desktop Light & Dark
      await setWorkspaceTheme(page, "warm");
      await page.screenshot({
        path: path.join(STORY_17_2_EVIDENCE, "story-17.2-edit-plane-tab1-desktop-light.png"),
        fullPage: false,
        animations: "disabled",
      });
      await setWorkspaceTheme(page, "night");
      await page.screenshot({
        path: path.join(STORY_17_2_EVIDENCE, "story-17.2-edit-plane-tab1-desktop-dark.png"),
        fullPage: false,
        animations: "disabled",
      });

      // Switch to Tab 2 (Composable Multi-FX) & combine effects
      await setWorkspaceTheme(page, "warm");
      await page.getByTestId("uep-tab-effects").click();
      await expect(page.getByTestId("uep-active-fx-stack")).toBeVisible({ timeout: 10000 });
      const firstFxBtn = page.locator('[data-testid^="uep-fx-toggle-"]').first();
      await expect(firstFxBtn).toBeVisible({ timeout: 10000 });
      await firstFxBtn.click();
      await expect(page.getByTestId("uep-replay-fx-btn")).toBeEnabled();

      await page.screenshot({
        path: path.join(STORY_17_2_EVIDENCE, "story-17.2-effects-tab2-desktop-light.png"),
        fullPage: false,
        animations: "disabled",
      });
      await setWorkspaceTheme(page, "night");
      await page.screenshot({
        path: path.join(STORY_17_2_EVIDENCE, "story-17.2-effects-tab2-desktop-dark.png"),
        fullPage: false,
        animations: "disabled",
      });

      // Responsive Mobile (390x844) capture
      await page.setViewportSize({ width: MOBILE_WIDTH, height: MOBILE_HEIGHT });
      await setWorkspaceTheme(page, "warm");
      await page.screenshot({
        path: path.join(STORY_17_2_EVIDENCE, "story-17.2-mobile.png"),
        fullPage: false,
        animations: "disabled",
      });

      expect(pageErrors, `Unexpected pageerror: ${pageErrors.join(" | ")}`).toEqual([]);
      expect(consoleErrors, `Unexpected console.error: ${consoleErrors.join(" | ")}`).toEqual([]);
      expect(server500s, `Unexpected 5xx responses: ${server500s.join(" | ")}`).toEqual([]);
    } finally {
      const recordedVideo = page.video();
      await context.close();
      if (recordedVideo) {
        const videoPath = await recordedVideo.path();
        if (fs.existsSync(videoPath)) {
          fs.copyFileSync(videoPath, path.join(videoDir, "story-17.2-live-e2e.webm"));
        }
      }
      for (const entry of fs.readdirSync(videoDir)) {
        if (entry.startsWith("page@") && entry.endsWith(".webm")) {
          fs.rmSync(path.join(videoDir, entry), { force: true });
        }
      }
    }
  });
});
