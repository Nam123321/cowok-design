// Shared dependency-chained live browser dogfooding runner (v10) — ZERO MOCKS, NO HOT-PATCHING
import fs from "node:fs";
import path from "node:path";
import {
  expect,
  type Locator,
  type Page,
  type Response as PwResponse,
} from "@playwright/test";

export const EVIDENCE_ROOT = path.resolve(
  "_iwish-output/adhoc-workspace/scratch/dogfood-v10"
);
export const SCREENSHOTS_DIR = path.join(EVIDENCE_ROOT, "screenshots");
export const VIDEOS_DIR = path.join(EVIDENCE_ROOT, "videos");
export const EXPORTS_DIR = path.join(EVIDENCE_ROOT, "exports");
export const TRACES_DIR = path.join(EVIDENCE_ROOT, "traces");

export type ScenarioStatus = "PASS" | "FAIL" | "PENDING";

export interface ClickRecord {
  action: string;
  selector: string;
  destination: string;
  ok: boolean;
  note?: string;
}

export interface ScenarioRecord {
  id: string;
  title: string;
  dependsOn: string[];
  status: ScenarioStatus;
  blockedBy?: string;
  durationMs: number;
  clicks: ClickRecord[];
  screenshots: string[];
  notes?: Record<string, unknown>;
  error?: string;
}

export interface TrackTraceBundle {
  trackId: string;
  title: string;
  startedAt: string;
  finishedAt: string;
  videoFile: string | null;
  scenarios: ScenarioRecord[];
  deliverables: string[];
  telemetry: {
    pageErrors: string[];
    consoleErrors: string[];
    http5xx: Array<{ status: number; url: string }>;
  };
}

export function ensureEvidenceDirs(): void {
  for (const dir of [
    EVIDENCE_ROOT,
    SCREENSHOTS_DIR,
    VIDEOS_DIR,
    EXPORTS_DIR,
    TRACES_DIR,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function getBaseUrl(): string {
  const port = process.env.TARGET_PORT || process.env.PORT || "4173";
  return process.env.BASE_URL || `http://127.0.0.1:${port}`;
}

export function getQaNonce(): string {
  return (
    process.env.WATCHMEN_NONCE ||
    process.env.QA_NONCE_TOKEN ||
    process.env.QA_NONCE ||
    ""
  );
}

export async function installNonceRouter(
  page: Page,
  qaNonce: string
): Promise<void> {
  if (!qaNonce) return;
  await page.context().route(/^http:\/\/127\.0\.0\.1(?::\d+)?\//, async (route) => {
    await route.continue({
      headers: { ...route.request().headers(), "x-iwish-qa-nonce": qaNonce },
    });
  });
}

export async function dismissOnboardingWizardIfPresent(
  page: Page
): Promise<boolean> {
  const wizardHeading = page.getByRole("heading", {
    name: /Chào mừng đến Cowok-Design|Welcome to Cowok-Design/i,
  });
  const shown = await wizardHeading
    .waitFor({ state: "visible", timeout: 2500 })
    .then(() => true)
    .catch(() => false);
  if (!shown) return false;

  const skipBtn = page.getByRole("button", { name: /Bỏ qua|Skip/i }).first();
  if (await skipBtn.isVisible().catch(() => false)) {
    await skipBtn.click();
  } else {
    for (let step = 0; step < 5; step += 1) {
      const finishBtn = page
        .getByRole("button", { name: /Hoàn tất|Finish|Bắt đầu/i })
        .first();
      if (await finishBtn.isVisible().catch(() => false)) {
        await finishBtn.click();
        break;
      }
      const nextBtn = page
        .getByRole("button", { name: /Tiếp tục|Next/i })
        .first();
      if (await nextBtn.isVisible().catch(() => false)) {
        await nextBtn.click();
      }
    }
  }
  await expect(wizardHeading).toBeHidden({ timeout: 10000 });
  return true;
}

export async function bootAuthenticatedSession(
  page: Page,
  qaNonce: string,
  opts?: {
    onboardingDone?: boolean;
    providerId?: string;
    modelId?: string;
    locale?: string;
  }
): Promise<{
  baseUrl: string;
  headers: Record<string, string>;
  sessionToken: string;
}> {
  const baseUrl = `${getBaseUrl()}/`;
  const targetPort = process.env.TARGET_PORT || process.env.PORT || "4173";
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 25000 });
  await expect(page.locator("#root")).not.toBeEmpty({ timeout: 15000 });

  const bootCap =
    (
      await page
        .locator('meta[name="cowok-boot-cap"]')
        .first()
        .getAttribute("content")
    )?.trim() || "";
  expect(bootCap.length).toBeGreaterThan(0);

  const originHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    Origin: `http://127.0.0.1:${targetPort}`,
    "Sec-Fetch-Site": "same-origin",
    ...(qaNonce ? { "x-iwish-qa-nonce": qaNonce } : {}),
    "x-tenant-id": "local-default",
    "X-Cowok-Boot-Cap": bootCap,
  };

  const authRes = await page.request.post(
    new URL("/api/auth/local-session", baseUrl).toString(),
    {
      headers: originHeaders,
      data: { role: "editor", userId: "qa-dogfood-v10" },
    }
  );
  expect(authRes.ok()).toBeTruthy();
  const authJson = (await authRes.json()) as { sessionToken?: string };
  expect(authJson.sessionToken).toBeTruthy();
  const sessionToken = authJson.sessionToken || "";

  const hdrs: Record<string, string> = {
    ...originHeaders,
    Authorization: `Bearer ${sessionToken}`,
    "X-Cowok-Session-Token": sessionToken,
  };

  await page.request.put(new URL("/api/agent-settings", baseUrl).toString(), {
    headers: hdrs,
    data: {
      providerId: opts?.providerId ?? "gemini",
      modelId: opts?.modelId ?? "gemini-2.5-flash",
      vaultMode: "vault_0600",
      permissionMode: "auto_sandbox",
      onboardingDone: opts?.onboardingDone ?? true,
    },
  });

  if (opts?.locale) {
    await page.evaluate((loc) => {
      try {
        window.localStorage.setItem("cowok.locale", loc);
      } catch {
        // ignore storage errors
      }
    }, opts.locale);
  }

  await page.reload({ waitUntil: "domcontentloaded", timeout: 25000 });
  await expect(page.locator("#root")).not.toBeEmpty({ timeout: 15000 });
  if (opts?.onboardingDone !== false) {
    await dismissOnboardingWizardIfPresent(page);
  }
  return { baseUrl, headers: hdrs, sessionToken };
}

export async function clickAndLog(
  clicks: ClickRecord[],
  action: string,
  selectorDesc: string,
  locator: Locator,
  destinationDesc: string,
  opts?: { force?: boolean; timeoutMs?: number; verify?: () => Promise<void> }
): Promise<void> {
  const timeout = opts?.timeoutMs ?? 10000;
  try {
    await expect(locator).toBeVisible({ timeout });
    await locator.scrollIntoViewIfNeeded().catch(() => undefined);
    await locator.click({ force: opts?.force, timeout });
    if (opts?.verify) {
      await opts.verify();
    }
    clicks.push({
      action,
      selector: selectorDesc,
      destination: destinationDesc,
      ok: true,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    clicks.push({
      action,
      selector: selectorDesc,
      destination: destinationDesc,
      ok: false,
      note: msg,
    });
    throw err;
  }
}

export async function safeScreenshot(
  page: Page,
  screenshots: string[],
  filename: string,
  fullPage = false
): Promise<string> {
  ensureEvidenceDirs();
  const target = path.join(SCREENSHOTS_DIR, filename);
  await page.screenshot({ path: target, fullPage }).catch(() => undefined);
  screenshots.push(target);
  return target;
}

export function attachTelemetry(page: Page) {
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

  return { pageErrors, consoleErrors, http5xx };
}

export function createScenarioRunner(
  page: Page,
  scenarios: ScenarioRecord[],
  statusMap: Map<string, ScenarioStatus>
) {
  return async function runScenario(
    id: string,
    title: string,
    dependsOn: string[],
    fn: (
      clicks: ClickRecord[],
      screenshots: string[],
      notes: Record<string, unknown>
    ) => Promise<void>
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
    const notes: Record<string, unknown> = {};
    const t0 = Date.now();
    try {
      await fn(clicks, screenshots, notes);
      statusMap.set(id, "PASS");
      scenarios.push({
        id,
        title,
        dependsOn,
        status: "PASS",
        durationMs: Date.now() - t0,
        clicks,
        screenshots,
        notes,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await safeScreenshot(page, screenshots, `fail-${id}.png`, false);
      statusMap.set(id, "FAIL");
      scenarios.push({
        id,
        title,
        dependsOn,
        status: "FAIL",
        durationMs: Date.now() - t0,
        clicks,
        screenshots,
        notes,
        error: msg,
      });
    }
  };
}

export async function saveVideoAndTrace(
  page: Page,
  trackId: string,
  title: string,
  startedAt: string,
  scenarios: ScenarioRecord[],
  deliverables: string[],
  telemetry: {
    pageErrors: string[];
    consoleErrors: string[];
    http5xx: Array<{ status: number; url: string }>;
  }
): Promise<TrackTraceBundle> {
  ensureEvidenceDirs();
  const rawVideoPath = await page
    .video()
    ?.path()
    .catch(() => null);
  await page.context().close().catch(() => undefined);

  let finalVideoFile: string | null = null;
  if (rawVideoPath && fs.existsSync(rawVideoPath)) {
    const targetVideo = path.join(VIDEOS_DIR, `${trackId}.webm`);
    fs.copyFileSync(rawVideoPath, targetVideo);
    finalVideoFile = targetVideo;
  }

  const bundle: TrackTraceBundle = {
    trackId,
    title,
    startedAt,
    finishedAt: new Date().toISOString(),
    videoFile: finalVideoFile,
    scenarios,
    deliverables,
    telemetry,
  };
  const tracePath = path.join(TRACES_DIR, `${trackId}.json`);
  fs.writeFileSync(tracePath, JSON.stringify(bundle, null, 2), "utf8");
  return bundle;
}
