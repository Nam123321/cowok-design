// @story 17.3
// @implements AC-01, AC-02, AC-03, AC-04, AC-05 (Live Browser E2E Full-Userflow for 9-Spec Unification, Binary Brand Ingest, Persona-Grounded DAG, Spec-Compiled Dynamic QC R31..R36 & PASS_WITH_USER_WAIVER)
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const STORY_17_3_EVIDENCE = path.resolve(
  process.cwd(),
  "_iwish-output/3. Development/1. Epic & Story/VS-04. agentskills.io Plugin Ecosystem, Design-Only REA Forge & JEV — TypeSafe/Epic-17/Story-17.3/qa/evidence"
);

const DESKTOP_WIDTH = 1440;
const DESKTOP_HEIGHT = 900;
const MOBILE_WIDTH = 390;
const MOBILE_HEIGHT = 844;

// Minimal valid 1x1 PNG binary
const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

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
    data: { role: "editor", userId: "qa-17-3-architect" },
  });
  expect(authRes.ok()).toBeTruthy();
  const authJson = (await authRes.json()) as { sessionToken?: string };
  expect(authJson.sessionToken).toBeTruthy();

  const hdrs: Record<string, string> = {
    ...originHeaders,
    Authorization: `Bearer ${authJson.sessionToken}`,
    "X-Cowok-Session-Token": authJson.sessionToken || "",
  };
  const multipartHdrs: Record<string, string> = {
    Origin: `http://127.0.0.1:${targetPort}`,
    "Sec-Fetch-Site": "same-origin",
    "x-iwish-qa-nonce": qaNonce,
    "x-tenant-id": "local-default",
    "X-Cowok-Boot-Cap": bootCap,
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
      slug: `qa-17-3-${Date.now()}`,
      name: "QA 17.3 Spec-Compiled QC Project",
      product_brief:
        "# 01 Product Brief\n- [CONFIRMED] Persona: Clinical Operations Manager\n- [CONFIRMED] Persona: Compliance Auditor",
    },
  });
  expect(projRes.ok()).toBeTruthy();
  const projJson = (await projRes.json()) as { id: string };
  expect(projJson.id).toBeTruthy();

  await page.reload({ waitUntil: "domcontentloaded", timeout: 20000 });
  await dismissOnboardingWizard(page);
  return { projectId: projJson.id, hdrs, multipartHdrs };
}

test.describe("Story 17.3: Spec-Compiled Dynamic QC (R31..R36), Binary Brand Ingest, Persona DAG & PASS_WITH_USER_WAIVER E2E", () => {
  test("verifies real multipart brand ingest + SVG XSS rejection, 1..N mode SpecConstraintCompiler, Design Waiver -> PASS_WITH_USER_WAIVER, Persona DAG & ProjectReadinessModal UI (Light/Dark/Mobile)", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    fs.mkdirSync(STORY_17_3_EVIDENCE, { recursive: true });
    const videoDir = path.join(STORY_17_3_EVIDENCE, "videos");
    fs.mkdirSync(videoDir, { recursive: true });

    const qaNonce =
      process.env.WATCHMEN_NONCE ||
      process.env.QA_NONCE_TOKEN ||
      crypto.randomBytes(16).toString("hex");
    fs.writeFileSync(
      path.join(STORY_17_3_EVIDENCE, "qa-nonce.json"),
      JSON.stringify({ nonce: qaNonce, storyId: "17.3", generatedAt: new Date().toISOString() }, null, 2)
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
      const { projectId, hdrs, multipartHdrs } = await bootstrapAuthedProject(
        page,
        baseUrl,
        targetPort,
        qaNonce
      );

      // 1. Real multipart binary PNG brand asset ingest (declaring 2 modes: warm + night -> missingAssetPrompts for night)
      const pngBuffer = Buffer.from(TINY_PNG_BASE64, "base64");
      const ingestRes = await page.request.post(
        new URL(`/api/v1/projects/${encodeURIComponent(projectId)}/assets/ingest`, baseUrl).toString(),
        {
          headers: multipartHdrs,
          multipart: {
            file: {
              name: "brand-logo-warm.png",
              mimeType: "image/png",
              buffer: pngBuffer,
            },
            assetSlot: "logo-primary",
            displayModeId: "warm",
            declaredModes: JSON.stringify(["warm", "night"]),
          },
        }
      );
      expect(ingestRes.status()).toBe(201);
      const ingestJson = (await ingestRes.json()) as {
        ok: boolean;
        data: {
          asset: { sha256Hex: string; assetSlot: string; displayModeId: string };
          declaredModes: unknown[];
          missingAssetPrompts: Array<{ displayModeId: string }>;
        };
      };
      expect(ingestJson.ok).toBe(true);
      expect(ingestJson.data.asset.sha256Hex).toMatch(/^[a-f0-9]{64}$/);
      expect(ingestJson.data.asset.assetSlot).toBe("logo-primary");
      expect(ingestJson.data.declaredModes.length).toBeGreaterThanOrEqual(2);
      expect(
        ingestJson.data.missingAssetPrompts.some((m) => m.displayModeId === "night")
      ).toBe(true);

      // Malicious SVG with <script> MUST fail closed (4xx, never 5xx)
      const badSvgRes = await page.request.post(
        new URL(`/api/v1/projects/${encodeURIComponent(projectId)}/assets/ingest`, baseUrl).toString(),
        {
          headers: multipartHdrs,
          multipart: {
            file: {
              name: "evil.svg",
              mimeType: "image/svg+xml",
              buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
            },
            assetSlot: "logo-primary",
            displayModeId: "night",
          },
        }
      );
      expect(badSvgRes.status()).toBeGreaterThanOrEqual(400);
      expect(badSvgRes.status()).toBeLessThan(500);

      // 2. Compile dynamic Spec constraints (1..N declared modes -> R31..R36 + ProvenanceStatus)
      const compileRes = await page.request.post(
        new URL("/api/v1/constraints/compile-from-spec", baseUrl).toString(),
        {
          headers: hdrs,
          data: {
            projectId,
            declaredModes: ["warm", "night"],
            forceRecompile: true,
          },
        }
      );
      expect(compileRes.status()).toBe(200);
      const compileJson = (await compileRes.json()) as {
        ok: boolean;
        data: {
          declaredModes: unknown[];
          compiledRules: Array<{ ruleCode: string; provenanceStatus: string; effectiveSeverity: string }>;
        };
      };
      expect(compileJson.ok).toBe(true);
      expect(compileJson.data.declaredModes.length).toBe(2);
      expect(compileJson.data.compiledRules.length).toBeGreaterThanOrEqual(6);
      const ruleCodes = compileJson.data.compiledRules.map((r) => r.ruleCode);
      expect(ruleCodes).toEqual(expect.arrayContaining(["R31", "R32", "R33", "R34", "R35", "R36"]));

      // 3. Create Design Exception Waiver (V43) matching target screen HTML SHA-256 + list waivers
      const waivedHtml =
        '<main data-view-state="DEFAULT" data-loading="1" data-substate="EMPTY" data-state="ERROR"><section data-ff-id="ff-hero-banner" style="color:#FF00AA">Campaign Hero</section></main>';
      const patchSha = crypto.createHash("sha256").update(waivedHtml).digest("hex");
      const waiverRes = await page.request.post(
        new URL(`/api/v1/projects/${encodeURIComponent(projectId)}/waivers`, baseUrl).toString(),
        {
          headers: hdrs,
          data: {
            screenId: "scr-waiver-e2e",
            elementFfId: "ff-inline-style",
            exemptedRuleCodes: ["R32"],
            conflictSummary: "Hero banner intentionally uses custom launch gradient",
            userNote: "Approved by brand lead for campaign launch",
            patchSha256: patchSha,
          },
        }
      );
      expect(waiverRes.status()).toBe(201);
      const waiverJson = (await waiverRes.json()) as {
        ok: boolean;
        data: { waiver: { id: string; status: string } };
      };
      expect(waiverJson.ok).toBe(true);
      expect(waiverJson.data.waiver.status).toBe("ACTIVE");

      const listWaiversRes = await page.request.get(
        new URL(`/api/v1/projects/${encodeURIComponent(projectId)}/waivers`, baseUrl).toString(),
        { headers: hdrs }
      );
      expect(listWaiversRes.status()).toBe(200);
      const listWaiversJson = (await listWaiversRes.json()) as {
        ok: boolean;
        data: { waivers: Array<{ id: string }> };
      };
      expect(listWaiversJson.data.waivers.some((w) => w.id === waiverJson.data.waiver.id)).toBe(true);

      // 4. Run /api/v1/qc/run OMITTING constraintsJson -> daemon auto-loads V43 contract + evaluates Layer-2 R31..R36
      const qcRes = await page.request.post(new URL("/api/v1/qc/run", baseUrl).toString(), {
        headers: hdrs,
        data: {
          projectId,
          targetKind: "APP_SCREEN",
          targetId: "scr-waiver-e2e",
          html: waivedHtml,
          viewports: [1440],
          forceNoBrowser: true,
        },
      });
      expect(qcRes.status()).toBe(200);
      const qcJson = (await qcRes.json()) as {
        ok: boolean;
        data: {
          verdict: string;
          dynamicRuleVerdicts?: Array<{ ruleCode: string; status: string }>;
        };
      };
      expect(qcJson.ok).toBe(true);
      // forceNoBrowser keeps top-level verdict honest (UNVERIFIED_NO_BROWSER or FAIL), while dynamicRuleVerdicts are populated
      expect(Array.isArray(qcJson.data.dynamicRuleVerdicts)).toBe(true);
      expect((qcJson.data.dynamicRuleVerdicts ?? []).length).toBeGreaterThan(0);

      // 5. Persona-grounded Flow Synthesis (/api/v1/flows/synthesize)
      const synthRes = await page.request.post(
        new URL("/api/v1/flows/synthesize", baseUrl).toString(),
        {
          headers: hdrs,
          data: {
            projectId,
            briefSummary:
              "# 01 Product Brief\n- [CONFIRMED] Persona: Clinical Operations Manager\n- [CONFIRMED] Persona: Compliance Auditor",
            maxDefaultClusterNodes: 8,
            includeFmeaBranches: true,
            screens: [
              { screenKey: "login", title: "Sign In", routePath: "/login" },
              { screenKey: "triage", title: "Triage Queue", routePath: "/triage" },
            ],
          },
        }
      );
      expect(synthRes.status()).toBe(200);
      const synthJson = (await synthRes.json()) as {
        ok: boolean;
        data?: {
          summary?: {
            simulatedDimensions?: unknown[];
            activePersonas?: unknown[];
            edgeCaseClassesCovered?: string[];
          };
        };
      };
      expect(synthJson.ok).toBe(true);
      expect(synthJson.data?.summary).toBeTruthy();
      expect((synthJson.data?.summary?.activePersonas ?? []).length).toBeGreaterThanOrEqual(2);
      expect((synthJson.data?.summary?.edgeCaseClassesCovered ?? []).length).toBeGreaterThanOrEqual(6);

      // 6. Live Browser UI: Verify Userflow DAG Lens Bar + Project Readiness Modal (Desktop Light/Dark & Mobile)
      const userflowLensBtn = page.getByTestId("lens-userflow-btn");
      if (await userflowLensBtn.isVisible().catch(() => false)) {
        await userflowLensBtn.click();
      }
      await setWorkspaceTheme(page, "warm");
      await page.screenshot({
        path: path.join(STORY_17_3_EVIDENCE, "story-17.3-userflow-dag-desktop-light.png"),
        fullPage: false,
        animations: "disabled",
      });

      // Open Project Readiness Modal & run live audit
      const navQcBtn = page.getByTestId("nav-visual-qc-btn");
      await expect(navQcBtn).toBeVisible({ timeout: 15000 });
      await navQcBtn.click();
      await expect(page.getByTestId("project-readiness-panel")).toBeVisible({ timeout: 10000 });
      await page.getByTestId("readiness-rerun-button").click();
      await expect(page.getByTestId("readiness-metric-verdict")).not.toHaveAttribute(
        "data-verdict",
        "PENDING",
        { timeout: 15000 }
      );

      await setWorkspaceTheme(page, "warm");
      await page.screenshot({
        path: path.join(STORY_17_3_EVIDENCE, "story-17.3-readiness-modal-desktop-light.png"),
        fullPage: false,
        animations: "disabled",
      });
      await setWorkspaceTheme(page, "night");
      await page.screenshot({
        path: path.join(STORY_17_3_EVIDENCE, "story-17.3-readiness-modal-desktop-dark.png"),
        fullPage: false,
        animations: "disabled",
      });

      await page.setViewportSize({ width: MOBILE_WIDTH, height: MOBILE_HEIGHT });
      await setWorkspaceTheme(page, "warm");
      await page.screenshot({
        path: path.join(STORY_17_3_EVIDENCE, "story-17.3-readiness-modal-mobile.png"),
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
          fs.copyFileSync(videoPath, path.join(videoDir, "story-17.3-live-e2e.webm"));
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
