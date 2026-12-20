import { expect, type Locator, type Page } from "@playwright/test";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function openOrSelectCanvasTab(
  page: Page,
  kind: "app-flow" | "slide-deck" | "md" | "code",
  title: string
): Promise<Locator> {
  const tabLocator = page.getByRole("tab", { name: new RegExp(escapeRegExp(title)) }).first();
  if (await tabLocator.isVisible().catch(() => false)) {
    await tabLocator.click();
    return tabLocator;
  }

  await page.getByTestId("canvas-add-tab-btn").click();
  await expect(page.getByTestId("new-tab-popover-menu")).toBeVisible({ timeout: 5000 });
  await page.getByTestId("new-tab-name-input").fill(title);
  await page.getByTestId(`new-tab-item-${kind}`).click();
  await expect(tabLocator).toBeVisible({ timeout: 10000 });
  return tabLocator;
}

export async function ensureAppFlowTabActive(page: Page): Promise<void> {
  const userflowTab = page.getByTestId("canvas-tab-tab-userflow");
  if (await userflowTab.isVisible({ timeout: 2000 }).catch(() => false)) {
    const selected = await userflowTab.getAttribute("aria-selected");
    if (selected !== "true") {
      await userflowTab.click();
    }
    return;
  }
  await openOrSelectCanvasTab(page, "app-flow", "app-flow.html");
}

/**
 * Restores `tab-userflow` (`app-flow.html`) as the active tab and flushes the
 * debounced workspace-tabs save so tests sharing the default SQLite project
 * never leave `presentation-deck.html` active (which auto-collapses chat).
 */
export async function restoreAppFlowTabActive(page: Page): Promise<void> {
  if (page.isClosed()) return;
  const userflowTab = page.getByTestId("canvas-tab-tab-userflow");
  const isVisible = await userflowTab.isVisible({ timeout: 1500 }).catch(() => false);
  if (!isVisible) return;
  const selected = await userflowTab.getAttribute("aria-selected").catch(() => null);
  if (selected === "true") return;
  const savePromise = page
    .waitForResponse(
      (res) =>
        res.url().includes("/workspace-tabs") &&
        res.request().method() === "PUT" &&
        res.status() < 400,
      { timeout: 4000 }
    )
    .catch(() => null);
  await userflowTab.click().catch(() => undefined);
  await savePromise;
}

export async function ensureLiveUserflowScreenOnStage(page: Page): Promise<void> {
  // Always ensure we are on an HTML/app-flow tab rather than returning early on a slide-deck iframe.
  const stageToolbar = page.getByTestId("contextual-stage-toolbar");
  const currentKind = (await stageToolbar.getAttribute("data-tab-kind").catch(() => null)) || "";
  if (currentKind && currentKind !== "html") {
    await ensureAppFlowTabActive(page);
    await expect(stageToolbar).toHaveAttribute("data-tab-kind", "html", { timeout: 10000 });
  } else {
    const userflowTab = page.getByTestId("canvas-tab-tab-userflow");
    if (await userflowTab.isVisible().catch(() => false)) {
      if ((await userflowTab.getAttribute("aria-selected")) !== "true") {
        await userflowTab.click();
      }
    }
  }

  const iframe = page.getByTestId("sandboxed-html-iframe").first();
  if (await iframe.isVisible().catch(() => false)) {
    return;
  }

  const flowTab = page.getByTestId("lens-userflow-btn");
  if (await flowTab.isVisible().catch(() => false)) {
    const selected = await flowTab.getAttribute("aria-selected");
    if (selected !== "true") {
      await flowTab.click();
    }
  } else {
    await ensureAppFlowTabActive(page);
  }

  const nodeCards = page.locator(".dag-node-card");
  if ((await nodeCards.count()) === 0) {
    const addBtn = page.locator(".dag-right-vertical-dock button").first();
    await expect(addBtn).toBeVisible({ timeout: 10000 });
    await addBtn.click();
    await expect(nodeCards.first()).toBeVisible({ timeout: 10000 });
  }

  await nodeCards.first().click();
  await expect(iframe).toBeVisible({ timeout: 15000 });
}

export async function dismissOnboardingWizardLoop(page: Page): Promise<void> {
  const wizardHeading = page.getByRole("heading", {
    name: /Chào mừng đến Cowok-Design|Welcome to Cowok-Design|Cowok-Design/i,
  });
  const shown = await wizardHeading
    .waitFor({ state: "visible", timeout: 3000 })
    .then(() => true)
    .catch(() => false);
  if (!shown) return;
  for (let step = 0; step < 6; step += 1) {
    const finishBtn = page.getByRole("button", { name: /Hoàn tất|Finish|完了/i }).first();
    if (await finishBtn.isVisible().catch(() => false)) {
      await finishBtn.click();
      break;
    }
    const nextBtn = page.getByRole("button", { name: /Tiếp tục|Next|次へ/i }).first();
    if (await nextBtn.isVisible().catch(() => false)) {
      await nextBtn.click();
      await page.waitForTimeout(150);
    } else {
      break;
    }
  }
  await expect(wizardHeading).toBeHidden({ timeout: 15000 });
}
