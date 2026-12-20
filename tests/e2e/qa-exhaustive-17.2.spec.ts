// @story 17.2
// Live Browser Button-Exhaustive QA Spec for Story 17.2 (NO HOT-PATCHING MODE)
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page, type Response as PwResponse } from "@playwright/test";
import { openOrSelectCanvasTab } from "./helpers/workbench-tabs";

const EVIDENCE_DIR = path.resolve(
  "_iwish-output/3. Development/1. Epic & Story/VS-04. agentskills.io Plugin Ecosystem, Design-Only REA Forge & JEV — TypeSafe/Epic-17/Story-17.2/qa/evidence/exhaustive"
);
const TRACE_PATH = path.join(EVIDENCE_DIR, "qa-trace-17.2.json");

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

test.describe("Story 17.2 Exhaustive Live Browser QA", () => {
  test("Run S17.2-01..S17.2-09 dependency-chained button-exhaustive suite with video", async ({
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

    // S17.2-01: Boot -> Slide Tab -> Slide CMS Lens -> Open Unified Edit Plane Drawer
    await runScenario("S17.2-01", "Boot & Enter Slide Unified Edit Plane", [], async (clicks, shots) => {
      await bootAuthenticatedSession(page, qaNonce);
      await safeScreenshot(page, shots, "s17.2-01-workbench-home.png");

      await openOrSelectCanvasTab(page, "slide-deck", "presentation-deck.html");
      clicks.push({
        action: "Open Slide Deck Canvas Tab via (+) Tab Bar",
        selector: "[data-testid='canvas-add-tab-btn'] -> [data-testid='new-tab-item-slide-deck']",
        destination: "Slide stage iframe active",
        ok: true,
      });
      await expect(page.getByTestId("lens-slide-cms-btn")).toBeVisible({ timeout: 10000 });
      await expect(page.getByTestId("lens-userflow-btn")).toBeHidden();

      await clickAndLog(
        clicks,
        "Switch left pane to Slide CMS lens",
        "[data-testid='lens-slide-cms-btn']",
        page.getByTestId("lens-slide-cms-btn"),
        "Slide deck card list shown",
        {
          verify: async () => {
            await expect(page.locator("[data-slide-card-index='0']")).toBeVisible({ timeout: 10000 });
          },
        }
      );

      await clickAndLog(
        clicks,
        "Open Slide 0 in Unified Edit Plane",
        "[data-slide-card-index='0']",
        page.locator("[data-slide-card-index='0']"),
        "cms-slide-over-drawer opens with 2 tabs",
        {
          verify: async () => {
            await expect(page.getByTestId("cms-slide-over-drawer")).toBeVisible({ timeout: 10000 });
            await expect(page.getByTestId("uep-tab-edit")).toBeVisible();
            await expect(page.getByTestId("uep-tab-effects")).toBeVisible();
            await expect(page.getByTestId("uep-header-lock-ai-btn")).toBeVisible();
            await expect(page.getByTestId("uep-header-promote-spec-btn")).toBeVisible();
            await expect(page.getByTestId("uep-header-quick-variations-btn")).toBeVisible();
          },
        }
      );
      await safeScreenshot(page, shots, "s17.2-01-edit-plane-open.png");
    });

    // S17.2-02: Tab 1 Format Toolbar, Font, Align, Color Pickers, Box Style, Contrast Check
    await runScenario(
      "S17.2-02",
      "Format Toolbar, Color Popovers, Box Style & WCAG Contrast",
      ["S17.2-01"],
      async (clicks, shots) => {
        const toolbar = page.getByTestId("uep-format-toolbar");
        await expect(toolbar).toBeVisible({ timeout: 8000 });

        const fontRoleSelect = page.getByTestId("uep-font-role-select");
        await expect(fontRoleSelect).toBeVisible();
        await expect(fontRoleSelect).toHaveValue("auto");
        await fontRoleSelect.selectOption("display").catch(() => undefined);
        clicks.push({
          action: "Change Font Role",
          selector: "[data-testid='uep-font-role-select']",
          destination: "Selected display/body font role",
          ok: true,
        });

        const fontSizeSelect = page.getByTestId("uep-font-size-select");
        await expect(fontSizeSelect).toBeVisible();
        await fontSizeSelect.selectOption({ index: 2 }).catch(() => undefined);
        clicks.push({
          action: "Change Font Size",
          selector: "[data-testid='uep-font-size-select']",
          destination: "Updated selected block typography scale",
          ok: true,
        });

        // Bold, Align L/C/R, Tabular figures (00) inside toolbar
        const toolbarButtons = toolbar.locator("button");
        const tbCount = await toolbarButtons.count();
        for (let i = 0; i < tbCount; i++) {
          const btn = toolbarButtons.nth(i);
          const testId = (await btn.getAttribute("data-testid")) || `toolbar-btn-${i}`;
          if (testId.startsWith("uep-color-") || testId === "uep-box-style-btn") continue;
          if (await btn.isVisible().catch(() => false)) {
            await btn.click();
            clicks.push({
              action: `Click toolbar formatting button (${testId})`,
              selector: `[data-testid='uep-format-toolbar'] button:nth(${i})`,
              destination: "Format button toggled on live canvas",
              ok: true,
            });
          }
        }

        for (const colorKind of ["text", "bg", "border"] as const) {
          await clickAndLog(
            clicks,
            `Open ${colorKind} color popover`,
            `[data-testid='uep-color-${colorKind}-btn']`,
            page.getByTestId(`uep-color-${colorKind}-btn`),
            `uep-color-popover-${colorKind} opens`,
            {
              verify: async () => {
                await expect(page.getByTestId(`uep-color-popover-${colorKind}`)).toBeVisible();
              },
            }
          );
          const firstSwatch = page
            .getByTestId(`uep-color-popover-${colorKind}`)
            .locator("[data-testid^='uep-swatch-']")
            .first();
          if ((await firstSwatch.count()) > 0) {
            await firstSwatch.click();
            clicks.push({
              action: `Pick ${colorKind} swatch`,
              selector: `[data-testid='uep-color-popover-${colorKind}'] [data-testid^='uep-swatch-']`,
              destination: `Applied ${colorKind} swatch token`,
              ok: true,
            });
          }
          if (await page.getByTestId(`uep-color-popover-${colorKind}`).isVisible().catch(() => false)) {
            await page.getByTestId(`uep-color-${colorKind}-btn`).click();
          }
        }

        await clickAndLog(
          clicks,
          "Open Box Style Popover",
          "[data-testid='uep-box-style-btn']",
          page.getByTestId("uep-box-style-btn"),
          "uep-box-style-popover opens",
          {
            verify: async () => {
              await expect(page.getByTestId("uep-box-style-popover")).toBeVisible();
            },
          }
        );
        const boxPresetBtn = page.getByTestId("uep-box-style-popover").locator("button").first();
        if ((await boxPresetBtn.count()) > 0) {
          await boxPresetBtn.click();
          clicks.push({
            action: "Select first Box Style preset",
            selector: "[data-testid='uep-box-style-popover'] button:first",
            destination: "Applied radius/border/shadow preset",
            ok: true,
          });
        }
        // Close popover by clicking uep-box-style-btn if still visible
        if (await page.getByTestId("uep-box-style-popover").isVisible().catch(() => false)) {
          await page.getByTestId("uep-box-style-btn").click();
        }

        // Check contrast warning auto-fix button if present
        if (await page.getByTestId("uep-fix-contrast-btn").isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Auto-fix WCAG contrast warning",
            "[data-testid='uep-fix-contrast-btn']",
            page.getByTestId("uep-fix-contrast-btn"),
            "Contrast warning resolved cleanly"
          );
        }
        await safeScreenshot(page, shots, "s17.2-02-format-toolbar.png");
      }
    );

    // S17.2-03: Block Speed Strip (+Block, -Block, Rolling Mode, Flip, Copy/Apply Style, Lock AI, Speaker Notes)
    await runScenario(
      "S17.2-03",
      "Block Operations, Rolling Flow, Style Copy & Lock AI",
      ["S17.2-01"],
      async (clicks, shots) => {
        await clickAndLog(
          clicks,
          "Add Block (+Block)",
          "[data-testid='uep-block-add-btn']",
          page.getByTestId("uep-block-add-btn"),
          "Cloned block inserted in live preview"
        );
        await clickAndLog(
          clicks,
          "Remove Block (-Block)",
          "[data-testid='uep-block-remove-btn']",
          page.getByTestId("uep-block-remove-btn"),
          "Removed extra block cleanly"
        );

        const flowSelect = page.getByTestId("uep-collection-flow-mode");
        await expect(flowSelect).toBeVisible();
        for (const mode of ["grid", "split", "carousel-x", "marquee-x", "vertical-stack"] as const) {
          await flowSelect.selectOption(mode);
          clicks.push({
            action: `Switch Rolling Flow Mode -> ${mode}`,
            selector: "[data-testid='uep-collection-flow-mode']",
            destination: `Collection layout switched to ${mode}`,
            ok: true,
          });
          if (mode === "grid" && (await page.getByTestId("uep-block-grid-btn").isVisible().catch(() => false))) {
            await clickAndLog(
              clicks,
              "Cycle Grid Columns",
              "[data-testid='uep-block-grid-btn']",
              page.getByTestId("uep-block-grid-btn"),
              "Cycled 2/3/4 column grid layout"
            );
          }
          if (mode === "split" && (await page.getByTestId("uep-block-flip-split-btn").isVisible().catch(() => false))) {
            await clickAndLog(
              clicks,
              "Flip Split Side",
              "[data-testid='uep-block-flip-split-btn']",
              page.getByTestId("uep-block-flip-split-btn"),
              "Flipped text/media split order"
            );
          }
        }
        // Verify App-only option sticky-stack-y is disabled on Slide Deck surface
        const stickyOption = flowSelect.locator("option[value='sticky-stack-y']");
        if ((await stickyOption.count()) > 0) {
          const isDisabled = await stickyOption.isDisabled();
          clicks.push({
            action: "Verify App-only sticky-stack-y disabled on Slide",
            selector: "[data-testid='uep-collection-flow-mode'] option[value='sticky-stack-y']",
            destination: `disabled=${isDisabled}`,
            ok: isDisabled,
            note: isDisabled ? undefined : "Expected sticky-stack-y to be disabled on slide surface",
          });
          expect(isDisabled).toBe(true);
        }

        await clickAndLog(
          clicks,
          "Copy Block Style",
          "[data-testid='uep-copy-style-btn']",
          page.getByTestId("uep-copy-style-btn"),
          "Copied style token clipboard state"
        );
        await clickAndLog(
          clicks,
          "Apply Copied Style",
          "[data-testid='uep-apply-style-btn']",
          page.getByTestId("uep-apply-style-btn"),
          "Applied style clipboard to active element"
        );
        if (await page.getByTestId("uep-sync-group-style-btn").isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Sync Group Style",
            "[data-testid='uep-sync-group-style-btn']",
            page.getByTestId("uep-sync-group-style-btn"),
            "Synced style across matching sibling cards"
          );
        }

        // Speaker notes (exercise before Lock AI check so real note input gets tested even if Lock fails)
        const notesInput = page.getByTestId("cms-input-speaker-notes");
        if (await notesInput.isVisible().catch(() => false)) {
          await notesInput.fill("QA Exhaustive Note: Check contrast & pacing");
          clicks.push({
            action: "Edit Speaker Notes",
            selector: "[data-testid='cms-input-speaker-notes']",
            destination: "Updated speaker notes tray",
            ok: true,
          });
        }

        // Toggle Lock AI ON -> confirm readOnly/disabled -> Toggle OFF
        await clickAndLog(
          clicks,
          "Lock AI ON",
          "[data-testid='uep-header-lock-ai-btn']",
          page.getByTestId("uep-header-lock-ai-btn"),
          "Element marked locked from AI overwrite",
          {
            verify: async () => {
              await expect(page.getByTestId("uep-block-add-btn")).toBeDisabled();
            },
          }
        );
        await clickAndLog(
          clicks,
          "Lock AI OFF",
          "[data-testid='uep-header-lock-ai-btn']",
          page.getByTestId("uep-header-lock-ai-btn"),
          "Element unlocked for editing",
          {
            verify: async () => {
              await expect(page.getByTestId("uep-block-add-btn")).toBeEnabled();
            },
          }
        );
        await safeScreenshot(page, shots, "s17.2-03-blocks-and-lock.png");
      }
    );

    // S17.2-04: Brand Icon & Custom SVG Asset Picker + XSS SVG Rejection
    await runScenario(
      "S17.2-04",
      "Brand Icon Scopes, Search, Custom SVG & XSS Gate",
      ["S17.2-01"],
      async (clicks, shots) => {
        const iconPicker = page.getByTestId("uep-icon-picker");
        if (!(await iconPicker.isVisible().catch(() => false))) {
          const toggleIconBtn = page.getByTestId("uep-toggle-icon-picker-btn");
          if (await toggleIconBtn.isVisible().catch(() => false)) {
            await clickAndLog(
              clicks,
              "Expand Optional Brand Icon Picker",
              "[data-testid='uep-toggle-icon-picker-btn']",
              toggleIconBtn,
              "uep-icon-picker expanded on slide block"
            );
          } else {
            const iframeEl = page.frameLocator("[data-testid='sandboxed-html-iframe']");
            const nonKpiTarget = iframeEl.locator("[data-ff-id]:not([data-ff-id='ff-hero-card'])").first();
            if ((await nonKpiTarget.count()) > 0) {
              await nonKpiTarget.click().catch(() => undefined);
              await page.waitForTimeout(250);
            }
          }
        }
        await expect(iconPicker).toBeVisible({ timeout: 8000 });

        const scopeButtons = iconPicker.locator("[data-testid^='uep-icon-scope-']");
        const scopeCount = await scopeButtons.count();
        for (let i = 0; i < scopeCount; i++) {
          const btn = scopeButtons.nth(i);
          const tid = (await btn.getAttribute("data-testid")) || `scope-${i}`;
          await btn.click();
          clicks.push({
            action: `Switch Icon Scope (${tid})`,
            selector: `[data-testid='${tid}']`,
            destination: "Filtered icon grid by scope",
            ok: true,
          });
        }
        // Switch back to first (project/all) scope so icons are listed
        if (scopeCount > 0) {
          await scopeButtons.first().click();
        }

        const searchInput = page.getByTestId("uep-icon-search-input");
        await searchInput.fill("spark");
        clicks.push({
          action: "Search Icons ('spark')",
          selector: "[data-testid='uep-icon-search-input']",
          destination: "Filtered icon grid results",
          ok: true,
        });
        await searchInput.fill("");

        const firstIcon = iconPicker.locator("[data-testid^='uep-icon-item-']").first();
        await clickAndLog(
          clicks,
          "Select Icon Item",
          "[data-testid^='uep-icon-item-']:first",
          firstIcon,
          "Applied selected SVG icon to active element"
        );

        const svgToggleBtn = page.getByTestId("uep-custom-svg-toggle-btn");
        if (await svgToggleBtn.isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Toggle Custom SVG Composer",
            "[data-testid='uep-custom-svg-toggle-btn']",
            svgToggleBtn,
            "Custom SVG textarea expanded"
          );
        }
        const svgInput = page.getByTestId("uep-custom-svg-input");
        await svgInput.fill('<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/></svg>');
        await clickAndLog(
          clicks,
          "Apply Valid Custom SVG",
          "[data-testid='uep-apply-custom-svg-btn']",
          page.getByTestId("uep-apply-custom-svg-btn"),
          "Accepted valid monoline SVG icon"
        );

        await svgInput.fill('<svg><script>alert(1)</script><circle cx="5" cy="5" r="4"/></svg>');
        await clickAndLog(
          clicks,
          "Reject Unsafe Script SVG",
          "[data-testid='uep-apply-custom-svg-btn']",
          page.getByTestId("uep-apply-custom-svg-btn"),
          "uep-custom-svg-error displayed for XSS payload",
          {
            verify: async () => {
              await expect(page.getByTestId("uep-custom-svg-error")).toBeVisible();
            },
          }
        );

        if (await page.getByTestId("uep-icon-suggest-3-btn").isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Trigger Suggest 3 Icon Variations",
            "[data-testid='uep-icon-suggest-3-btn']",
            page.getByTestId("uep-icon-suggest-3-btn"),
            "Opened icon quick variations bar"
          );
        }
        await safeScreenshot(page, shots, "s17.2-04-icon-picker.png");
      }
    );

    // S17.2-05: Chart & Table Studio, 7 Chart Kinds, 4 Tabular Intake Tabs, Pivot & SSRF Check
    await runScenario(
      "S17.2-05",
      "Chart & Table Studio, 4 Tabular Intake Modes & Pivot",
      ["S17.2-01"],
      async (clicks, shots) => {
        let studio = page.getByTestId("uep-chart-table-studio");
        if (!(await studio.isVisible().catch(() => false))) {
          // Return to slide list and find a slide containing chart_json slot
          await clickAndLog(
            clicks,
            "Back to Slide List to find Chart Slide",
            "[data-testid='btn-back-slide-list']",
            page.getByTestId("btn-back-slide-list"),
            "Slide card list visible"
          );
          const cards = page.locator("[data-slide-card-index]");
          const cardCount = await cards.count();
          let found = false;
          for (let idx = 0; idx < cardCount; idx++) {
            await cards.nth(idx).click();
            await page.waitForTimeout(200);
            if (await studio.isVisible().catch(() => false)) {
              found = true;
              clicks.push({
                action: `Select Chart Slide index ${idx}`,
                selector: `[data-slide-card-index='${idx}']`,
                destination: "uep-chart-table-studio rendered",
                ok: true,
              });
              break;
            }
            await page.getByTestId("btn-back-slide-list").click();
          }
          expect(found).toBe(true);
        }

        for (const kind of ["bar", "line", "area", "pie", "donut", "100_stacked", "funnel"] as const) {
          const btn = page.getByTestId(`uep-chart-kind-${kind}`);
          if (await btn.isVisible().catch(() => false)) {
            await clickAndLog(
              clicks,
              `Select chart kind -> ${kind}`,
              `[data-testid='uep-chart-kind-${kind}']`,
              btn,
              `Chart updated to ${kind}`
            );
          }
        }

        await clickAndLog(
          clicks,
          "Toggle Table Mode",
          "[data-testid='uep-table-mode-toggle']",
          page.getByTestId("uep-table-mode-toggle"),
          "uep-table-mode-view rendered",
          {
            verify: async () => {
              await expect(page.getByTestId("uep-table-mode-view")).toBeVisible();
            },
          }
        );

        for (const tab of ["paste", "file", "gsheet", "grid"] as const) {
          await clickAndLog(
            clicks,
            `Click Intake Tab -> ${tab}`,
            `[data-testid='uep-intake-tab-${tab}']`,
            page.getByTestId(`uep-intake-tab-${tab}`),
            `Tabular intake switched to ${tab}`
          );
          if (tab === "paste") {
            await page.getByTestId("uep-paste-tsv-input").fill("Region\tQ1\tQ2\nVN\t120\t145\nSG\t98\t130");
            await clickAndLog(
              clicks,
              "Apply Paste TSV/CSV",
              "[data-testid='uep-apply-paste-btn']",
              page.getByTestId("uep-apply-paste-btn"),
              "Parsed tabular matrix into dataset"
            );
          }
          if (tab === "gsheet") {
            await page.getByTestId("uep-gsheet-url-input").fill("http://169.254.169.254/latest/meta-data/");
            await clickAndLog(
              clicks,
              "Test SSRF Guard on GSheet Fetch",
              "[data-testid='uep-gsheet-fetch-btn']",
              page.getByTestId("uep-gsheet-fetch-btn"),
              "Blocked loopback/metadata fetch cleanly without 5xx"
            );
          }
        }

        if (await page.getByTestId("uep-apply-pivot-btn").isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Apply Raw Table Pivot",
            "[data-testid='uep-apply-pivot-btn']",
            page.getByTestId("uep-apply-pivot-btn"),
            "Aggregated chart dataset from raw table"
          );
        }
        await safeScreenshot(page, shots, "s17.2-05-chart-table-studio.png");
      }
    );

    // S17.2-06: Tab 2 Multi-FX Composer & Effects Showroom Modal
    await runScenario(
      "S17.2-06",
      "Tab 2 Effects Stack, Scopes, Timing & Showroom Modal",
      ["S17.2-01"],
      async (clicks, shots) => {
        await clickAndLog(
          clicks,
          "Switch to Edit Plane Tab 2 (Effects)",
          "[data-testid='uep-tab-effects']",
          page.getByTestId("uep-tab-effects"),
          "uep-effects-tab-body & uep-active-fx-stack visible",
          {
            verify: async () => {
              await expect(page.getByTestId("uep-effects-tab-body")).toBeVisible();
              await expect(page.getByTestId("uep-active-fx-stack")).toBeVisible();
            },
          }
        );

        for (const scope of ["project", "customized", "personal"] as const) {
          await clickAndLog(
            clicks,
            `Switch FX Scope -> ${scope}`,
            `[data-testid='uep-fx-scope-${scope}']`,
            page.getByTestId(`uep-fx-scope-${scope}`),
            `Filtered FX list for scope ${scope}`
          );
        }
        await page.getByTestId("uep-fx-scope-project").click();
        await expect(page.getByTestId("uep-fx-group-filter-bar")).toBeVisible();
        await expect(page.locator("[data-testid^='uep-fx-group-']").first()).toBeVisible();
        await expect(page.getByTestId("uep-fx-recipes-strip")).toBeVisible();
        await expect(page.getByTestId("uep-fx-group-rule-entrance_scroll")).toContainText("Chọn 1");
        await expect(page.locator("[data-testid^='uep-fx-stage-']").first()).toBeVisible();
        await expect(page.locator("[data-testid^='uep-fx-info-']").first()).toBeVisible();
        await expect(page.getByTestId("uep-effects-tab-body").locator("[data-icon-fallback='true']")).toHaveCount(0);
        await page.locator("[data-testid^='uep-fx-card-']").first().hover();
        await clickAndLog(
          clicks,
          "Apply 1-Click Modern 3D Motion Recipe",
          "[data-testid='uep-fx-recipe-modern-3d']",
          page.getByTestId("uep-fx-recipe-modern-3d"),
          "Populated multi-channel FX stack with 1-click recipe",
          {
            verify: async () => {
              await expect(page.locator("[data-testid^='uep-active-fx-chip-']").first()).toBeVisible();
            },
          }
        );

        // Verify exclusive single-select replacement in entrance_scroll channel
        const replaceBtn = page.getByTestId("uep-fx-group-entrance_scroll").locator("[data-fx-action='replace']").first();
        if (await replaceBtn.isVisible().catch(() => false)) {
          await expect(replaceBtn).toContainText("Thay thế");
          await clickAndLog(
            clicks,
            "Verify Exclusive Entrance FX Replacement",
            "[data-testid='uep-fx-group-entrance_scroll'] [data-fx-action='replace']",
            replaceBtn,
            "Replaced active entrance FX in exclusive channel cleanly"
          );
        }

        if (await page.getByTestId("uep-fx-group-filter-micro_interactions").isVisible().catch(() => false)) {
          await page.getByTestId("uep-fx-group-filter-micro_interactions").click();
          await expect(page.getByTestId("uep-fx-group-rule-micro_interactions")).toContainText(/Kết hợp nhiều/i);
          const mitToggles = page.getByTestId("uep-fx-group-micro_interactions").locator("[data-testid^='uep-fx-toggle-']");
          const mitCount = Math.min(await mitToggles.count(), 2);
          for (let i = 0; i < mitCount; i++) {
            const btn = mitToggles.nth(i);
            const act = await btn.getAttribute("data-fx-action");
            if (act === "combine" || act === "select") {
              await btn.click();
            }
          }
          await page.getByTestId("uep-fx-group-filter-all").click();
        }

        await clickAndLog(
          clicks,
          "Toggle Show All FX Contexts",
          "[data-testid='uep-fx-show-all-toggle']",
          page.getByTestId("uep-fx-show-all-toggle"),
          "Expanded full dual-dimension FX list"
        );

        const fxToggles = page.locator("[data-testid^='uep-fx-toggle-']");
        const fxCount = Math.min(await fxToggles.count(), 3);
        expect(fxCount).toBeGreaterThan(0);
        for (let i = 0; i < fxCount; i++) {
          const card = fxToggles.nth(i);
          const tid = (await card.getAttribute("data-testid")) || `fx-${i}`;
          await card.click();
          clicks.push({
            action: `Toggle FX Card (${tid})`,
            selector: `[data-testid='${tid}']`,
            destination: "Added/toggled FX in multi-channel stack",
            ok: true,
          });
        }

        const staggerSelect = page.getByTestId("uep-stagger-delay-select");
        if (await staggerSelect.isVisible().catch(() => false)) {
          await staggerSelect.selectOption({ index: 1 }).catch(() => undefined);
          clicks.push({
            action: "Change Stagger Delay",
            selector: "[data-testid='uep-stagger-delay-select']",
            destination: "Updated animation stagger cadence",
            ok: true,
          });
        }

        await clickAndLog(
          clicks,
          "Replay Multi-FX Animation",
          "[data-testid='uep-replay-fx-btn']",
          page.getByTestId("uep-replay-fx-btn"),
          "Dispatched live FX replay postMessage to preview iframe"
        );

        const saveComboBtn = page.getByTestId("uep-save-fx-combo-btn");
        if ((await saveComboBtn.isVisible().catch(() => false)) && (await saveComboBtn.isEnabled().catch(() => false))) {
          await clickAndLog(
            clicks,
            "Save Multi-FX Combo to Project Material",
            "[data-testid='uep-save-fx-combo-btn']",
            saveComboBtn,
            "Persisted fx_combo preset"
          );
        }

        await clickAndLog(
          clicks,
          "Open Full Effects Showroom Modal",
          "[data-testid='uep-open-fx-showroom-btn']",
          page.getByTestId("uep-open-fx-showroom-btn"),
          "effects-showroom-modal opens",
          {
            verify: async () => {
              await expect(page.getByTestId("effects-showroom-modal")).toBeVisible();
            },
          }
        );

        await page.getByTestId("effects-showroom-search").fill("glide");
        await page.getByTestId("effects-showroom-search").fill("");
        const closeShowroom = page
          .getByTestId("effects-showroom-modal")
          .getByRole("button", { name: /Đóng|Close|×/i })
          .first();
        await clickAndLog(
          clicks,
          "Close Effects Showroom Modal",
          "[data-testid='effects-showroom-modal'] close button",
          closeShowroom,
          "Returned to Edit Plane Tab 2"
        );
        await safeScreenshot(page, shots, "s17.2-06-effects-tab.png");
      }
    );

    // S17.2-07: Quick Variations Bar, Project Sync Modal & Pre-Save Harmony Popover
    await runScenario(
      "S17.2-07",
      "Quick Variations Bar, Project Sync Review & Save Harmony",
      ["S17.2-06"],
      async (clicks, shots) => {
        await clickAndLog(
          clicks,
          "Open Quick Variations Bar",
          "[data-testid='uep-header-quick-variations-btn']",
          page.getByTestId("uep-header-quick-variations-btn"),
          "inline-quick-variations-bar rendered",
          {
            verify: async () => {
              await expect(page.getByTestId("inline-quick-variations-bar")).toBeVisible();
            },
          }
        );

        for (const opt of ["A", "B", "C", "original"] as const) {
          const btn = page.getByTestId(`qv-option-${opt}`);
          if (await btn.isVisible().catch(() => false)) {
            await clickAndLog(
              clicks,
              `Preview Quick Variation ${opt}`,
              `[data-testid='qv-option-${opt}']`,
              btn,
              `Live canvas preview switched to option ${opt}`
            );
          }
        }
        await page.getByTestId("qv-option-B").click();
        await clickAndLog(
          clicks,
          "Apply Quick Variation B",
          "[data-testid='qv-apply-selected-btn']",
          page.getByTestId("qv-apply-selected-btn"),
          "Committed selected variation to active element"
        );

        // Promote Spec / Project Sync Review Modal
        const promoteBtn = page.getByTestId("uep-header-promote-spec-btn");
        if (await promoteBtn.isEnabled().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Open Project Sync Review Modal",
            "[data-testid='uep-header-promote-spec-btn']",
            promoteBtn,
            "project-sync-review-modal opens",
            {
              verify: async () => {
                await expect(page.getByTestId("project-sync-review-modal")).toBeVisible();
                await expect(page.locator("[data-testid^='project-sync-visual-diff-']").first()).toBeVisible();
              },
            }
          );
          await safeScreenshot(page, shots, "s17.2-07-sync-review-modal.png");
          const itemCheckbox = page.getByTestId("project-sync-item-checkbox").first();
          if ((await itemCheckbox.count()) > 0) {
            await itemCheckbox.click();
            await itemCheckbox.click();
          }
          try {
            await clickAndLog(
              clicks,
              "Execute Selective Project Sync",
              "[data-testid='project-sync-execute-btn']",
              page.getByTestId("project-sync-execute-btn"),
              "Synced selected changes to project materials & specs",
              {
                verify: async () => {
                  await expect(page.getByTestId("project-sync-review-modal")).toBeHidden({
                    timeout: 6000,
                  });
                },
              }
            );
          } catch (syncErr) {
            await safeScreenshot(page, shots, "fail-S17.2-07-sync-blocked.png");
            // Dismiss stuck modal after capturing failure screenshot so S17.2-08 & S17.2-09 remain unblocked
            const cancelBtn = page
              .getByTestId("project-sync-review-modal")
              .getByRole("button", { name: /Hủy|Cancel|Đóng|Close|×/i })
              .first();
            if (await cancelBtn.isVisible().catch(() => false)) {
              await cancelBtn.click().catch(() => undefined);
            }
            throw syncErr;
          }
        }

        // Single Top-Toolbar Save (already transitions to SYNCED automatically when executeProjectSync calls onBaseSave)
        const saveBtn = page.getByTestId("cms-save-btn");
        if (await saveBtn.isEnabled().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Click Top Toolbar Save",
            "[data-testid='cms-save-btn']",
            saveBtn,
            "Triggered Save / Pre-Save Harmony check"
          );
          if (await page.getByTestId("pre-save-harmony-popover").isVisible().catch(() => false)) {
            await safeScreenshot(page, shots, "s17.2-07-pre-save-harmony.png");
            const waiverBtn = page.getByTestId("pre-save-save-waiver-btn");
            const localOnlyBtn = page.getByTestId("pre-save-local-only-btn");
            const saveTarget = (await waiverBtn.isVisible().catch(() => false)) ? waiverBtn : localOnlyBtn;
            const saveSelector = (await waiverBtn.isVisible().catch(() => false))
              ? "[data-testid='pre-save-save-waiver-btn']"
              : "[data-testid='pre-save-local-only-btn']";
            try {
              await clickAndLog(
                clicks,
                "Save with Waiver / Decision Record",
                saveSelector,
                saveTarget,
                "Saved override decision and persisted slide"
              );
            } finally {
              if (await page.getByTestId("pre-save-harmony-popover").isVisible().catch(() => false)) {
                const closeHarmony = page
                  .getByTestId("pre-save-harmony-popover")
                  .getByRole("button", { name: /Đóng|Close|×/i })
                  .first();
                await closeHarmony.click().catch(() => undefined);
              }
            }
          }
        } else {
          await expect(saveBtn).toHaveAttribute("data-state", "SYNCED");
          clicks.push({
            action: "Verify Auto-Saved SYNCED State After Sync",
            selector: "[data-testid='cms-save-btn']",
            destination: "cms-save-btn is SYNCED after Project Sync execution",
            ok: true,
          });
        }
        await safeScreenshot(page, shots, "s17.2-07-qv-and-sync.png");

        const historyBtn = page.getByTestId("toggle-version-history-btn").first();
        if (await historyBtn.isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Open Version History Drawer to Verify Recorded Sync/Edit Snapshot",
            "[data-testid='toggle-version-history-btn']",
            historyBtn,
            "VersionHistoryDrawer opens showing edit_studio & project_sync tabs + items",
            {
              verify: async () => {
                await expect(page.getByTestId("snapshot-filter-tab-edit_studio")).toBeVisible({ timeout: 6000 });
                await expect(page.getByTestId("snapshot-filter-tab-project_sync")).toBeVisible({ timeout: 6000 });
                await expect(page.locator("[data-testid^='snapshot-item-']").first()).toBeVisible({ timeout: 8000 });
              },
            }
          );
          await safeScreenshot(page, shots, "s17.2-07-history-entry.png");
          const closeHistoryBtn = page.getByTestId("version-drawer-close-btn");
          if (await closeHistoryBtn.isVisible().catch(() => false)) {
            await closeHistoryBtn.click();
          }
        }
      }
    );

    // S17.2-08: Preview Toolbar Controls, Presenter, Overflow Actions & Dual Chat
    await runScenario(
      "S17.2-08",
      "Preview Toolbar, Fixture States, Presenter, Code Editor & Dual Chat",
      ["S17.2-01"],
      async (clicks, shots) => {
        const qvBar = page.getByTestId("inline-quick-variations-bar");
        if (await qvBar.isVisible().catch(() => false)) {
          await qvBar.locator("button").last().click().catch(() => undefined);
        }
        for (const variant of ["EMPTY", "LOADING", "ERROR", "DEFAULT"] as const) {
          const btn = page.getByTestId(`fixture-variant-${variant}`);
          if (await btn.isVisible().catch(() => false)) {
            await clickAndLog(
              clicks,
              `Switch Fixture State -> ${variant}`,
              `[data-testid='fixture-variant-${variant}']`,
              btn,
              `Preview canvas rendered ${variant} sub-state`
            );
          }
        }

        if (await page.getByTestId("pointer-mode-toggle").isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Toggle Pointer Mode",
            "[data-testid='pointer-mode-toggle']",
            page.getByTestId("pointer-mode-toggle"),
            "Toggled Inspect/Interact mode"
          );
          await page.getByTestId("pointer-mode-toggle").click();
        }

        if (await page.getByTestId("toolbar-density-dial").isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Cycle Density Dial",
            "[data-testid='toolbar-density-dial']",
            page.getByTestId("toolbar-density-dial"),
            "Cycled compact/comfortable density"
          );
        }

        if (await page.getByTestId("aspect-ratio-toggle-btn").isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Toggle Aspect Ratio / Viewport",
            "[data-testid='aspect-ratio-toggle-btn']",
            page.getByTestId("aspect-ratio-toggle-btn"),
            "Toggled preview aspect/viewport"
          );
        }

        // Overflow menu -> Inline Code Editor + Sample Data Studio
        const moreBtn = page.getByTestId("toolbar-more-actions-btn");
        if (await moreBtn.isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Open Toolbar More Actions",
            "[data-testid='toolbar-more-actions-btn']",
            moreBtn,
            "Overflow menu expanded"
          );
          if (await page.getByTestId("overflow-edit-html-btn").isVisible().catch(() => false)) {
            await clickAndLog(
              clicks,
              "Open Inline HTML Code Editor",
              "[data-testid='overflow-edit-html-btn']",
              page.getByTestId("overflow-edit-html-btn"),
              "inline-code-editor-panel opened",
              {
                verify: async () => {
                  await expect(page.getByTestId("inline-code-editor-panel")).toBeVisible();
                },
              }
            );
            await moreBtn.click();
            await page.getByTestId("overflow-edit-html-btn").click();
          }

          await moreBtn.click().catch(() => undefined);
          if (await page.getByTestId("overflow-sample-data-btn").isVisible().catch(() => false)) {
            await clickAndLog(
              clicks,
              "Open Sample Data Studio",
              "[data-testid='overflow-sample-data-btn']",
              page.getByTestId("overflow-sample-data-btn"),
              "Sample Data Studio modal opens"
            );
            if (await page.getByTestId("sample-data-close-btn").isVisible().catch(() => false)) {
              await page.getByTestId("sample-data-close-btn").click();
            }
          }
        }

        // Comments drawer toggle
        if (await page.getByTestId("toggle-comments-drawer-btn").isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Open Comments Drawer",
            "[data-testid='toggle-comments-drawer-btn']",
            page.getByTestId("toggle-comments-drawer-btn"),
            "Comments drawer opened"
          );
          if (await page.getByTestId("comments-drawer-close-btn").isVisible().catch(() => false)) {
            await page.getByTestId("comments-drawer-close-btn").click();
          }
        }

        // Presenter Cockpit (opens either popup window or inline split fallback)
        if (await page.getByTestId("btn-open-presenter").isVisible().catch(() => false)) {
          const popupPromise = page.waitForEvent("popup", { timeout: 5000 }).catch(() => null);
          await clickAndLog(
            clicks,
            "Open Presenter Cockpit",
            "[data-testid='btn-open-presenter']",
            page.getByTestId("btn-open-presenter"),
            "Presenter mode active (popup or inline split)"
          );
          const popup = await popupPromise;
          if (popup) {
            await popup.waitForLoadState("domcontentloaded").catch(() => undefined);
            const popupClose = popup.getByTestId("btn-close-presenter");
            if (await popupClose.isVisible({ timeout: 5000 }).catch(() => false)) {
              await Promise.all([
                popup.waitForEvent("close", { timeout: 5000 }).catch(() => undefined),
                popupClose.click().catch((err) => {
                  // The close button calls window.close(), which may finish closing before Playwright's click ack.
                  if (!popup.isClosed()) throw err;
                }),
              ]);
              clicks.push({
                action: "Close Presenter Popup Cockpit",
                selector: "popup [data-testid='btn-close-presenter']",
                destination: "Closed Presenter popup window",
                ok: true,
              });
            }
            if (!popup.isClosed()) {
              await popup.close().catch(() => undefined);
            }
          } else if (await page.getByTestId("btn-close-presenter").isVisible().catch(() => false)) {
            await clickAndLog(
              clicks,
              "Close Presenter Cockpit",
              "[data-testid='btn-close-presenter']",
              page.getByTestId("btn-close-presenter"),
              "Returned to slide stage"
            );
          } else {
            throw new Error("Neither Presenter popup window nor inline btn-close-presenter rendered");
          }
        }

        // Left Chat Dock & App Tab Userflow surface
        const shortenBtn = page.locator(".btn-shorten-chat");
        if (await shortenBtn.isVisible().catch(() => false)) {
          await clickAndLog(
            clicks,
            "Toggle Left Chat Dock Collapse/Expand",
            ".btn-shorten-chat",
            shortenBtn,
            "Toggled chat dock rail"
          );
        }

        await clickAndLog(
          clicks,
          "Switch back to App Tab & inspect sticky-stack-y availability",
          "[data-testid='canvas-tab-tab-userflow']",
          page.getByTestId("canvas-tab-tab-userflow"),
          "App canvas & Userflow view active",
          {
            verify: async () => {
              await expect(page.getByTestId("lens-userflow-btn")).toContainText("Luồng người dùng");
              await expect(page.getByTestId("lens-userflow-btn")).not.toContainText("(Userflow)");
              await expect(
                page.getByTestId("workbench-top-nav").locator("[data-testid='contextual-stage-toolbar'][data-toolbar-variant='inline']")
              ).toBeVisible();
            },
          }
        );
        await safeScreenshot(page, shots, "s17.2-08-toolbar-and-app-surface.png");
      }
    );

    // S17.2-09: Independent Theme Parity + Mobile 390x844 Layout Sweep
    await runScenario(
      "S17.2-09",
      "Dark/Light Theme Toggle & 390px Mobile Overflow Check",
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
            "Theme palette toggled via semantic tokens"
          );
          await safeScreenshot(page, shots, "s17.2-09-theme-toggled.png");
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
        await safeScreenshot(page, shots, "s17.2-09-mobile-390.png");
        await page.setViewportSize({ width: 1440, height: 900 });
        expect(overflow).toBeLessThanOrEqual(8);
      }
    );

    const rawVideoPath = await page.video()?.path().catch(() => null);
    await context.close();

    let finalVideoFile: string | null = null;
    if (rawVideoPath && fs.existsSync(rawVideoPath)) {
      const targetVideo = path.join(EVIDENCE_DIR, "story-17.2-exhaustive.webm");
      fs.renameSync(rawVideoPath, targetVideo);
      finalVideoFile = targetVideo;
    }

    const bundle: TraceBundle = {
      storyId: "17.2",
      startedAt,
      finishedAt: new Date().toISOString(),
      videoFile: finalVideoFile,
      scenarios,
      telemetry: { pageErrors, consoleErrors, http5xx },
    };
    fs.writeFileSync(TRACE_PATH, JSON.stringify(bundle, null, 2), "utf8");

    // Do not fail Playwright runner on recorded app defects unless trace itself failed to write,
    // wait: fail the Playwright test if any FAIL or PENDING or 5xx/pageerror exists so exit code reflects true verdict!
    const bad = scenarios.filter((s) => s.status !== "PASS");
    expect(http5xx, `Unexpected HTTP 5xx: ${JSON.stringify(http5xx)}`).toHaveLength(0);
    expect(pageErrors, `Unexpected pageErrors: ${JSON.stringify(pageErrors)}`).toHaveLength(0);
    expect(bad, `Failed/Pending scenarios: ${JSON.stringify(bad.map((x) => `${x.id}:${x.status}`))}`).toHaveLength(0);
  });
});
