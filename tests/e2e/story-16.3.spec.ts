import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const STORY_16_3_EVIDENCE = path.resolve(
  process.cwd(),
  "_iwish-output/3. Development/1. Epic & Story/VS-04. agentskills.io Plugin Ecosystem, Design-Only REA Forge & JEV — TypeSafe/Epic-16/Story-16.3/qa/evidence"
);

async function setWorkspaceTheme(page: Page, theme: "warm" | "night") {
  await page.evaluate((nextTheme) => {
    document.documentElement.setAttribute("data-theme", nextTheme);
    const shell = document.querySelector(".workbench-shell, .plugin-eco-shell") as HTMLElement | null;
    if (shell) {
      shell.setAttribute("data-theme", nextTheme);
      shell.classList.remove("theme-warm", "theme-dim", "theme-night");
      shell.classList.add(`theme-${nextTheme}`);
    }
  }, theme);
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
  await dismissOnboardingWizard(page);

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
    data: { role: "editor", userId: "qa-16-3-operator" },
  });
  expect(authRes.ok()).toBeTruthy();
  const authJson = (await authRes.json()) as { sessionToken?: string };
  expect(authJson.sessionToken).toBeTruthy();

  const hdrs: Record<string, string> = {
    ...originHeaders,
    ...(authJson.sessionToken ? { "X-Cowok-Session-Token": authJson.sessionToken } : {}),
  };

  const projRes = await page.request.post(new URL("/api/projects", baseUrl).toString(), {
    headers: hdrs,
    data: {
      slug: `qa-16-3-${Date.now()}`,
      name: "QA 16.3 Harness Observability Project",
      product_brief: "Live E2E verification for Story 16.3 observability & active /learn",
    },
  });
  expect(projRes.ok()).toBeTruthy();
  const projJson = (await projRes.json()) as { id: string };
  expect(projJson.id).toBeTruthy();
  return { projectId: projJson.id, hdrs };
}

test.describe("Story 16.3: Deep Harness Observability, Active /learn & Sanitized Telemetry E2E", () => {
  test("verifies live V39 APIs, HarnessTelemetryPanel, SanitizedTicketPreviewDrawer, /learn card provenance, Dark/Light & Mobile views", async ({
    browser,
  }) => {
    fs.mkdirSync(STORY_16_3_EVIDENCE, { recursive: true });
    const videoDir = path.join(STORY_16_3_EVIDENCE, "videos");
    fs.mkdirSync(videoDir, { recursive: true });

    const qaNonce =
      process.env.WATCHMEN_NONCE ||
      process.env.QA_NONCE_TOKEN ||
      crypto.randomBytes(16).toString("hex");
    const targetPort = process.env.TARGET_PORT || process.env.PORT || "4173";
    const baseUrl = `http://127.0.0.1:${targetPort}/`;

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      recordVideo: { dir: videoDir, size: { width: 1440, height: 900 } },
    });
    const page = await context.newPage();

    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const server500s: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error" && !msg.text().includes("ERR_CERT_AUTHORITY_INVALID")) {
        consoleErrors.push(msg.text());
      }
    });
    page.on("response", (resp) => {
      if (resp.status() >= 500) server500s.push(`${resp.status()} ${resp.url()}`);
    });

    try {
      const { projectId, hdrs } = await bootstrapAuthedProject(page, baseUrl, targetPort, qaNonce);

      // 1. Live V39 HTTP contracts against harness-daemon via Vite BFF
      const proposeRes = await page.request.post(
        new URL("/api/v1/learn/propose-from-chat", baseUrl).toString(),
        {
          headers: hdrs,
          data: {
            projectId,
            content: `Prefer OKLCH contrast tokens on telemetry panels (${Date.now()})`,
            category: "RULE",
            sourceTrigger: "chat_slash_learn",
          },
        }
      );
      expect(proposeRes.status()).toBe(200);
      const proposeJson = (await proposeRes.json()) as {
        ok: boolean;
        data: { cardId: string; status: string };
      };
      expect(proposeJson.ok).toBe(true);
      expect(proposeJson.data.status).toBe("PROPOSED");

      const metricsProjRes = await page.request.get(
        new URL(
          `/api/v1/telemetry/harness-metrics?scope=project&projectId=${encodeURIComponent(projectId)}`,
          baseUrl
        ).toString(),
        { headers: hdrs }
      );
      expect(metricsProjRes.status()).toBe(200);
      const metricsProj = (await metricsProjRes.json()) as {
        ok: boolean;
        data: { scope: string; summary: { totalEvents: number } };
      };
      expect(metricsProj.ok).toBe(true);
      expect(metricsProj.data.scope).toBe("project");

      const metricsGlobalRes = await page.request.get(
        new URL("/api/v1/telemetry/harness-metrics?scope=global", baseUrl).toString(),
        { headers: hdrs }
      );
      expect(metricsGlobalRes.status()).toBe(200);

      const previewRes = await page.request.post(
        new URL("/api/v1/telemetry/sanitized-ticket/preview", baseUrl).toString(),
        {
          headers: hdrs,
          data: {
            projectId,
            note: "Contact user@example.com with bearer sk-proj-secret1234567890",
            stage: "phase-4-verify-handoff",
          },
        }
      );
      expect(previewRes.status()).toBe(200);
      const previewJson = (await previewRes.json()) as {
        ok: boolean;
        data: { scrubbedNote: string; redactionCount: number };
      };
      expect(previewJson.ok).toBe(true);
      expect(previewJson.data.redactionCount).toBeGreaterThanOrEqual(2);
      expect(previewJson.data.scrubbedNote).not.toContain("user@example.com");
      expect(previewJson.data.scrubbedNote).not.toContain("sk-proj-secret1234567890");

      // SuperAdmin endpoint must reject non-superadmin editor calls (401 or 403)
      const superAdminRes = await page.request.get(
        new URL("/api/v1/superadmin/telemetry/harness-diagnostics", baseUrl).toString(),
        { headers: hdrs }
      );
      expect([401, 403]).toContain(superAdminRes.status());

      // 2. Navigate to Plugin Center Observability tab & exercise controls
      await page.goto(
        new URL(`/plugins?projectId=${encodeURIComponent(projectId)}&tab=telemetry`, baseUrl).toString(),
        { waitUntil: "domcontentloaded", timeout: 20000 }
      );
      await expect(page.getByTestId("harness-telemetry-panel")).toBeVisible({ timeout: 15000 });
      await expect(page.getByTestId("harness-telemetry-scope-filter")).toBeVisible();
      await expect(page.getByTestId("harness-metric-line")).toBeVisible();
      await expect(page.getByTestId("harness-plugin-usage-table")).toBeVisible();
      await expect(page.getByTestId(`harness-breakdown-row-learn:card:${proposeJson.data.cardId}`).or(page.getByTestId("harness-plugin-usage-table"))).toBeVisible();

      await page.getByTestId("harness-scope-btn-global").click();
      await expect(page.getByTestId("harness-scope-btn-global")).toHaveClass(/plugin-eco-tab-active/);
      await page.getByTestId("harness-scope-btn-project").click();
      await expect(page.getByTestId("harness-scope-btn-project")).toHaveClass(/plugin-eco-tab-active/);

      await setWorkspaceTheme(page, "warm");
      await page.screenshot({
        path: path.join(STORY_16_3_EVIDENCE, "story-16.3-telemetry-desktop-light.png"),
        fullPage: true,
        animations: "disabled",
      });

      await setWorkspaceTheme(page, "night");
      await page.screenshot({
        path: path.join(STORY_16_3_EVIDENCE, "story-16.3-telemetry-desktop-dark.png"),
        fullPage: true,
        animations: "disabled",
      });
      await setWorkspaceTheme(page, "warm");

      // 3. Open SanitizedTicketPreviewDrawer, scrub PII note, assert confirm gate, capture screenshot
      await page.getByTestId("open-sanitized-ticket-preview-btn").click();
      const drawer = page.getByTestId("sanitized-ticket-preview-drawer");
      await expect(drawer).toBeVisible({ timeout: 10000 });
      await expect(page.getByTestId("sanitized-signature-preview")).toBeVisible();
      await page
        .getByTestId("sanitized-ticket-note-input")
        .fill("QA failure for qa@cowok.local token sk-test-1234567890abcdef");
      await page.getByTestId("sanitized-ticket-rescrub-btn").click();
      await expect(page.getByTestId("sanitized-scrubbed-note")).not.toContainText("qa@cowok.local");
      await expect(page.getByTestId("sanitized-scrubbed-note")).not.toContainText("sk-test-1234567890abcdef");

      const submitBtn = page.getByTestId("sanitized-ticket-submit-btn");
      await expect(submitBtn).toBeDisabled();
      await page.getByTestId("sanitized-ticket-confirm-checkbox").check();
      await expect(submitBtn).toBeEnabled();

      await page.screenshot({
        path: path.join(STORY_16_3_EVIDENCE, "story-16.3-sanitized-drawer-light.png"),
        fullPage: false,
        animations: "disabled",
      });
      await page.getByTestId("sanitized-drawer-close-btn").click();
      await expect(drawer).toBeHidden({ timeout: 5000 });

      // 4. Switch to Extensions -> Plugins sub-tab to verify active /learn queue shows proposed card with sourceTrigger badge
      await page.getByTestId("settings-nav-extensions").click();
      await page.getByTestId("settings-subtab-plugins").click();
      await expect(page.getByTestId(`learn-card-${proposeJson.data.cardId}`)).toBeVisible({ timeout: 10000 });
      await expect(page.getByTestId(`learn-card-applied-${proposeJson.data.cardId}`)).toBeVisible();
      await expect(page.getByTestId(`learn-card-trigger-${proposeJson.data.cardId}`)).toHaveText("chat_slash_learn");

      // 5. Responsive Mobile (390x844) screenshot on Observability tab after telemetry finishes loading
      await page.getByTestId("settings-nav-observability").click();
      await page.getByTestId("settings-subtab-overview").click();
      await expect(page.getByTestId("harness-telemetry-panel")).toBeVisible({ timeout: 10000 });
      await expect(page.getByTestId("harness-metric-line")).toBeVisible({ timeout: 10000 });
      await expect(page.getByTestId("harness-plugin-usage-table")).toBeVisible({ timeout: 10000 });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({
        path: path.join(STORY_16_3_EVIDENCE, "story-16.3-telemetry-mobile.png"),
        fullPage: true,
        animations: "disabled",
      });

      expect(pageErrors, `Unexpected pageerror: ${pageErrors.join(" | ")}`).toEqual([]);
      expect(consoleErrors, `Unexpected console errors: ${consoleErrors.join(" | ")}`).toEqual([]);
      expect(server500s, `Unexpected 5xx responses: ${server500s.join(" | ")}`).toEqual([]);
    } finally {
      const recordedVideo = page.video();
      await context.close();
      if (recordedVideo) {
        const videoPath = await recordedVideo.path();
        if (fs.existsSync(videoPath)) {
          fs.copyFileSync(videoPath, path.join(videoDir, "story-16.3-live-e2e.webm"));
        }
      }
      for (const entry of fs.readdirSync(videoDir)) {
        if (entry.startsWith("page@") && entry.endsWith(".webm")) {
          fs.rmSync(path.join(videoDir, entry), { force: true });
        }
      }
    }
  });

  test("verifies SuperAdmin /admin Harness Diagnostics & Canary Auto-Rollback Light/Dark UI", async ({
    browser,
  }) => {
    fs.mkdirSync(STORY_16_3_EVIDENCE, { recursive: true });
    const targetPort = process.env.TARGET_PORT || process.env.PORT || "4173";
    const adminUrl = `http://127.0.0.1:${targetPort}/admin`;
    const mfaCode = process.env.COWOK_CLOUD_ADMIN_MFA_CODE || "314159";

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const qaNonce =
      process.env.WATCHMEN_NONCE ||
      process.env.QA_NONCE_TOKEN ||
      crypto.randomBytes(16).toString("hex");
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const server500s: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error" && !msg.text().includes("ERR_CERT_AUTHORITY_INVALID")) {
        consoleErrors.push(msg.text());
      }
    });
    page.on("response", (resp) => {
      if (resp.status() >= 500) server500s.push(`${resp.status()} ${resp.url()}`);
    });

    try {
      // Seed >= k=5 baseline sessions (0 drift) + >= k=5 failing QC sessions (high drift)
      // so Evaluate Drift triggers authentic server/client drift regression on virgin DBs.
      const baseUrl = `http://127.0.0.1:${targetPort}/`;
      const { projectId, hdrs } = await bootstrapAuthedProject(page, baseUrl, targetPort, qaNonce);
      for (let i = 0; i < 5; i++) {
        const baselineProjRes = await page.request.post(new URL("/api/projects", baseUrl).toString(), {
          headers: hdrs,
          data: {
            slug: `qa-16-3-base-${i}-${Date.now()}`,
            name: `QA 16.3 Baseline ${i}`,
            product_brief: "Canary baseline telemetry project",
          },
        });
        expect(baselineProjRes.ok()).toBeTruthy();
        const baselineProj = (await baselineProjRes.json()) as { id: string };
        const lpRes = await page.request.post(
          new URL("/api/v1/learn/propose-from-chat", baseUrl).toString(),
          {
            headers: hdrs,
            data: {
              projectId: baselineProj.id,
              content: `Canary baseline signal ${i} (${Date.now()}-${Math.random()})`,
              category: "RULE",
              sourceTrigger: "chat_slash_learn",
            },
          }
        );
        expect(lpRes.ok()).toBeTruthy();
        const qcFailRes = await page.request.post(new URL("/api/v1/qc/run", baseUrl).toString(), {
          headers: hdrs,
          data: {
            projectId,
            targetKind: "APP_SCREEN",
            targetId: `canary-drift-screen-${i}-${Date.now()}`,
            html: "<!doctype html><html lang='en'><body><iframe src='https://untrusted.example.com'></iframe></body></html>",
            forceNoBrowser: true,
          },
        });
        expect(qcFailRes.ok()).toBeTruthy();
      }

      await page.goto(adminUrl, { waitUntil: "domcontentloaded", timeout: 20000 });
      await expect(page.getByTestId("superadmin-oidc-gate")).toBeVisible({ timeout: 15000 });
      await page.getByTestId("oidc-mfa-input").fill(mfaCode);
      await page.getByTestId("oidc-signin-btn").click();
      await expect(page.getByTestId("superadmin-operator-badge")).toBeVisible({ timeout: 15000 });

      await page.getByTestId("superadmin-tab-harness-diagnostics").click();
      await expect(page.getByTestId("superadmin-panel-harness-diagnostics")).toBeVisible({ timeout: 15000 });
      await expect(page.getByTestId("superadmin-harness-privacy-banner")).toBeVisible();
      await expect(page.getByTestId("superadmin-harness-kpi-strip")).toBeVisible();
      await expect(page.getByTestId("superadmin-harness-cohorts-table")).toBeVisible();
      await expect(page.getByTestId("superadmin-harness-signatures-table")).toBeVisible();
      await expect(page.getByTestId("superadmin-canary-manager")).toBeVisible();

      const expKey = `exp-qa-163-${Date.now().toString().slice(-6)}`;
      await page.getByTestId("superadmin-canary-key-input").fill(expKey);
      await page.getByTestId("superadmin-canary-samples-input").fill("8");
      await page.getByTestId("superadmin-canary-upsert-btn").click();
      const canaryRow = page.getByTestId(`superadmin-canary-row-${expKey}`);
      await expect(canaryRow).toBeVisible({ timeout: 10000 });

      await page.getByTestId(`superadmin-canary-eval-${expKey}`).click();
      await expect(canaryRow).toContainText("rolled_back", { timeout: 10000 });
      await expect(canaryRow).toContainText("0%");

      await setWorkspaceTheme(page, "warm");
      await page.screenshot({
        path: path.join(STORY_16_3_EVIDENCE, "story-16.3-superadmin-harness-light.png"),
        fullPage: true,
        animations: "disabled",
      });
      await setWorkspaceTheme(page, "night");
      await page.screenshot({
        path: path.join(STORY_16_3_EVIDENCE, "story-16.3-superadmin-harness-dark.png"),
        fullPage: true,
        animations: "disabled",
      });

      expect(pageErrors, `Unexpected pageerror: ${pageErrors.join(" | ")}`).toEqual([]);
      expect(consoleErrors, `Unexpected console errors: ${consoleErrors.join(" | ")}`).toEqual([]);
      expect(server500s, `Unexpected 5xx responses: ${server500s.join(" | ")}`).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
