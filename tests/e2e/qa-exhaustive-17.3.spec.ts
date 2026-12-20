// @story 17.3
// Live Browser Button-Exhaustive QA Spec for Story 17.3 (NO HOT-PATCHING MODE)
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page, type Response as PwResponse } from "@playwright/test";
import { ensureLiveUserflowScreenOnStage } from "./helpers/workbench-tabs";

const EVIDENCE_DIR = path.resolve(
  "_iwish-output/3. Development/1. Epic & Story/VS-04. agentskills.io Plugin Ecosystem, Design-Only REA Forge & JEV — TypeSafe/Epic-17/Story-17.3/qa/evidence/exhaustive"
);
const TRACE_PATH = path.join(EVIDENCE_DIR, "qa-trace-17.3.json");

type ScenarioStatus = "PASS" | "FAIL" | "PENDING";

interface ClickRecord {
  action: string;
  selector: string;
  destination: string;
  ok: boolean;
  note?: string;
}

interface ScenarioRecord {
  id: string;
  title: string;
  dependsOn: string[];
  status: ScenarioStatus;
  blockedBy?: string;
  durationMs: number;
  clicks: ClickRecord[];
  screenshots: string[];
  error?: string;
}

interface TraceBundle {
  storyId: string;
  startedAt: string;
  finishedAt: string;
  videoFile: string | null;
  scenarios: ScenarioRecord[];
  telemetry: {
    pageErrors: string[];
    consoleErrors: string[];
    http5xx: Array<{ status: number; url: string }>;
  };
}

function getBaseUrl(): string {
  const port = process.env.TARGET_PORT || process.env.PORT || "4173";
  return process.env.BASE_URL || `http://127.0.0.1:${port}`;
}

async function dismissOnboardingWizard(page: Page): Promise<void> {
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

async function bootAuthenticatedSession(page: Page, qaNonce: string): Promise<void> {
  const baseUrl = `${getBaseUrl()}/`;
  const targetPort = process.env.TARGET_PORT || process.env.PORT || "4173";
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 20000 });
  await expect(page.locator("#root")).not.toBeEmpty({ timeout: 15000 });

  const bootCap =
    (await page.locator('meta[name="cowok-boot-cap"]').first().getAttribute("content"))?.trim() || "";
  expect(bootCap.length).toBeGreaterThan(0);

  const originHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    Origin: `http://127.0.0.1:${targetPort}`,
    "Sec-Fetch-Site": "same-origin",
    ...(qaNonce ? { "x-iwish-qa-nonce": qaNonce } : {}),
    "x-tenant-id": "local-default",
    "X-Cowok-Boot-Cap": bootCap,
  };

  const authRes = await page.request.post(new URL("/api/auth/local-session", baseUrl).toString(), {
    headers: originHeaders,
    data: { role: "editor", userId: "qa-exhaustive" },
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

  await page.reload({ waitUntil: "domcontentloaded", timeout: 20000 });
  await expect(page.locator("#root")).not.toBeEmpty({ timeout: 15000 });
  await dismissOnboardingWizard(page);
}

async function clickAndLog(
  clicks: ClickRecord[],
  action: string,
  selectorDesc: string,
  locator: Locator,
  destinationDesc: string,
  opts?: { force?: boolean; timeoutMs?: number; verify?: () => Promise<void> }
): Promise<void> {
  const timeout = opts?.timeoutMs ?? 8000;
  try {
    await expect(locator).toBeVisible({ timeout });
    await locator.click({ force: opts?.force, timeout });
    if (opts?.verify) {
      await opts.verify();
    }
    clicks.push({ action, selector: selectorDesc, destination: destinationDesc, ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    clicks.push({ action, selector: selectorDesc, destination: destinationDesc, ok: false, note: msg });
    throw err;
  }
}

async function safeScreenshot(page: Page, screenshots: string[], filename: string): Promise<void> {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  const target = path.join(EVIDENCE_DIR, filename);
  await page.screenshot({ path: target, fullPage: false }).catch(() => undefined);
  screenshots.push(filename);
}

// Valid minimal 1x1 PNG buffer for brand binary ingest upload testing
const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0ioAAAAASUVORK5CYII=";

test.describe("Story 17.3 Exhaustive Live Browser QA", () => {
  test("Run S17.3-01..S17.3-08 dependency-chained button-exhaustive suite with video", async ({
    browser,
  }) => {
    test.setTimeout(360_000);
    fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

    const qaNonce =
      process.env.WATCHMEN_NONCE || process.env.QA_NONCE_TOKEN || process.env.QA_NONCE || "";
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      recordVideo: { dir: EVIDENCE_DIR, size: { width: 1440, height: 900 } },
    });
    if (qaNonce) {
      await context.route(/^http:\/\/127\.0\.0\.1(?::\d+)?\//, async (route) => {
        await route.continue({
          headers: { ...route.request().headers(), "x-iwish-qa-nonce": qaNonce },
        });
      });
    }
    const page = await context.newPage();

    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const http5xx: Array<{ status: number; url: string }> = [];

    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("response", (res: PwResponse) => {
      if (res.status() >= 500) {
        http5xx.push({ status: res.status(), url: res.url() });
      }
    });

    const startedAt = new Date().toISOString();
    const scenarios: ScenarioRecord[] = [];
    const statusMap = new Map<string, ScenarioStatus>();

    async function runScenario(
      id: string,
      title: string,
      dependsOn: string[],
      fn: (clicks: ClickRecord[], screenshots: string[]) => Promise<void>
    ): Promise<void> {
      const failedDep = dependsOn.find((depId) => statusMap.get(depId) !== "PASS");
      if (failedDep) {
        statusMap.set(id, "PENDING");
        scenarios.push({
          id,
          title,
          dependsOn,
          status: "PENDING",
          blockedBy: failedDep,
          durationMs: 0,
          clicks: [],
          screenshots: [],
        });
        return;
      }

      const clicks: ClickRecord[] = [];
      const screenshots: string[] = [];
      const t0 = Date.now();
      try {
        await fn(clicks, screenshots);
        statusMap.set(id, "PASS");
        scenarios.push({
          id,
          title,
          dependsOn,
          status: "PASS",
          durationMs: Date.now() - t0,
          clicks,
          screenshots,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await safeScreenshot(page, screenshots, `fail-${id}.png`);
        statusMap.set(id, "FAIL");
        scenarios.push({
          id,
          title,
          dependsOn,
          status: "FAIL",
          durationMs: Date.now() - t0,
          clicks,
          screenshots,
          error: msg,
        });
      }
    }

    // S17.3-01: Boot -> New Project Flow -> 4-Tab Material Launchpad & Binary Brand Upload
    await runScenario("S17.3-01", "New Project & 4-Tab Material Launchpad", [], async (clicks, shots) => {
      await bootAuthenticatedSession(page, qaNonce);
      await safeScreenshot(page, shots, "s17.3-01-workbench-home.png");

      await clickAndLog(
        clicks,
        "Click + New Conversation",
        ".btn-new-conversation",
        page.locator(".btn-new-conversation").first(),
        "NewConversationModal opens",
        {
          verify: async () => {
            await expect(page.locator("#tab-new-project-btn")).toBeVisible({ timeout: 8000 });
          },
        }
      );

      await clickAndLog(
        clicks,
        "Switch to Create Project tab",
        "#tab-new-project-btn",
        page.locator("#tab-new-project-btn"),
        "NewProjectSourceSection shown"
      );

      await clickAndLog(
        clicks,
        "Select GitHub / Repo Source Card",
        "[data-testid='source-github-card']",
        page.getByTestId("source-github-card"),
        "GitHub repo input & alias fields appear",
        {
          verify: async () => {
            await expect(page.getByTestId("github-repo-url-input")).toBeVisible();
          },
        }
      );

      try {
        await page.getByTestId("github-repo-url-input").fill("https://github.com/vercel/next.js");
        if (await page.getByTestId("rename-project-alias-btn").isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Click Rename Project Alias",
            "[data-testid='rename-project-alias-btn']",
            page.getByTestId("rename-project-alias-btn"),
            "new-project-name-input exposed"
          );
        }
        await expect(page.getByTestId("new-project-name-input")).toBeVisible({ timeout: 5000 });
        await page.getByTestId("new-project-name-input").fill(`QA-Exhaustive-17.3-${Date.now()}`);

        const submitBtn = page.locator("form button[type='submit']").first();
        await clickAndLog(
          clicks,
          "Submit New Project -> Launchpad",
          "form button[type='submit']",
          submitBtn,
          "project-launchpad-modal opens automatically",
          {
            timeoutMs: 12000,
            verify: async () => {
              await expect(page.getByTestId("project-launchpad-modal")).toBeVisible({ timeout: 12000 });
            },
          }
        );

        for (const tab of ["design", "git", "templates", "prd"] as const) {
          const tabBtn = page.getByTestId(`launchpad-tab-${tab}`);
          if (await tabBtn.isVisible().catch(() => false)) {
            await clickAndLog(
              clicks,
              `Click Launchpad Tab -> ${tab}`,
              `[data-testid='launchpad-tab-${tab}']`,
              tabBtn,
              `Switched to launchpad tab ${tab}`
            );
          }
        }

        // Upload PNG into launchpad-prd-file-input if present
        const fileInput = page.getByTestId("launchpad-prd-file-input");
        if ((await fileInput.count()) > 0) {
          await fileInput.setInputFiles({
            name: "brand-logo-qa.png",
            mimeType: "image/png",
            buffer: Buffer.from(TINY_PNG_BASE64, "base64"),
          });
          await page.waitForTimeout(400);
          clicks.push({
            action: "Upload PNG binary via Launchpad file input",
            selector: "[data-testid='launchpad-prd-file-input']",
            destination: "Brand ingest / CAS receipt inspected",
            ok: true,
          });
        }

        // Check Brand tab receipt / modes / prompts if visible
        if (await page.getByTestId("launchpad-tab-prd").isVisible().catch(() => false)) {
          await page.getByTestId("launchpad-tab-prd").click();
          await expect(page.getByTestId("launchpad-local-folder-card")).toBeVisible();
        }
        await safeScreenshot(page, shots, "s17.3-01-launchpad-modal.png");

        const closeLaunchpad = page
          .getByTestId("launchpad-close-btn")
          .or(page.getByTestId("launchpad-skip-btn"))
          .first();
        await clickAndLog(
          clicks,
          "Close / Skip Launchpad Modal",
          "[data-testid='launchpad-close-btn']",
          closeLaunchpad,
          "Entered workbench stage cleanly"
        );
      } catch (err) {
        await safeScreenshot(page, shots, "fail-S17.3-01-modal.png");
        if (await page.getByTestId("new-convo-cancel-btn").isVisible().catch(() => false)) {
          await page.getByTestId("new-convo-cancel-btn").click().catch(() => undefined);
        }
        throw err;
      }
    });

    // S17.3-02: 3-Tier Persona DAG Synthesis, Persona Chips, E1-E6 Lens & Right Dock Buttons
    await runScenario(
      "S17.3-02",
      "3-Tier Persona DAG, E1-E6 Lens & Right Dock Tools",
      ["S17.3-01"],
      async (clicks, shots) => {
        if (await page.getByTestId("canvas-tab-tab-userflow").isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Ensure App Canvas Tab active",
            "[data-testid='canvas-tab-tab-userflow']",
            page.getByTestId("canvas-tab-tab-userflow"),
            "App workbench canvas active"
          );
        }

        if (await page.getByTestId("lens-userflow-btn").isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Switch Left Lens to Userflow",
            "[data-testid='lens-userflow-btn']",
            page.getByTestId("lens-userflow-btn"),
            "Userflow DAG pane visible"
          );
        }

        const synthBtn = page.getByTestId("synthesize-3tier-flow-btn");
        if (await synthBtn.isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Synthesize 3-Tier Persona Flow",
            "[data-testid='synthesize-3tier-flow-btn']",
            synthBtn,
            "Generated happy path cluster + persona chips + E1-E6 flows",
            { timeoutMs: 12000 }
          );
          await page.waitForTimeout(400);
        }

        const personaChips = page.getByTestId("dag-persona-chips").locator("button");
        const pCount = await personaChips.count();
        for (let i = 0; i < pCount; i++) {
          await personaChips.nth(i).click();
          clicks.push({
            action: `Click DAG Persona Filter Chip #${i}`,
            selector: `[data-testid='dag-persona-chips'] button:nth(${i})`,
            destination: "Filtered DAG by persona",
            ok: true,
          });
        }

        const edgeToggle = page.getByTestId("show-edge-case-flows-toggle");
        if (await edgeToggle.isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Toggle E1-E6 Edge-Case Flows",
            "[data-testid='show-edge-case-flows-toggle']",
            edgeToggle,
            "dag-edge-case-e1-e6-bar shown"
          );
          if (await page.getByTestId("dag-edge-case-e1-e6-bar").isVisible().catch(() => false)) {
            const eChips = page.getByTestId("dag-edge-case-e1-e6-bar").locator("button");
            const eCount = await eChips.count();
            for (let i = 0; i < eCount; i++) {
              await eChips.nth(i).click();
              clicks.push({
                action: `Click Edge-Case Lens Chip #${i}`,
                selector: `[data-testid='dag-edge-case-e1-e6-bar'] button:nth(${i})`,
                destination: "Highlighted edge-case lane",
                ok: true,
              });
            }
          }
        }

        // Click every button in right vertical dock (Zoom/Fit/Minimap/Auto-Layout/Undo/Redo/Add Node)
        const dockBtns = page.locator(".dag-right-vertical-dock button.dag-dock-btn");
        const dockCount = await dockBtns.count();
        for (let i = 0; i < dockCount; i++) {
          const btn = dockBtns.nth(i);
          if ((await btn.isVisible().catch(() => false)) && (await btn.isEnabled().catch(() => false))) {
            const title = (await btn.getAttribute("title")) || (await btn.getAttribute("aria-label")) || `dock-${i}`;
            await btn.click({ timeout: 4000 }).catch(async (err) => {
              if (await btn.isEnabled().catch(() => false)) throw err;
            });
            clicks.push({
              action: `Click DAG Right Dock Button (${title})`,
              selector: `.dag-right-vertical-dock button.dag-dock-btn:nth(${i})`,
              destination: `Executed canvas dock action ${title}`,
              ok: true,
            });
          }
        }
        // Verify C5 1-line compact composer tip
        const composerTextarea = page.getByTestId("chat-composer-textarea");
        if (await composerTextarea.isVisible().catch(() => false)) {
          const box = await composerTextarea.boundingBox();
          if (box) expect(box.height).toBeLessThanOrEqual(42);
        }
        await safeScreenshot(page, shots, "s17.3-02-dag-and-dock.png");
      }
    );

    // S17.3-03: Visual QC Readiness Modal (Layer 1 Static incl. R37/R38 + Layer 2 Spec Rules + Waivers)
    await runScenario(
      "S17.3-03",
      "Visual QC Readiness Modal (Layer 1, Layer 2 & Waivers)",
      ["S17.3-01"],
      async (clicks, shots) => {
        await clickAndLog(
          clicks,
          "Open Visual QC Readiness Modal",
          "[data-testid='nav-visual-qc-btn']",
          page.getByTestId("nav-visual-qc-btn"),
          "project-readiness-panel opens",
          {
            verify: async () => {
              await expect(page.getByTestId("project-readiness-panel")).toBeVisible({ timeout: 8000 });
            },
          }
        );

        try {
          // handleOpenVisualQc auto-triggers initial runQc(); wait until initial CDP pass finishes before rerunning
          await expect(page.getByTestId("readiness-rerun-button")).toBeEnabled({ timeout: 45_000 });
          await clickAndLog(
            clicks,
            "Re-run 2-Layer Visual QC Audit",
            "[data-testid='readiness-rerun-button']",
            page.getByTestId("readiness-rerun-button"),
            "Refreshed Layer 1 (R01..R38) & Layer 2 spec-compiled QC",
            { timeoutMs: 30_000 }
          );
          await expect(page.getByTestId("readiness-rerun-button")).toBeEnabled({ timeout: 45_000 });
          await expect(page.getByTestId("readiness-metric-verdict")).toBeVisible();
          await expect(page.getByTestId("readiness-metric-verdict")).not.toHaveAttribute(
            "data-verdict",
            "UNVERIFIED_NO_BROWSER"
          );
          const layer1Text = await page.getByTestId("qc-layer1-section").textContent().catch(() => "");
          if (layer1Text) expect(layer1Text).not.toContain("R01–R30");

          const r33Card = page.locator("[data-testid^='spec-rule-eval-R33-']").first();
          if (await r33Card.isVisible().catch(() => false)) {
            const r33Text = await r33Card.textContent();
            expect(r33Text || "").not.toContain("Phông chữ");
          }

          const issueDetails = page.locator("[data-testid^='readiness-issue-details-']");
          const dCount = Math.min(await issueDetails.count(), 4);
          for (let i = 0; i < dCount; i++) {
            const btn = issueDetails.nth(i);
            if (await btn.isVisible().catch(() => false)) {
              await btn.click();
              clicks.push({
                action: `Expand QC Issue Detail #${i}`,
                selector: `[data-testid^='readiness-issue-details-']:nth(${i})`,
                destination: "Expanded heuristic/waiver hint",
                ok: true,
              });
            }
          }

          const addCommentBtn = page
            .locator("[data-testid^='spec-rule-add-comment-'], [data-testid^='readiness-issue-add-comment-']")
            .first();
          let addedQcComment = false;
          if (await addCommentBtn.isVisible().catch(() => false)) {
            await expect(addCommentBtn).toContainText(/Yêu cầu Agent xử lý|Ask Agent/i);
            await expect(page.getByTestId("project-readiness-panel").locator("[data-icon-fallback='true']")).toHaveCount(0);
            await clickAndLog(
              clicks,
              "Add Visual QC Issue/Rule to Agent Chat Comment",
              "[data-testid^='spec-rule-add-comment-'], [data-testid^='readiness-issue-add-comment-']",
              addCommentBtn,
              "Button confirmed added state and dispatched cowok:structured-comment",
              {
                verify: async () => {
                  await expect(addCommentBtn).toContainText(/Đã thêm|Added/i);
                },
              }
            );
            addedQcComment = true;
          }

          const autofixBtn = page.getByTestId("readiness-autofix-button");
          if ((await autofixBtn.isVisible().catch(() => false)) && (await autofixBtn.isEnabled().catch(() => false))) {
            await clickAndLog(
              clicks,
              "Click Visual QC Safe Auto-Fix",
              "[data-testid='readiness-autofix-button']",
              autofixBtn,
              "Executed deterministic safe auto-fix"
            );
          }

          await safeScreenshot(page, shots, "s17.3-03-visual-qc-modal.png");
          await clickAndLog(
            clicks,
            "Close Visual QC Readiness Modal",
            "[data-testid='close-readiness-modal-button']",
            page.getByTestId("close-readiness-modal-button"),
            "Closed readiness modal cleanly"
          );
          if (addedQcComment) {
            await expect(page.locator("[data-testid^='attachment-chip-']").first()).toBeVisible({ timeout: 5000 });
          }
        } finally {
          const closeBtn = page.getByTestId("close-readiness-modal-button");
          if (await closeBtn.isVisible().catch(() => false)) {
            await closeBtn.click().catch(() => {});
          }
          await expect(page.getByTestId("project-readiness-backdrop")).toBeHidden({ timeout: 5000 }).catch(() => {});
        }
      }
    );

    // S17.3-04: 9 Living Specs Drawer & Brand Visual Studio Modal
    await runScenario(
      "S17.3-04",
      "9 Living Spec Drawer & Brand Visual Studio",
      ["S17.3-01"],
      async (clicks, shots) => {
        try {
          await page.getByTestId("lens-lifecycle-btn").click();
          await page.getByTestId("lifecycle-stage-sketch").click();
          await clickAndLog(
            clicks,
            "Open Unified Master-Detail Living Specs Drawer",
            "[data-testid='lifecycle-open-specs-btn']",
            page.getByTestId("lifecycle-open-specs-btn"),
            "session-overview-panel opens in Master-Detail mode",
            {
              verify: async () => {
                await expect(page.getByTestId("session-overview-panel")).toBeVisible({ timeout: 8000 });
                await expect(page.getByTestId("session-overview-detail-pane")).toBeVisible({ timeout: 8000 });
              },
            }
          );

          const tier1Btns = page.locator("[data-testid^='overview-spec-tier1-']");
          const tier2OrLegacyBtns = page.locator("[data-testid^='overview-spec-legacy-'], button[data-testid^='overview-spec-tier2-']");
          await expect(tier1Btns.first()).toBeVisible({ timeout: 8000 });
          const specBtnCount = (await tier1Btns.count()) + (await tier2OrLegacyBtns.count());
          clicks.push({
            action: "Inspect 9 Living Specs Master list items",
            selector: "[data-testid^='overview-spec-']",
            destination: `specItemCount=${specBtnCount}`,
            ok: specBtnCount >= 4,
          });

          const dataContractRow = page
            .locator(
              '[data-testid="overview-spec-legacy-DATA_CONTRACT"], [data-testid="overview-spec-tier2-DATA_CONTRACT"], button[data-testid^="overview-spec-tier2-"][data-testid$="-DATA_CONTRACT"]'
            )
            .first();
          for (let i = 0; i < 5 && !(await dataContractRow.isVisible().catch(() => false)); i += 1) {
            const collapsedToggle = page
              .locator('[data-testid^="overview-spec-folder-toggle-"][aria-expanded="false"], [data-testid^="overview-capsule-toggle-"][aria-expanded="false"], .overview-capsule-folder[aria-expanded="false"]')
              .first();
            if (!(await collapsedToggle.isVisible().catch(() => false))) break;
            await collapsedToggle.click();
          }
          await expect(dataContractRow).toBeVisible({ timeout: 5000 });
          await dataContractRow.click();
          await page.getByTestId("overview-detail-mode-fe-contract").click();
          await expect(page.getByTestId("overview-detail-fe-contract")).toBeVisible({ timeout: 5000 });
          clicks.push({
            action: "Switch DATA_CONTRACT.md -> TypeScript Draft",
            selector: "[data-testid='overview-detail-mode-fe-contract']",
            destination: "Viewed FE Data Contract TypeScript Draft inside DATA_CONTRACT.md",
            ok: true,
          });
          await page.getByTestId("overview-spec-tier1-PROJECT_CONTEXT").click();
          await expect(page.getByTestId("hidden-spec-friendly-view")).toBeVisible({ timeout: 5000 });
          await safeScreenshot(page, shots, "s17.3-04-hidden-specs-drawer.png");
          if (await page.getByTestId("overview-detail-mode-edit").isVisible().catch(() => false)) {
            await page.getByTestId("overview-detail-mode-edit").click();
            await expect(page.getByTestId("hidden-spec-markdown-editor")).toBeVisible();
          }
          await clickAndLog(
            clicks,
            "Close Unified Session Overview Drawer",
            "[data-testid='session-overview-close-btn']",
            page.getByTestId("session-overview-close-btn"),
            "Returned to workbench"
          );

          // Brand Visual Studio via Left Tab 1 Style stage
          await page.getByTestId("lens-lifecycle-btn").click();
          await page.getByTestId("lifecycle-stage-style").click();
          const gapPreviewBtn173 = page.getByTestId("lifecycle-gap-preview-anyway-btn");
          if (await gapPreviewBtn173.isVisible({ timeout: 2500 }).catch(() => false)) {
            await gapPreviewBtn173.click();
          }
          if (await page.getByTestId("lifecycle-open-brand-btn").isVisible().catch(() => false)) {
            await clickAndLog(
              clicks,
              "Open Brand Visual Studio Modal",
              "[data-testid='lifecycle-open-brand-btn']",
              page.getByTestId("lifecycle-open-brand-btn"),
              "brand-visual-studio-modal opens",
              {
                verify: async () => {
                  await expect(page.getByTestId("brand-visual-studio-modal")).toBeVisible({ timeout: 8000 });
                },
              }
            );
            if (await page.getByTestId("brand-studio-reference-apps-input").isVisible().catch(() => false)) {
              await page.getByTestId("brand-studio-reference-apps-input").fill("Linear, Stripe");
            }
            if (await page.getByTestId("brand-studio-regenerate-btn").isVisible().catch(() => false)) {
              await clickAndLog(
                clicks,
                "Click Brand Studio Regenerate Proposals",
                "[data-testid='brand-studio-regenerate-btn']",
                page.getByTestId("brand-studio-regenerate-btn"),
                "Triggered brand proposal synthesis"
              );
            }
            await expect(page.getByTestId("brand-studio-latency")).toHaveCount(0);
            await expect(page.getByTestId("studio-drawer-header").locator(".icon-sparkles")).toHaveCount(0);
            await expect(page.getByTestId("brand-visual-studio-modal")).not.toContainText("Spec-Aligned Primary");
            await safeScreenshot(page, shots, "s17.3-04-brand-studio.png");

            await clickAndLog(
              clicks,
              "Switch Brand Studio Sidebar to Tab 2 (Standardize & Effects)",
              "[data-testid='brand-sidebar-tab-standardize']",
              page.getByTestId("brand-sidebar-tab-standardize"),
              "BrandStandardizeSidebarPanel + Effects recipes rendered",
              {
                verify: async () => {
                  await expect(page.getByTestId("brand-standardize-panel")).toBeVisible();
                  await expect(page.getByTestId("uep-fx-recipes-strip")).toBeVisible();
                },
              }
            );
            await page.getByTestId("brand-std-radius-soft").click();
            await page.getByTestId("uep-fx-recipe-modern-3d").click();
            await safeScreenshot(page, shots, "s17.3-04b-brand-standardize.png");
            await clickAndLog(
              clicks,
              "Save Standardized Component & FX Spec (04/07/08)",
              "[data-testid='brand-standardize-save-spec-btn']",
              page.getByTestId("brand-standardize-save-spec-btn"),
              "Persisted standardized tokens & FX rules into 04/07/08 specs"
            );

            await clickAndLog(
              clicks,
              "Close Brand Visual Studio Modal",
              "[data-testid='close-brand-studio-btn']",
              page.getByTestId("close-brand-studio-btn"),
              "Closed Brand Visual Studio cleanly"
            );
          }
        } finally {
          if (await page.getByTestId("session-overview-close-btn").isVisible().catch(() => false)) {
            await page.getByTestId("session-overview-close-btn").click().catch(() => undefined);
          }
          if (await page.getByTestId("close-brand-studio-btn").isVisible().catch(() => false)) {
            await page.getByTestId("close-brand-studio-btn").click().catch(() => undefined);
          }
        }
      }
    );

    // S17.3-05: Version History Drawer, Waiver Timeline Tabs, Detail Switcher & Export Bundle Modal
    await runScenario(
      "S17.3-05",
      "Version History Drawer, Waiver Timeline & Export Bundle Modal",
      ["S17.3-01"],
      async (clicks, shots) => {
        await ensureLiveUserflowScreenOnStage(page);
        await clickAndLog(
          clicks,
          "Open Stage Toolbar Overflow Menu",
          "[data-testid='toolbar-more-actions-btn']",
          page.getByTestId("toolbar-more-actions-btn"),
          "toolbar-more-actions-menu opens"
        );
        await clickAndLog(
          clicks,
          "Open Version History Drawer",
          "[data-testid='overflow-version-history-btn']",
          page.getByTestId("overflow-version-history-btn"),
          "version-history-drawer opens",
          {
            verify: async () => {
              await expect(page.getByTestId("version-history-drawer")).toBeVisible({ timeout: 8000 });
            },
          }
        );

        const filterTabs = page.locator("[data-testid^='snapshot-filter-tab-']");
        const fCount = await filterTabs.count();
        for (let i = 0; i < fCount; i++) {
          const t = filterTabs.nth(i);
          const tid = (await t.getAttribute("data-testid")) || `filter-${i}`;
          await t.click();
          clicks.push({
            action: `Click Version Filter Tab (${tid})`,
            selector: `[data-testid='${tid}']`,
            destination: "Filtered timeline snapshots/decisions",
            ok: true,
          });
        }
        if (fCount > 0) await filterTabs.first().click();

        const snapItems = page.locator("[data-testid^='snapshot-item-']");
        if ((await snapItems.count()) > 0) {
          await snapItems.first().click();
          clicks.push({
            action: "Select first Snapshot Item",
            selector: "[data-testid^='snapshot-item-']:first",
            destination: "Loaded version-detail-pane",
            ok: true,
          });
        }

        const switcherBtns = page.getByTestId("detail-view-switcher").locator("button");
        const sCount = await switcherBtns.count();
        for (let i = 0; i < sCount; i++) {
          await switcherBtns.nth(i).click();
          clicks.push({
            action: `Toggle Snapshot Detail Switcher #${i}`,
            selector: `[data-testid='detail-view-switcher'] button:nth(${i})`,
            destination: "Switched snapshot preview/diff view",
            ok: true,
          });
        }

        if (await page.getByTestId("open-export-bundle-modal-btn").isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Open Export Bundle Modal",
            "[data-testid='open-export-bundle-modal-btn']",
            page.getByTestId("open-export-bundle-modal-btn"),
            "Export Bundle modal opens"
          );
          if (await page.getByTestId("developer-handoff-tab").isVisible().catch(() => false)) {
            await page.getByTestId("developer-handoff-tab").click();
            await expect(page.getByTestId("dev-handoff-method-picker")).toBeVisible();
            for (const m of ["pr", "zip", "ide"] as const) {
              await page.getByTestId(`dev-method-${m}`).click();
            }
            await expect(page.getByTestId("handoff-ide-bento-grid")).toBeVisible();
            for (const ide of ["antigravity", "cursor", "vscode", "claude-code"] as const) {
              await expect(page.getByTestId(`ide-handoff-btn-${ide}`)).toBeVisible();
            }
            await expect(page.getByTestId("handoff-ide-manage-panel")).toBeVisible();
            await clickAndLog(
              clicks,
              "Verify Selected IDE CLI Status",
              "[data-testid='handoff-verify-ide-btn']",
              page.getByTestId("handoff-verify-ide-btn"),
              "Refreshed live IDE CLI detection status"
            );
          }
          await safeScreenshot(page, shots, "s17.3-05-export-bundle-modal.png");
          if (await page.getByTestId("export-modal-close-btn").isVisible().catch(() => false)) {
            await clickAndLog(
              clicks,
              "Close Export Bundle Modal",
              "[data-testid='export-modal-close-btn']",
              page.getByTestId("export-modal-close-btn"),
              "Returned to version history drawer"
            );
          }
        }

        await safeScreenshot(page, shots, "s17.3-05-version-history.png");
        await clickAndLog(
          clicks,
          "Close Version History Drawer",
          "[data-testid='version-drawer-close-btn']",
          page.getByTestId("version-drawer-close-btn"),
          "Closed version history drawer"
        );
      }
    );

    // S17.3-06: Top Nav Drawers (SSOT Patterns, Tournament, Certification, Support, Automations/Settings)
    await runScenario(
      "S17.3-06",
      "Top Nav Drawers: Patterns, Tournament, Certification, Support & Settings",
      ["S17.3-01"],
      async (clicks, shots) => {
        await expect(
          page.getByTestId("workbench-top-nav").locator("[data-testid='contextual-stage-toolbar'][data-toolbar-variant='inline']")
        ).toBeVisible();

        await ensureLiveUserflowScreenOnStage(page);
        if (await page.getByTestId("canvas-components-gallery-btn").isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Open Component Gallery / SSOT Patterns Drawer",
            "[data-testid='canvas-components-gallery-btn']",
            page.getByTestId("canvas-components-gallery-btn"),
            "SSOT Patterns registry expanded"
          );
          await page.keyboard.press("Escape");
        }

        const brainstormBtn = page.getByTestId("canvas-brainstorm-btn");
        if (await brainstormBtn.isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Open Design Tournament Drawer",
            "[data-testid='canvas-brainstorm-btn']",
            brainstormBtn,
            "design-tournament-arena opens",
            {
              verify: async () => {
                await expect(page.getByTestId("design-tournament-arena")).toBeVisible({ timeout: 8000 });
              },
            }
          );
          await clickAndLog(
            clicks,
            "Close Design Tournament Drawer",
            "[data-testid='tournament-drawer-close-btn']",
            page.getByTestId("tournament-drawer-close-btn"),
            "Closed tournament drawer"
          );
        }

        const moreBtn = page.getByTestId("nav-stage-more-btn");
        if (await moreBtn.isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Open Stage More Tools Overflow Menu",
            "[data-testid='nav-stage-more-btn']",
            moreBtn,
            "nav-stage-more-menu opens inside top bar"
          );
        }

        if ((await moreBtn.isVisible().catch(() => false)) && !(await page.getByTestId("nav-certification-btn").isVisible().catch(() => false))) {
          await moreBtn.click();
        }

        if (await page.getByTestId("nav-certification-btn").isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Open Eval Certification Drawer",
            "[data-testid='nav-certification-btn']",
            page.getByTestId("nav-certification-btn"),
            "certification-drawer opens",
            {
              verify: async () => {
                await expect(page.getByTestId("certification-drawer")).toBeVisible({ timeout: 8000 });
              },
            }
          );
          await clickAndLog(
            clicks,
            "Close Eval Certification Drawer",
            "[data-testid='eval-drawer-close-btn']",
            page.getByTestId("eval-drawer-close-btn"),
            "Closed certification drawer"
          );
        }

        if (await page.getByTestId("nav-support-drawer-btn").isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Open Support Request Drawer",
            "[data-testid='nav-support-drawer-btn']",
            page.getByTestId("nav-support-drawer-btn"),
            "Support drawer opens"
          );
          await clickAndLog(
            clicks,
            "Close Support Request Drawer",
            "[data-testid='support-drawer-close-btn']",
            page.getByTestId("support-drawer-close-btn"),
            "Closed support drawer"
          );
        }

        if (await page.getByTestId("sidebar-automations-btn").isVisible().catch(() => false)) {
          const backToWorkbench = page
            .getByTestId("settings-back-to-workbench-btn")
            .or(page.locator("[data-ff-id='settings-modal']").getByRole("button", { name: /Quay lại Workbench|Back to Workbench|Quay lại/i }).first())
            .first();
          await clickAndLog(
            clicks,
            "Navigate to Settings Automations Tab",
            "[data-testid='sidebar-automations-btn']",
            page.getByTestId("sidebar-automations-btn"),
            "Settings Modal / Workspace opened on Automations",
            {
              verify: async () => {
                await expect(backToWorkbench).toBeVisible({ timeout: 8000 });
              },
            }
          );
          await safeScreenshot(page, shots, "s17.3-06-settings-automations.png");
          await clickAndLog(
            clicks,
            "Return from Settings to Workbench",
            "[data-ff-id='settings-modal'] Quay lại Workbench",
            backToWorkbench,
            "Returned to main workbench"
          );
        }
      }
    );

    // S17.3-07: Cross-Check Daemon R37/R38 + Spec-Compiled QC & Waiver State via Readiness Modal
    await runScenario(
      "S17.3-07",
      "Cross-Check R37/R38 Laws of UX Rules & Layer 2 Waiver State",
      ["S17.3-03", "S17.3-05"],
      async (clicks, shots) => {
        try {
          await clickAndLog(
            clicks,
            "Re-open Visual QC Readiness Modal for Layer 1 + Layer 2 verification",
            "[data-testid='nav-visual-qc-btn']",
            page.getByTestId("nav-visual-qc-btn"),
            "project-readiness-panel open"
          );
          await expect(page.getByTestId("qc-layer1-section")).toBeVisible();
          await expect(page.getByTestId("qc-layer2-spec-rules-section")).toBeVisible();
          await expect(page.getByTestId("qc-declared-modes-list")).toBeVisible();
          const evalCount = await page.locator("[data-testid^='spec-rule-eval-']").count();
          expect(evalCount).toBeGreaterThanOrEqual(1);
          clicks.push({
            action: "Verify Layer 2 spec-rule-eval-* rows & declared modes strip",
            selector: "[data-testid^='spec-rule-eval-']",
            destination: `renderedRows=${evalCount}`,
            ok: true,
          });
          const waiverBadgeVisible = await page
            .getByTestId("qc-active-waivers-count")
            .isVisible()
            .catch(() => false);
          clicks.push({
            action: "Check optional qc-active-waivers-count badge (0 waivers in fresh project)",
            selector: "[data-testid='qc-active-waivers-count']",
            destination: waiverBadgeVisible ? "active waivers shown" : "hidden as expected (0 active waivers)",
            ok: true,
          });

          await safeScreenshot(page, shots, "s17.3-07-qc-cross-check.png");
        } finally {
          if (await page.getByTestId("close-readiness-modal-button").isVisible().catch(() => false)) {
            await page.getByTestId("close-readiness-modal-button").click().catch(() => undefined);
          }
        }
      }
    );

    // S17.3-08: Independent Dark/Light Theme Parity & 390x844 Mobile Readiness Sweep
    await runScenario(
      "S17.3-08",
      "Theme Toggle & 390px Mobile Overflow Check on 17.3 Views",
      [],
      async (clicks, shots) => {
        if (page.url() === "about:blank") {
          await bootAuthenticatedSession(page, qaNonce);
        }
        if (await page.getByTestId("sidebar-footer-theme-btn").isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Toggle Theme Dark/Light",
            "[data-testid='sidebar-footer-theme-btn']",
            page.getByTestId("sidebar-footer-theme-btn"),
            "Toggled workbench semantic theme"
          );
          await safeScreenshot(page, shots, "s17.3-08-theme-toggled.png");
          await page.getByTestId("sidebar-footer-theme-btn").click();
        }

        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForTimeout(250);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth
        );
        clicks.push({
          action: "Measure 390x844 horizontal overflow",
          selector: "document.documentElement.scrollWidth",
          destination: `overflowPx=${overflow}`,
          ok: overflow <= 8,
          note: overflow > 8 ? `Horizontal overflow detected: ${overflow}px` : undefined,
        });
        await safeScreenshot(page, shots, "s17.3-08-mobile-390.png");
        await page.setViewportSize({ width: 1440, height: 900 });
        expect(overflow).toBeLessThanOrEqual(8);
      }
    );

    await page
      .evaluate(async () => {
        const bootCap = document.querySelector('meta[name="cowok-boot-cap"]')?.getAttribute("content")?.trim() || "";
        const authRes = await fetch("/api/auth/local-session", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Cowok-Boot-Cap": bootCap, "x-tenant-id": "local-default" },
          body: JSON.stringify({ role: "editor", userId: "qa-exhaustive-17-3-cleanup" }),
        });
        if (!authRes.ok) return;
        const { sessionToken } = (await authRes.json()) as { sessionToken?: string };
        if (!sessionToken) return;
        const hdrs = { Authorization: `Bearer ${sessionToken}`, "X-Cowok-Session-Token": sessionToken, "x-tenant-id": "local-default" };
        const listRes = await fetch("/api/projects", { headers: hdrs });
        if (!listRes.ok) return;
        const projs = (await listRes.json()) as Array<{ id: string; name: string }>;
        for (const p of projs) {
          if (p.name.startsWith("QA-Exhaustive-17.3-")) {
            await fetch(`/api/projects/${p.id}`, { method: "DELETE", headers: hdrs }).catch(() => undefined);
          }
        }
      })
      .catch(() => undefined);

    const rawVideoPath = await page.video()?.path().catch(() => null);
    await context.close();

    let finalVideoFile: string | null = null;
    if (rawVideoPath && fs.existsSync(rawVideoPath)) {
      const targetVideo = path.join(EVIDENCE_DIR, "story-17.3-exhaustive.webm");
      fs.renameSync(rawVideoPath, targetVideo);
      finalVideoFile = targetVideo;
    }

    const bundle: TraceBundle = {
      storyId: "17.3",
      startedAt,
      finishedAt: new Date().toISOString(),
      videoFile: finalVideoFile,
      scenarios,
      telemetry: { pageErrors, consoleErrors, http5xx },
    };
    fs.writeFileSync(TRACE_PATH, JSON.stringify(bundle, null, 2), "utf8");

    const bad = scenarios.filter((s) => s.status !== "PASS");
    expect(http5xx, `Unexpected HTTP 5xx: ${JSON.stringify(http5xx)}`).toHaveLength(0);
    expect(pageErrors, `Unexpected pageErrors: ${JSON.stringify(pageErrors)}`).toHaveLength(0);
    expect(bad, `Failed/Pending scenarios: ${JSON.stringify(bad.map((x) => `${x.id}:${x.status}`))}`).toHaveLength(0);
  });
});
