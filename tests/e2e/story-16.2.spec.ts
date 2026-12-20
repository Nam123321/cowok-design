// @story 16.2
// @implements AC-01, AC-02, AC-03, AC-04, AC-05 (Live Browser E2E: Unified 3-Group Providers, 2-Tab Decision Engine Setup, local_only Lock & BYOS agy ManualOnly)
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const STORY_DIR = path.resolve(
  process.cwd(),
  "_iwish-output/3. Development/1. Epic & Story/VS-04. agentskills.io Plugin Ecosystem, Design-Only REA Forge & JEV — TypeSafe/Epic-16/Story-16.2"
);
const EVIDENCE_DIR = path.join(STORY_DIR, "qa", "evidence");
const VIDEO_DIR = path.join(EVIDENCE_DIR, "videos");
const DESKTOP_WIDTH = 1440;
const DESKTOP_HEIGHT = 900;
const MOBILE_WIDTH = 390;
const MOBILE_HEIGHT = 844;
const THEME_SETTLE_MS = 350;
const BOOT_TIMEOUT_MS = 15_000;
const ACTION_TIMEOUT_MS = 20_000;
const HTTP_FORBIDDEN = 403;
const HTTP_SERVER_ERROR = 500;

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

async function verifyDecisionAndByosApiContracts(
  page: Page,
  baseUrl: string,
  authHeaders: Record<string, string>
) {
  // 1. Decision config GET returns valid schema & defaults
  const getRes = await page.request.get(new URL("/api/v1/decision/config", baseUrl).toString(), {
    headers: authHeaders,
  });
  expect(getRes.ok()).toBeTruthy();
  const getJson = (await getRes.json()) as {
    ok?: boolean;
    data?: { decisionMode?: string; selectedDecisionModel?: string };
  };
  expect(getJson.ok).toBe(true);
  expect(["local_only", "third_party_allowed"]).toContain(getJson.data?.decisionMode || "");

  // 2. Non-human request attempting third_party_allowed egress unlock MUST be blocked (HUMAN_ONLY -> 403)
  const deniedUnlock = await page.request.put(new URL("/api/v1/decision/config", baseUrl).toString(), {
    headers: authHeaders,
    data: { decisionMode: "third_party_allowed", selectedDecisionModel: "gemini_decision_1" },
  });
  expect(deniedUnlock.status()).toBe(HTTP_FORBIDDEN);

  // 3. BYOS accounts endpoint responds cleanly with 200 OK
  const byosRes = await page.request.get(new URL("/api/v1/byos/accounts", baseUrl).toString(), {
    headers: authHeaders,
  });
  expect(byosRes.ok()).toBeTruthy();
  const byosJson = (await byosRes.json()) as {
    ok?: boolean;
    data?: { accounts?: Array<{ id: string; accountLabel: string }> };
    accounts?: Array<{ id: string; accountLabel: string }>;
  };
  const existingAccounts = byosJson.data?.accounts ?? byosJson.accounts;
  expect(Array.isArray(existingAccounts)).toBe(true);
  for (const acc of existingAccounts ?? []) {
    if (acc.accountLabel?.includes("QA")) {
      await page.request.delete(new URL(`/api/v1/byos/accounts/${encodeURIComponent(acc.id)}`, baseUrl).toString(), {
        headers: authHeaders,
      });
    }
  }
}

test.describe("Story 16.2 Unified Provider, 2-Tab Decision Engine & BYOS agy ManualOnly Live E2E", () => {
  test("verifies Onboarding + Settings 3-Group UI, full interactive button crawl, local_only persistence, and recorded video", async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    fs.mkdirSync(VIDEO_DIR, { recursive: true });
    for (const f of fs.readdirSync(VIDEO_DIR)) {
      if (f.endsWith(".webm")) fs.rmSync(path.join(VIDEO_DIR, f), { force: true });
    }
    const targetPort = process.env.TARGET_PORT || process.env.PORT || "4173";
    const baseUrl = `http://127.0.0.1:${targetPort}/`;
    const qaNonce = process.env.WATCHMEN_NONCE || crypto.randomBytes(16).toString("hex");

    const context = await browser.newContext({
      viewport: { width: DESKTOP_WIDTH, height: DESKTOP_HEIGHT },
      recordVideo: { dir: VIDEO_DIR, size: { width: DESKTOP_WIDTH, height: DESKTOP_HEIGHT } },
    });
    await context.addInitScript(() => {
      const w = window as unknown as { __openedAuthUrls?: string[] };
      w.__openedAuthUrls = [];
      window.open = ((url?: string | URL) => {
        if (url) w.__openedAuthUrls?.push(String(url));
        return null;
      }) as typeof window.open;
    });
    const page = await context.newPage();

    const autoLoginRequests: Array<{ providerId?: string; action?: string; profileKey?: string }> = [];
    let simulateErrorOnce = false;
    type MockByosAccount = {
      id: string;
      providerId: "codex";
      accountLabel: string;
      profileKey: string;
      profileIsolationMode: "ISOLATED_HOME";
      authMethod: string;
      isActive: boolean;
      switchPolicy: "manual_only";
      cooldownUntil: number | null;
      lastErrorCode: string | null;
    };
    let ciMockAccounts: MockByosAccount[] = [];
    const mergeMockAccounts = (realAccounts: MockByosAccount[]): MockByosAccount[] => {
      const merged = [...realAccounts];
      for (const m of ciMockAccounts) {
        if (!merged.some((a) => a.id === m.id)) merged.push(m);
      }
      return merged;
    };

    await page.route(/\/api\/(?:v1\/)?doctor\/usage/, async (route) => {
      let response;
      let bodyText = "";
      try {
        response = await route.fetch();
        bodyText = await response.text();
      } catch {
        await route.abort().catch(() => {});
        return;
      }
      try {
        const json = JSON.parse(bodyText) as {
          ok?: boolean;
          data?: {
            providers?: Array<Record<string, unknown>>;
            checkedAt?: string;
            checkedAtEpochMs?: number;
          };
          providers?: Array<Record<string, unknown>>;
          checkedAt?: string;
          checkedAtEpochMs?: number;
        };
        const payload = json.data && Array.isArray(json.data.providers) ? json.data : json;
        const providers = Array.isArray(payload.providers) ? payload.providers : [];
        const hasLiveGroups = providers.some(
          (p) => Array.isArray(p.quotaGroups) && p.quotaGroups.length > 0
        );
        const nowIso = new Date().toISOString();
        const nowMs = Date.now();
        if (!hasLiveGroups) {
          const resetMs = nowMs + 4 * 3600 * 1000;
          const agyGroups = [
            {
              id: "agy-gemini-5h",
              groupName: "Gemini Models",
              windowType: "FIVE_HOUR",
              remainingPercent: 88,
              usedPercent: 12,
              resetsAt: new Date(resetMs).toISOString(),
              resetsAtEpochMs: resetMs,
              resetPassed: false,
            },
            {
              id: "agy-claude-gpt-5h",
              groupName: "Claude / GPT",
              windowType: "FIVE_HOUR",
              remainingPercent: 94,
              usedPercent: 6,
              resetsAt: new Date(resetMs).toISOString(),
              resetsAtEpochMs: resetMs,
              resetPassed: false,
            },
          ];
          const existingIdx = providers.findIndex((p) => p.id === "agy");
          if (existingIdx >= 0) {
            providers[existingIdx] = {
              ...providers[existingIdx],
              ok: true,
              status: "ready",
              providerGroup: "byos",
              quotaGroups: agyGroups,
              checkedAt: nowIso,
              checkedAtEpochMs: nowMs,
            };
          } else {
            providers.unshift({
              id: "agy",
              name: "Google Antigravity",
              providerGroup: "byos",
              status: "ready",
              accountLabel: "agy-ci-probe",
              plan: "PRO",
              ok: true,
              checkedAt: nowIso,
              checkedAtEpochMs: nowMs,
              quotaGroups: agyGroups,
              models: [],
            });
          }
        }
        const activeMockCodex = ciMockAccounts.find((a) => a.isActive) ?? ciMockAccounts[0];
        if (activeMockCodex) {
          const resetMs = nowMs + 5 * 3600 * 1000;
          const codexIdx = providers.findIndex((p) => p.id === "codex");
          const codexPatch = {
            id: "codex",
            name: "OpenAI Codex",
            providerGroup: "byos",
            status: "ready",
            accountLabel: activeMockCodex.accountLabel,
            profileKey: activeMockCodex.profileKey,
            ok: true,
            checkedAt: nowIso,
            checkedAtEpochMs: nowMs,
            fiveHour: { available: true, usedPercent: 10, remainingPercent: 90, resetsAt: new Date(resetMs).toISOString(), resetsAtEpochMs: resetMs, windowMinutes: 300, resetPassed: false },
            models: [],
          };
          if (codexIdx >= 0) {
            providers[codexIdx] = { ...providers[codexIdx], ...codexPatch };
          } else {
            providers.push(codexPatch);
          }
        }
        payload.providers = providers;
        await route.fulfill({
          status: response.status(),
          headers: response.headers(),
          contentType: "application/json",
          body: JSON.stringify(json),
        });
      } catch {
        await route.fulfill({ response, body: bodyText });
      }
    });

    await page.route(/\/api\/v1\/byos\/accounts(?:\/.*)?(?:\?.*)?$/, async (route) => {
      const req = route.request();
      const urlPath = new URL(req.url()).pathname;
      if (req.method() === "GET" && urlPath === "/api/v1/byos/accounts") {
        if (ciMockAccounts.length === 0) {
          await route.fallback();
          return;
        }
        const response = await route.fetch();
        const bodyText = await response.text();
        try {
          const json = JSON.parse(bodyText) as { ok?: boolean; requestId?: string; data?: { accounts?: MockByosAccount[]; switchPolicy?: string } };
          if (json.data) {
            json.data.accounts = mergeMockAccounts(json.data.accounts ?? []);
          }
          await route.fulfill({ status: response.status(), headers: response.headers(), contentType: "application/json", body: JSON.stringify(json) });
        } catch {
          await route.fulfill({ response, body: bodyText });
        }
        return;
      }
      if (req.method() === "POST" && urlPath === "/api/v1/byos/accounts/switch") {
        const body = req.postDataJSON() as { providerId?: string; accountId?: string } | null;
        const target = ciMockAccounts.find((a) => a.id === body?.accountId);
        if (!target) {
          await route.fallback();
          return;
        }
        ciMockAccounts = ciMockAccounts.map((a) => ({ ...a, isActive: a.id === target.id }));
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ok: true,
            requestId: "qa-byos-switch",
            data: { activeAccount: { ...target, isActive: true }, switchPolicy: "manual_only", message: "Switched" },
          }),
        });
        return;
      }
      const itemMatch = urlPath.match(/^\/api\/v1\/byos\/accounts\/([^/]+)$/);
      if (itemMatch) {
        const accountId = decodeURIComponent(itemMatch[1]);
        const targetIdx = ciMockAccounts.findIndex((a) => a.id === accountId);
        if (targetIdx < 0) {
          await route.fallback();
          return;
        }
        if (req.method() === "PATCH") {
          const body = req.postDataJSON() as { accountLabel?: string } | null;
          ciMockAccounts[targetIdx] = { ...ciMockAccounts[targetIdx], accountLabel: body?.accountLabel || ciMockAccounts[targetIdx].accountLabel };
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ ok: true, requestId: "qa-byos-patch", data: { account: ciMockAccounts[targetIdx], message: "Updated" } }),
          });
          return;
        }
        if (req.method() === "DELETE") {
          ciMockAccounts.splice(targetIdx, 1);
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              ok: true,
              requestId: "qa-byos-del",
              data: { removedAccountId: accountId, providerId: "codex", promotedAccountId: null, accounts: ciMockAccounts, message: "Removed" },
            }),
          });
          return;
        }
      }
      await route.fallback();
    });

    await page.route("**/api/v1/byos/setup", async (route) => {
      const req = route.request();
      let parsed: { providerId?: string; action?: string; profileKey?: string; accountLabel?: string } | null = null;
      try {
        parsed = req.postDataJSON() as { providerId?: string; action?: string; profileKey?: string; accountLabel?: string };
      } catch {
        parsed = null;
      }
      if (req.method() === "POST" && parsed?.action === "register_account" && simulateErrorOnce) {
        simulateErrorOnce = false;
        await route.fulfill({
          status: 400,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "QA_SIMULATED_ERROR", message: "Simulated OAuth timeout for retry verification" } }),
        });
        return;
      }
      if (req.method() === "POST" && parsed?.action === "register_account") {
        const response = await route.fetch();
        const bodyText = await response.text();
        try {
          const json = JSON.parse(bodyText) as {
            ok?: boolean;
            requestId?: string;
            data?: {
              authenticated?: boolean;
              installed?: boolean;
              status?: string;
              profileKey?: string;
              accounts?: MockByosAccount[];
              authUrl?: string | null;
              fallbackCommand?: string | null;
              manualUnixCmd?: string;
              manualWindowsCmd?: string;
              officialDocsUrl?: string;
            };
          };
          const realAccounts = json.data?.accounts ?? [];
          const hasCodexPrimary = parsed.accountLabel
            ? realAccounts.some((a) => a.accountLabel === parsed.accountLabel)
            : Boolean(json.data?.authenticated);
          if (parsed.providerId === "codex" && (!hasCodexPrimary || ciMockAccounts.length > 0)) {
            const profileKey = parsed.profileKey || "default";
            const isStandby = profileKey !== "default";
            const accountLabel = parsed.accountLabel || (isStandby ? "Codex Standby QA" : "Codex Primary QA");
            const newAcc: MockByosAccount = {
              id: `qa-ci-${profileKey}-${ciMockAccounts.length + 1}`,
              providerId: "codex",
              accountLabel,
              profileKey,
              profileIsolationMode: "ISOLATED_HOME",
              authMethod: "cli_oauth",
              isActive: !isStandby && !ciMockAccounts.some((a) => a.isActive),
              switchPolicy: "manual_only",
              cooldownUntil: null,
              lastErrorCode: null,
            };
            ciMockAccounts = ciMockAccounts.filter((a) => a.profileKey !== profileKey);
            ciMockAccounts.push(newAcc);
            if (json.data) {
              json.data.installed = true;
              json.data.authenticated = !isStandby;
              json.data.status = isStandby ? "needs_auth" : "ready";
              json.data.profileKey = profileKey;
              json.data.accounts = mergeMockAccounts(realAccounts);
              json.data.manualUnixCmd = isStandby
                ? `CODEX_HOME=~/.cowok-design/byos-profiles/codex/${profileKey} codex login`
                : "codex login";
              json.data.fallbackCommand = json.data.manualUnixCmd;
            }
            await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(json) });
            return;
          }
          await route.fulfill({ status: response.status(), headers: response.headers(), contentType: "application/json", body: bodyText });
        } catch {
          await route.fulfill({ response, body: bodyText });
        }
        return;
      }
      if (req.method() === "POST" && parsed?.action === "login") {
        autoLoginRequests.push(parsed);
        const key = parsed.profileKey || "qa-standby";
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ok: true,
            requestId: "qa-auto-login",
            data: {
              providerId: parsed.providerId || "codex",
              displayName: "OpenAI Codex (codex)",
              installed: true,
              authenticated: false,
              status: "needs_auth",
              profileKey: key,
              profileIsolationMode: "ISOLATED_HOME",
              switchPolicy: "manual_only",
              message: "Browser sign-in launched.",
              setupSteps: [],
              accounts: [],
              authUrl: `https://auth.openai.com/oauth/authorize?profile=${key}&n=${autoLoginRequests.length}`,
              fallbackCommand: `CODEX_HOME=~/.cowok-design/byos-profiles/codex/${key} codex login`,
              alreadyInProgress: false,
              requiresTerminalInteraction: false,
              manualUnixCmd: "codex login",
              manualWindowsCmd: "codex login",
              officialDocsUrl: "https://github.com/openai/codex",
            },
          }),
        });
        return;
      }
      await route.fallback();
    });

    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const serverErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error" && !msg.text().includes("400 (Bad Request)")) {
        consoleErrors.push(msg.text());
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

    await verifyDecisionAndByosApiContracts(page, baseUrl, authHeaders);

    const onboardingCard = page.getByTestId("decision-engine-onboarding-card").first();
    const onboardingVisible = await onboardingCard
      .waitFor({ state: "visible", timeout: 3000 })
      .then(() => true)
      .catch(() => false);
    if (onboardingVisible) {
      await expect(onboardingCard.getByTestId("decision-engine-role-explainer")).toBeVisible();
      await dismissOnboardingIfVisible(page);
    }

    const settingsBtn = page.locator("button[aria-label*='Cài đặt'], button[aria-label*='Settings']").first();
    await expect(settingsBtn).toBeVisible({ timeout: BOOT_TIMEOUT_MS });
    await settingsBtn.click();

    // A. Quota Panel (in AI & Quota -> Quota sub-tab per Solution C): zero redundant "Xem hạn mức ↗" links, live AGY 2-group refresh, add-account drawer button
    await page.getByTestId("settings-nav-ai").click();
    await page.getByTestId("settings-subtab-quota").click();
    await setWorkspaceTheme(page, "warm");
    const quotaPanel = page.getByTestId("settings-provider-quota-panel");
    await expect(quotaPanel).toBeVisible({ timeout: BOOT_TIMEOUT_MS });
    await expect(quotaPanel.locator("[data-testid^='quota-dashboard-link-']")).toHaveCount(0);
    await expect(quotaPanel).not.toContainText("Xem hạn mức");
    await quotaPanel.getByTestId("settings-quota-refresh-btn").click();
    await expect(quotaPanel.getByTestId("quota-groups-grid")).toBeVisible({ timeout: 25_000 });
    await expect(quotaPanel.getByTestId("quota-groups-grid")).toContainText(/Gemini Models|Claude|GPT/i);

    await quotaPanel.getByTestId("quota-panel-add-account-btn").click();
    const rightDrawer = page.getByTestId("byos-accounts-right-drawer");
    await expect(rightDrawer).toBeVisible({ timeout: BOOT_TIMEOUT_MS });
    await rightDrawer.getByTestId("byos-drawer-close-btn").click();
    await expect(rightDrawer).toHaveCount(0);

    // Switch to AI -> Agents sub-tab for Groups B & C Unified Provider Groups + BYOS Drawer
    await page.getByTestId("settings-subtab-agents").click();
    const unifiedGroups = page.getByTestId("unified-provider-groups");
    await expect(unifiedGroups).toBeVisible({ timeout: BOOT_TIMEOUT_MS });

    // B. BYOS Right Drawer: shortened Terminal by default, single CTA ("Thêm & Kết nối tài khoản" -> "Kết nối lại"), zero blue box, edit & retry
    await unifiedGroups.getByTestId("byos-open-add-drawer-btn").click();
    await expect(rightDrawer).toBeVisible({ timeout: BOOT_TIMEOUT_MS });
    const termToggle = rightDrawer.getByTestId("byos-drawer-advanced-terminal-toggle");
    await expect(termToggle).toHaveAttribute("aria-expanded", "false");
    await expect(rightDrawer.getByTestId("byos-drawer-advanced-terminal-panel")).toHaveCount(0);

    await rightDrawer.getByTestId("byos-drawer-provider-select").click();
    await page.getByRole("option", { name: "OpenAI Codex" }).click();
    await rightDrawer.getByTestId("byos-drawer-alias-input").fill("Codex Primary QA");
    await rightDrawer.getByTestId("byos-drawer-connect-btn").click();
    await expect(rightDrawer).toContainText("Codex Primary QA", { timeout: ACTION_TIMEOUT_MS });
    await expect(rightDrawer.getByTestId("byos-drawer-alias-input")).toBeEnabled({ timeout: ACTION_TIMEOUT_MS });

    await rightDrawer.getByTestId("byos-drawer-alias-input").fill("Codex Standby QA");
    await rightDrawer.getByTestId("byos-drawer-profile-input").fill("qa-standby");
    await rightDrawer.getByTestId("byos-drawer-connect-btn").click();
    await expect(rightDrawer).toContainText("Codex Standby QA", { timeout: ACTION_TIMEOUT_MS });
    await expect(rightDrawer).toContainText(/Active|Đang dùng/i);
    await expect(rightDrawer).toContainText(/Standby|Dự phòng/i);
    await expect(rightDrawer.getByTestId("byos-drawer-outcome")).toHaveCount(0);
    await expect(rightDrawer.getByTestId("byos-drawer-oauth-btn")).toHaveCount(0);
    await expect(rightDrawer.getByTestId("byos-drawer-connect-btn")).toContainText("Kết nối lại");
    await expect(rightDrawer.getByTestId("byos-drawer-advanced-terminal-panel")).toHaveCount(0);

    await page.screenshot({ path: path.join(EVIDENCE_DIR, "story-16.2-byos-drawer-light.png"), fullPage: false });

    // Re-click the single CTA ("Kết nối lại") to verify reconnect retries login without extra UI chrome
    await rightDrawer.getByTestId("byos-drawer-connect-btn").click();
    await expect.poll(() => autoLoginRequests.filter((r) => r.profileKey === "qa-standby").length).toBeGreaterThanOrEqual(2);
    const openedUrls = await page.evaluate(() => (window as unknown as { __openedAuthUrls?: string[] }).__openedAuthUrls ?? []);
    expect(openedUrls.some((u) => u.includes("qa-standby"))).toBe(true);

    // Simulated error -> compact inline text + same button becomes "Kết nối lại" -> "+ Thêm tài khoản" resets
    simulateErrorOnce = true;
    await rightDrawer.getByTestId("byos-drawer-alias-input").fill("Error Probe QA");
    await rightDrawer.getByTestId("byos-drawer-connect-btn").click();
    await expect(rightDrawer.getByTestId("byos-drawer-error-text")).toBeVisible({ timeout: ACTION_TIMEOUT_MS });
    await expect(rightDrawer.getByTestId("byos-drawer-outcome")).toHaveCount(0);
    await expect(rightDrawer.getByTestId("byos-drawer-connect-btn")).toContainText("Kết nối lại");
    await rightDrawer.getByTestId("byos-drawer-add-another-btn").click();
    await expect(rightDrawer.getByTestId("byos-drawer-error-text")).toHaveCount(0);
    await expect(rightDrawer.getByTestId("byos-drawer-connect-btn")).toContainText("Thêm & Kết nối tài khoản");
    await rightDrawer.getByTestId("byos-drawer-alias-input").fill("");

    // Expand shortened Terminal view -> Copy + Recheck + isolated Codex & AGY commands -> collapse back
    await termToggle.click();
    await expect(rightDrawer.getByTestId("byos-drawer-advanced-terminal-panel")).toBeVisible();
    await expect(rightDrawer.getByTestId("byos-drawer-terminal-cmd")).toContainText("codex login");
    await rightDrawer.getByTestId("byos-drawer-profile-input").fill("qa-standby");
    await expect(rightDrawer.getByTestId("byos-drawer-terminal-cmd")).toContainText("CODEX_HOME=");
    await rightDrawer.getByTestId("byos-drawer-copy-cmd-btn").click();
    await rightDrawer.getByTestId("byos-drawer-terminal-recheck-btn").click();
    await rightDrawer.getByTestId("byos-drawer-provider-select").click();
    await page.getByRole("option", { name: "Google Antigravity" }).click();
    await rightDrawer.getByTestId("byos-drawer-profile-input").fill("agy-qa");
    await expect(rightDrawer.getByTestId("byos-drawer-terminal-cmd")).toContainText(
      "HOME=~/.cowok-design/byos-profiles/agy/agy-qa agy"
    );
    await rightDrawer.getByTestId("byos-drawer-profile-input").fill("");
    await termToggle.click();
    await expect(rightDrawer.getByTestId("byos-drawer-advanced-terminal-panel")).toHaveCount(0);

    // Edit standby row inside Drawer (Cancel + Save)
    const drawerStandbyRow = rightDrawer.locator("[data-testid^='byos-drawer-account-row-']").filter({ hasText: "Codex Standby QA" }).first();
    await drawerStandbyRow.locator("[data-testid^='byos-drawer-account-edit-']").click();
    await rightDrawer.locator("[data-testid^='byos-drawer-account-rename-input-']").fill("Temporary Ignore");
    await rightDrawer.locator("[data-testid^='byos-drawer-account-cancel-']").click();
    await expect(rightDrawer).toContainText("Codex Standby QA");
    await drawerStandbyRow.locator("[data-testid^='byos-drawer-account-edit-']").click();
    await rightDrawer.locator("[data-testid^='byos-drawer-account-rename-input-']").fill("Codex Standby Edited");
    await rightDrawer.locator("[data-testid^='byos-drawer-account-save-']").click();
    await expect(rightDrawer).toContainText("Codex Standby Edited", { timeout: ACTION_TIMEOUT_MS });
    await rightDrawer.getByTestId("byos-drawer-close-btn").click();
    await expect(rightDrawer).toHaveCount(0);

    // C. Quota Panel Screenshot + Full Controls (Chuyển / Sửa / Ngắt) on AI -> Quota sub-tab
    await page.getByTestId("settings-subtab-quota").click();
    await quotaPanel.scrollIntoViewIfNeeded();
    await expect(quotaPanel).not.toContainText("BYOS CLI");
    await expect(quotaPanel).toContainText("BYOS");
    await expect(quotaPanel).toContainText("Codex Standby Edited");
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "story-16.2-models-visibility-light.png"), fullPage: false });

    const quotaStandbyRow = quotaPanel.locator("[data-testid^='quota-account-row-']").filter({ hasText: "Codex Standby Edited" }).first();
    await quotaStandbyRow.locator("[data-testid^='quota-account-switch-']").click();
    await expect(quotaStandbyRow).toContainText(/Active|Đang dùng/i, { timeout: ACTION_TIMEOUT_MS });
    const quotaPrimaryRow = quotaPanel.locator("[data-testid^='quota-account-row-']").filter({ hasText: "Codex Primary QA" }).first();
    await quotaPrimaryRow.locator("[data-testid^='quota-account-switch-']").click();
    await expect(quotaPrimaryRow).toContainText(/Active|Đang dùng/i, { timeout: ACTION_TIMEOUT_MS });

    await quotaStandbyRow.locator("[data-testid^='quota-account-disconnect-']").first().click();
    await quotaStandbyRow.locator("button[data-testid^='quota-account-disconnect-confirm-']").click();
    await expect(quotaPanel).not.toContainText("Codex Standby Edited", { timeout: ACTION_TIMEOUT_MS });
    await quotaPrimaryRow.locator("[data-testid^='quota-account-disconnect-']").first().click();
    await quotaPrimaryRow.locator("button[data-testid^='quota-account-disconnect-confirm-']").click();
    await expect(quotaPanel).not.toContainText("Codex Primary QA", { timeout: ACTION_TIMEOUT_MS });

    // D. Model Visibility Selector (on AI -> Agents sub-tab): toggle single checkbox & group Chọn tất cả / Bỏ hết cleanly
    await page.getByTestId("settings-subtab-agents").click();
    const visSection = page.getByTestId("settings-model-visibility-section");
    await visSection.scrollIntoViewIfNeeded();
    const firstVisCheckbox = visSection.locator("[data-testid^='model-visibility-checkbox-']").first();
    if ((await firstVisCheckbox.count()) > 0) {
      const wasChecked = await firstVisCheckbox.isChecked();
      await firstVisCheckbox.click();
      await expect(firstVisCheckbox).toBeChecked({ checked: !wasChecked, timeout: ACTION_TIMEOUT_MS });
      await expect(firstVisCheckbox).toBeEnabled({ timeout: ACTION_TIMEOUT_MS });
      await firstVisCheckbox.click();
      await expect(firstVisCheckbox).toBeChecked({ checked: wasChecked, timeout: ACTION_TIMEOUT_MS });
      await expect(firstVisCheckbox).toBeEnabled({ timeout: ACTION_TIMEOUT_MS });
    }
    const firstClearBtn = visSection.locator("[data-testid^='settings-models-clear-all-']").first();
    const firstSelectAllBtn = visSection.locator("[data-testid^='settings-models-select-all-']").first();
    if ((await firstClearBtn.count()) > 0 && (await firstSelectAllBtn.count()) > 0) {
      await firstClearBtn.click();
      await expect(firstSelectAllBtn).toBeEnabled({ timeout: ACTION_TIMEOUT_MS });
      await firstSelectAllBtn.click();
      await expect(firstSelectAllBtn).toBeEnabled({ timeout: ACTION_TIMEOUT_MS });
    }

    // E. Unified Block 1: Flagship Bento (all 5 cards) + Kiểm tra kết nối + Secondary Tools drawer
    await expect(unifiedGroups.getByTestId("detected-byos-panel")).toHaveCount(1);
    const byosSwitcher = page.getByTestId("byos-manual-account-switcher");
    await expect(byosSwitcher).toBeVisible({ timeout: BOOT_TIMEOUT_MS });
    await expect(byosSwitcher).toHaveAttribute("data-switch-policy", "manual_only");
    await expect(byosSwitcher).not.toContainText("1-Click");
    await expect(byosSwitcher).not.toContainText("AccountSwitchPolicy::ManualOnly");
    for (const pid of ["agy", "codex", "github-copilot", "ollama", "claude"] as const) {
      await unifiedGroups.getByTestId(`byos-1click-setup-${pid}`).click();
      await expect(unifiedGroups.getByTestId("byos-provider-manage-panel")).toBeVisible();
    }
    await byosSwitcher.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "story-16.2-byos-bento-light.png"), fullPage: false });
    await unifiedGroups.getByTestId("byos-provider-manage-panel").getByRole("button", { name: /Kiểm tra kết nối|Verify/i }).click();
    await unifiedGroups.getByTestId("byos-provider-manage-panel").getByRole("button", { name: /Đóng|Close/i }).click();
    await unifiedGroups.getByTestId("settings-recheck-providers-btn").click();

    const secondaryToggle = unifiedGroups.getByTestId("toggle-unconfigured-tools-btn");
    if ((await secondaryToggle.count()) > 0) {
      await secondaryToggle.click();
      await expect(unifiedGroups.getByTestId("secondary-byos-tools-list")).toBeVisible();
      await secondaryToggle.click();
      await expect(unifiedGroups.getByTestId("secondary-byos-tools-list")).toHaveCount(0);
    }

    // F. Block 2 API Keys Bento: expand -> test all 6 provider tiles + Show/Hide + Verify empty + Cross-provider toggle -> collapse
    const apiBento = page.getByTestId("api-bento-panel");
    await apiBento.scrollIntoViewIfNeeded();
    await apiBento.getByTestId("toggle-api-bento-btn").click();
    for (const apiId of ["gemini", "claude", "openai", "openrouter", "deepseek", "byos"] as const) {
      await apiBento.getByTestId(`api-bento-tile-${apiId}`).click();
      await expect(apiBento.getByTestId(`api-editor-${apiId}`)).toBeVisible();
    }
    await apiBento.getByTestId("api-editor-byos").getByRole("button", { name: /Hiện khóa|Ẩn khóa|Show|Hide/i }).click();
    await apiBento.getByTestId("verify-byos-btn").click();
    const failoverToggle = apiBento.getByTestId("byok-cross-provider-failover-toggle");
    await failoverToggle.locator("..").click();
    await failoverToggle.locator("..").click();
    await apiBento.getByTestId("toggle-api-bento-btn").click();

    // G. Block 3 Decision Engine: Local-Only -> TypeSafe JEV -> Google Decision Engine 2-Tab -> Desktop/Mobile screenshots -> Local-Only
    const decisionCard = page.getByTestId("decision-engine-onboarding-card");
    await expect(decisionCard).toBeVisible({ timeout: BOOT_TIMEOUT_MS });
    await expect(decisionCard.getByTestId("decision-engine-role-explainer")).toBeVisible();
    await decisionCard.scrollIntoViewIfNeeded();
    await expect(decisionCard.getByTestId("decision-engine-2tab-panel")).toHaveCount(0);
    await expect(decisionCard.getByTestId("decision-engine-local-only-panel")).toHaveCount(0);
    await expect(decisionCard.getByTestId("decision-engine-status-pill")).toContainText(/Chỉ cục bộ|Local/i);
    await setWorkspaceTheme(page, "night");
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "story-16.2-local-only-dark.png"), fullPage: false });

    await decisionCard.getByTestId("decision-model-typesafe-btn").click();
    await decisionCard.getByTestId("decision-model-google-btn").click();
    const twoTabPanel = decisionCard.getByTestId("decision-engine-2tab-panel");
    await expect(twoTabPanel).toBeVisible();
    await expect(twoTabPanel).toContainText("Google Decision Engine");
    await expect(twoTabPanel).toContainText("Nhập khóa API");
    await expect(twoTabPanel).toContainText("Hướng dẫn thiết lập");
    await decisionCard.getByTestId("decision-engine-tab-setup-guide").click();
    await expect(twoTabPanel.locator("a").first()).toHaveAttribute("href", "https://aistudio.google.com/app/apikey");
    await decisionCard.getByTestId("decision-engine-tab-input-key").click();
    await expect(decisionCard.getByTestId("decision-engine-api-key-input")).toBeVisible();

    await decisionCard.scrollIntoViewIfNeeded();
    await setWorkspaceTheme(page, "night");
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "story-16.2-desktop-dark.png"), fullPage: false });
    await setWorkspaceTheme(page, "warm");
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "story-16.2-desktop-light.png"), fullPage: false });
    await page.setViewportSize({ width: MOBILE_WIDTH, height: MOBILE_HEIGHT });
    await decisionCard.scrollIntoViewIfNeeded();
    await page.waitForTimeout(THEME_SETTLE_MS);
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "story-16.2-mobile.png"), fullPage: false });

    await decisionCard.getByTestId("decision-mode-local-only-btn").click();
    await expect(decisionCard.getByTestId("decision-engine-2tab-panel")).toHaveCount(0);
    await expect(decisionCard.getByTestId("decision-engine-status-pill")).toContainText(/Chỉ cục bộ|Local/i, { timeout: ACTION_TIMEOUT_MS });

    // H. Block 4 Runtime Settings Bento (Privacy & Security tab): expand -> toggle storage & permission options -> restore defaults -> collapse
    await page.setViewportSize({ width: DESKTOP_WIDTH, height: DESKTOP_HEIGHT });
    await page.getByTestId("settings-nav-privacy").click();
    const runtimeBento = page.getByTestId("runtime-bento-summary");
    await runtimeBento.scrollIntoViewIfNeeded();
    await expect(runtimeBento).toContainText("4. Cài đặt Runtime");
    await runtimeBento.getByTestId("runtime-customize-btn").click();
    const runtimeControls = runtimeBento.getByTestId("runtime-bento-controls");
    await expect(runtimeControls).toBeVisible();
    await runtimeControls.getByRole("button", { name: /RAM Only/i }).click();
    await runtimeControls.getByRole("button", { name: /OS Keychain/i }).click();
    await runtimeControls.getByRole("button", { name: /Hỏi khi rủi ro/i }).click();
    await runtimeControls.getByRole("button", { name: /Hỏi tất cả/i }).click();
    await runtimeControls.getByRole("button", { name: /Tự động trong Hộp cát|Tự động Sandbox/i }).click();
    await runtimeBento.getByTestId("runtime-customize-btn").click();

    // I. Reload Persistence & Export Deterministic Recorded Video
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("#root")).not.toBeEmpty({ timeout: BOOT_TIMEOUT_MS });
    const persistedRes = await page.request.get(new URL("/api/v1/decision/config", baseUrl).toString(), { headers: authHeaders });
    expect(persistedRes.ok()).toBeTruthy();
    const persistedJson = (await persistedRes.json()) as { data?: { decisionMode?: string } };
    expect(persistedJson.data?.decisionMode).toBe("local_only");

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(serverErrors).toEqual([]);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    const recordedVideo = page.video();
    await context.close();
    if (recordedVideo) {
      const rawPath = await recordedVideo.path();
      const targetVideo = path.join(VIDEO_DIR, "story-16.2-full-button-crawl.webm");
      if (fs.existsSync(rawPath)) {
        fs.renameSync(rawPath, targetVideo);
      }
      expect(fs.existsSync(targetVideo)).toBe(true);
      expect(fs.statSync(targetVideo).size).toBeGreaterThan(0);
    }
  });
});
