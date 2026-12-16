// @story 16.1
// @implements AC-01, AC-02, AC-03, AC-04 (Live Browser E2E: Creative Tournament BriefAnchor + Motion Parity + Interactive DOM QC)
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { ensureLiveUserflowScreenOnStage } from "./helpers/workbench-tabs";

const STORY_DIR = path.resolve(
  process.cwd(),
  "_iwish-output/3. Development/1. Epic & Story/VS-04. agentskills.io Plugin Ecosystem, Design-Only REA Forge & JEV — TypeSafe/Epic-16/Story-16.1"
);
const EVIDENCE_DIR = path.join(STORY_DIR, "qa", "evidence");
const VIDEO_DIR = path.join(EVIDENCE_DIR, "videos");
const DESKTOP_WIDTH = 1440;
const DESKTOP_HEIGHT = 900;
const MOBILE_WIDTH = 390;
const MOBILE_HEIGHT = 844;
const THEME_SETTLE_MS = 350;
const BOOT_TIMEOUT_MS = 15_000;
const ACTION_TIMEOUT_MS = 30_000;
const HTTP_SERVER_ERROR = 500;
const EXPECTED_VARIANTS = 4;

async function setWorkspaceTheme(page: Page, theme: "warm" | "night") {
  await page.evaluate((nextTheme) => {
    document.documentElement.setAttribute("data-theme", nextTheme);
    const shell = document.querySelector(".workbench-shell");
    if (shell) {
      shell.setAttribute("data-theme", nextTheme);
      shell.classList.remove("theme-warm", "theme-dim", "theme-night");
      shell.classList.add(`theme-${nextTheme}`);
    }
  }, theme);
  await page.waitForTimeout(THEME_SETTLE_MS);
}

async function dismissOnboardingIfVisible(page: Page) {
  const skipBtn = page.getByRole("button", {
    name: /Bỏ qua \(Dùng mặc định\)|Skip|スキップ/i,
  });
  const appeared = await skipBtn
    .waitFor({ state: "visible", timeout: 2500 })
    .then(() => true)
    .catch(() => false);
  if (appeared) {
    await skipBtn.click();
    await expect(skipBtn).toBeHidden({ timeout: 5000 }).catch(() => undefined);
  }
}

async function bootEditorSession(page: Page, baseUrl: string, qaNonce: string): Promise<string> {
  await page.setViewportSize({ width: DESKTOP_WIDTH, height: DESKTOP_HEIGHT });
  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await expect(page.locator("#root")).not.toBeEmpty({ timeout: BOOT_TIMEOUT_MS });

  const bootCap =
    (await page.locator('meta[name="cowok-boot-cap"]').first().getAttribute("content"))?.trim() || "";
  expect(bootCap.length).toBeGreaterThan(0);

  const authRes = await page.request.post(new URL("/api/auth/local-session", baseUrl).toString(), {
    headers: {
      "Content-Type": "application/json",
      "X-Cowok-Boot-Cap": bootCap,
      "x-iwish-qa-nonce": qaNonce,
      "x-tenant-id": "local-default",
    },
    data: { role: "editor", userId: "local-operator" },
  });
  expect(authRes.ok()).toBeTruthy();
  const auth = (await authRes.json()) as { sessionToken?: string };
  const sessionToken = auth.sessionToken || "";
  expect(sessionToken.length).toBeGreaterThan(0);
  return sessionToken;
}

async function verifyBackendTournamentAndInteractiveQc(
  page: Page,
  baseUrl: string,
  authHeaders: Record<string, string>
) {
  const projRes = await page.request.get(new URL("/api/v1/projects", baseUrl).toString(), {
    headers: authHeaders,
  });
  expect(projRes.ok()).toBeTruthy();
  const projJson = (await projRes.json()) as
    | Array<{ id: string }>
    | { projects?: Array<{ id: string }>; data?: Array<{ id: string }> };
  const projectList = Array.isArray(projJson) ? projJson : (projJson.projects ?? projJson.data ?? []);
  const projectId = projectList[0]?.id || "11111111-1111-4111-8111-111111111111";

  // 1. BriefAnchorContract & CreativeLane wiring through live daemon /api/v1/tournament/start
  const startRes = await page.request.post(new URL("/api/v1/tournament/start", baseUrl).toString(), {
    headers: authHeaders,
    data: {
      projectId,
      prompt: "Workflow Canvas & Deploy Studio",
      briefAnchor: {
        primaryGoal: "Ship interactive workflow builder",
        requiredEntities: ["Workflow Canvas", "Deploy"],
        forbiddenDriftTokens: ["Crypto Casino"],
      },
      branchOverrides: [
        {
          axis: "INFORMATION_DENSITY",
          initialHtml:
            "<!DOCTYPE html><html><body><main data-ff-id='ff-main'><h1>Ship interactive workflow builder</h1><p>Workflow Canvas &amp; Deploy</p></main></body></html>",
        },
        {
          axis: "NAVIGATION_TOPOLOGY",
          initialHtml:
            "<!DOCTYPE html><html><body><header><nav><ul><li>Lobby</li><li>Slots</li></ul></nav></header><aside><dl><dt>Bonus</dt><dd>100</dd></dl></aside><section data-ff-id='ff-casino'><article><h1>Crypto Casino</h1><table><thead><tr><th>Room</th></tr></thead><tbody><tr><td>VIP</td></tr></tbody></table></article></section></body></html>",
        },
      ],
    },
  });
  expect(startRes.ok()).toBeTruthy();
  const startJson = (await startRes.json()) as {
    ok: boolean;
    data: {
      variants: Array<{ creativeLane?: string; briefAnchorPassed?: boolean }>;
    };
  };
  expect(startJson.ok).toBe(true);
  expect(startJson.data.variants.length).toBe(EXPECTED_VARIANTS);
  expect(startJson.data.variants[0]?.creativeLane).toBe("MONUMENTAL_CLARITY");
  expect(startJson.data.variants[0]?.briefAnchorPassed).toBe(true);
  expect(startJson.data.variants[1]?.creativeLane).toBe("LIVING_GENUI");
  expect(startJson.data.variants[1]?.briefAnchorPassed).toBe(false);

  // 2. Interactive DOM QC /api/v1/qc/run (paired interactive controls + fail-closed dead control check)
  const qcOkRes = await page.request.post(new URL("/api/v1/qc/run", baseUrl).toString(), {
    headers: authHeaders,
    data: {
      projectId,
      targetKind: "APP_SCREEN",
      targetId: "story-16-1-e2e-interactive-ok",
      html: [
        "<!DOCTYPE html><html><body><main>",
        "<div data-cowok-motion='pricing-toggle'><button data-cowok-billing='monthly'>Monthly</button><button data-cowok-billing='annual'>Annual</button></div>",
        "<span data-monthly='$19' data-annual='$15'>$19</span>",
        "<div data-cowok-motion='tabs'><button data-cowok-tab='t1'>T1</button><div data-cowok-tab-panel='t1'>P1</div></div>",
        "</main></body></html>",
      ].join(""),
      viewports: [1440],
      forceNoBrowser: false,
      probeReducedMotion: true,
    },
  });
  expect(qcOkRes.ok()).toBeTruthy();
  const qcOkJson = (await qcOkRes.json()) as {
    data: {
      verdict?: string;
      interactiveQc?: { linterPassed?: boolean; controlsProbed?: number; probeStatus?: string };
    };
  };
  expect(qcOkJson.data.interactiveQc?.linterPassed).toBe(true);
  if (qcOkJson.data.interactiveQc?.probeStatus !== "UNVERIFIED_NO_BROWSER") {
    expect((qcOkJson.data.interactiveQc?.controlsProbed ?? 0) >= 2).toBe(true);
  }

  // Security P0: External HTTP clients MUST NOT forge probeObservations over HTTP
  const qcForgedRes = await page.request.post(new URL("/api/v1/qc/run", baseUrl).toString(), {
    headers: authHeaders,
    data: {
      projectId,
      targetKind: "APP_SCREEN",
      targetId: "story-16-1-e2e-forged-probe",
      html: "<!DOCTYPE html><html><body><main><button id='dead-btn'>Click Me</button></main></body></html>",
      viewports: [1440],
      forceNoBrowser: false,
      probeObservations: [
        {
          selector: "#dead-btn",
          controlKind: "button",
          transitioned: true,
          ariaOrDomChanged: true,
          visualStyleChanged: true,
          reducedMotionActive: false,
          navigationIntercepted: false,
        },
      ],
    },
  });
  expect(qcForgedRes.status()).toBe(422);

  // Fail-closed interactive DOM lint/control check on unpaired modal target
  const qcDeadRes = await page.request.post(new URL("/api/v1/qc/run", baseUrl).toString(), {
    headers: authHeaders,
    data: {
      projectId,
      targetKind: "APP_SCREEN",
      targetId: "story-16-1-e2e-dead-control",
      html: "<!DOCTYPE html><html><body><main><button data-cowok-modal-open='missing-modal'>Open</button></main></body></html>",
      viewports: [1440],
      forceNoBrowser: false,
    },
  });
  expect(qcDeadRes.ok()).toBeTruthy();
  const qcDeadJson = (await qcDeadRes.json()) as {
    data: { verdict?: string; interactiveQc?: { linterPassed?: boolean; probeStatus?: string } };
  };
  expect(qcDeadJson.data.verdict).toBe("FAIL");
  expect(qcDeadJson.data.interactiveQc?.linterPassed).toBe(false);
}

test.describe("Story 16.1 Creative Tournament, BriefAnchor & Interactive Motion QC Live E2E", () => {
  test("verifies daemon BriefAnchor + Interactive QC contracts and Tournament drawer across Dark, Light, and Mobile", async ({
    browser,
  }) => {
    test.setTimeout(150_000);
    fs.mkdirSync(VIDEO_DIR, { recursive: true });
    const targetPort = process.env.TARGET_PORT || process.env.PORT || "4173";
    const baseUrl = `http://127.0.0.1:${targetPort}/`;
    const qaNonce = process.env.WATCHMEN_NONCE || crypto.randomBytes(16).toString("hex");

    const context = await browser.newContext({
      viewport: { width: DESKTOP_WIDTH, height: DESKTOP_HEIGHT },
      recordVideo: { dir: VIDEO_DIR, size: { width: DESKTOP_WIDTH, height: DESKTOP_HEIGHT } },
    });
    const page = await context.newPage();

    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const serverErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        const text = msg.text();
        if (text.includes("Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed")) {
          return;
        }
        consoleErrors.push(text);
      }
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));
    page.on("response", (res) => {
      if (res.status() >= HTTP_SERVER_ERROR) {
        serverErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    const sessionToken = await bootEditorSession(page, baseUrl, qaNonce);
    const authHeaders = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${sessionToken}`,
      "X-Cowok-Session-Token": sessionToken,
      "x-iwish-qa-nonce": qaNonce,
      "x-tenant-id": "local-default",
    };

    await verifyBackendTournamentAndInteractiveQc(page, baseUrl, authHeaders);
    await dismissOnboardingIfVisible(page);
    await ensureLiveUserflowScreenOnStage(page);

    const stageToolbar = page.getByTestId("contextual-stage-toolbar");
    await expect(stageToolbar).toBeVisible({ timeout: BOOT_TIMEOUT_MS });
    await page.getByTestId("canvas-brainstorm-btn").click();

    const drawer = page.getByTestId("design-tournament-studio-drawer");
    await expect(drawer).toBeVisible({ timeout: BOOT_TIMEOUT_MS });

    const quickStartBtn = drawer.getByTestId("tournament-quick-start-btn");
    await expect(quickStartBtn).toBeEnabled({ timeout: BOOT_TIMEOUT_MS });
    await quickStartBtn.click();

    await expect(page.getByTestId("blind-wipe-range-input")).toBeVisible({ timeout: ACTION_TIMEOUT_MS });
    const optionTabs = drawer.locator("[data-testid^='tournament-option-tab-']");
    await expect(optionTabs).toHaveCount(EXPECTED_VARIANTS, { timeout: ACTION_TIMEOUT_MS });
    await expect(drawer.getByTestId("tournament-qc-verifier-badge")).toBeVisible({ timeout: ACTION_TIMEOUT_MS });

    // Switch compare modes & viewport pills cleanly
    await drawer.getByTestId("compare-mode-side-by-side").click();
    await expect(drawer.getByTestId("compare-stage-side-by-side")).toBeVisible();
    await drawer.getByTestId("compare-mode-wipe").click();
    await expect(page.getByTestId("blind-wipe-range-input")).toBeVisible();

    await setWorkspaceTheme(page, "night");
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "story-16.1-desktop-dark.png"), fullPage: false });

    await setWorkspaceTheme(page, "warm");
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "story-16.1-desktop-light.png"), fullPage: false });

    await page.setViewportSize({ width: MOBILE_WIDTH, height: MOBILE_HEIGHT });
    await page.waitForTimeout(THEME_SETTLE_MS);
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "story-16.1-mobile.png"), fullPage: false });

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(serverErrors).toEqual([]);
    await context.close();
  });
});
