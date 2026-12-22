// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ChatMessageProse } from "../ChatMessageProse";
import { AgentChatComposer } from "../ChatPrimitivesBridge";
import { ModelPickerQuotaPopover } from "../ModelPickerQuotaPopover";

afterEach(() => {
  cleanup();
});

vi.mock("@/hooks/useDoctorProvidersUsage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/useDoctorProvidersUsage")>();
  const mockModel = {
    id: "agy:gemini-4-neon-high",
    label: "Gemini 4 Neon (High)",
    providerId: "agy",
    providerName: "Antigravity CLI",
    complianceLane: "byos_local_cli",
    supportedEfforts: ["low", "medium", "high"],
    defaultEffort: "medium",
    recommended: true,
  };
  return {
    ...actual,
    collectSelectableModels: () => [mockModel],
    useDoctorProvidersUsage: () => ({
      loading: false,
      checkedAtEpochMs: Date.now(),
      refresh: vi.fn(),
      readyTools: [],
      usageProviders: [],
      registryModels: [],
      disabledModelIds: [],
      getUsageForProvider: () => null,
    }),
    useSyncedDefaultModel: (fallback: { id: string; label: string }) => [fallback, vi.fn()] as const,
  };
});

describe("ChatMessageProse", () => {
  it("formats inline numbered points into structured list items and collapses technical HTML code blocks", () => {
    const sample = [
      "Mình đã thiết kế xong luồng: 1. **Trang chủ Hero**: Trình diễn tương tác. 2. **Đấu trường**: So sánh 4 phương án.",
      "",
      "```html",
      "<!DOCTYPE html><html><body><h1>cowok-design</h1></body></html>",
      "```",
    ].join("\n");

    const { container } = render(<ChatMessageProse text={sample} />);
    const listItems = container.querySelectorAll("ol > li");
    expect(listItems.length).toBe(2);
    expect(listItems[0].textContent).toContain("Trang chủ Hero");
    expect(listItems[1].textContent).toContain("Đấu trường");

    const toggle = screen.getByTestId("chat-tech-details-toggle");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector("pre")).toBeNull();

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector("pre")?.textContent).toContain("cowok-design");
  });

  it("collapses unclosed fenced HTML code blocks cleanly without leaking raw markup", () => {
    const truncated = [
      "Tóm tắt luồng trang chủ đã dựng:",
      "",
      "```html",
      "<!DOCTYPE html><html><body><section>Hero Demo</section>",
    ].join("\n");

    const { container } = render(<ChatMessageProse text={truncated} />);
    const toggle = screen.getByTestId("chat-tech-details-toggle");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(container.textContent).toContain("Tóm tắt luồng trang chủ đã dựng:");
    expect(container.textContent).not.toContain("Hero Demo");
  });
});

describe("AgentChatComposer processing and hover stop controls", () => {
  it("renders rotating processing spinner and swaps to hover stop icon to abort", () => {
    const onStop = vi.fn();
    const onSend = vi.fn();
    render(
      <AgentChatComposer
        inputValue=""
        onInputChange={vi.fn()}
        onSend={onSend}
        isProcessing={true}
        onStop={onStop}
        attachmentChips={[]}
      />
    );

    const btn = screen.getByTestId("chat-composer-send-btn") as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute("data-state")).toBe("processing");
    expect(screen.getByTestId("chat-composer-processing-spinner")).toBeTruthy();

    fireEvent.mouseEnter(btn);
    expect(screen.getByTestId("chat-composer-stop-icon")).toBeTruthy();

    fireEvent.click(btn);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(onSend).not.toHaveBeenCalled();
  });
});

describe("ModelPickerQuotaPopover chevron alignment", () => {
  it("renders composer-effort-select with appearance none and matching 10px chevron-down icon", () => {
    render(
      <ModelPickerQuotaPopover
        selectedModel={{ id: "agy:gemini-4-neon-high", label: "Gemini 4 Neon (High)" }}
        onSelectModel={vi.fn()}
      />
    );

    const pill = screen.getByTestId("composer-effort-pill");
    const select = screen.getByTestId("composer-effort-select") as HTMLSelectElement;
    expect(select.style.appearance).toBe("none");
    const svgs = pill.querySelectorAll("svg");
    expect(svgs.length).toBe(1);
    expect(svgs[0].getAttribute("width")).toBe("10");
    expect(svgs[0].getAttribute("height")).toBe("10");
  });

  it("prevents provider accordion cards from shrinking vertically inside the scrollable model list", () => {
    render(
      <ModelPickerQuotaPopover
        selectedModel={{ id: "agy:gemini-4-neon-high", label: "Gemini 4 Neon (High)" }}
        onSelectModel={vi.fn()}
      />
    );

    fireEvent.click(screen.getByTestId("composer-model-picker-btn"));
    const popover = screen.getByTestId("composer-model-popover") as HTMLElement;
    const scrollList = screen.getByTestId("composer-model-scroll-list") as HTMLElement;
    const groupCard = screen.getByTestId("composer-model-group-Antigravity CLI") as HTMLElement;
    const toggleBtn = screen.getByTestId("composer-model-group-toggle-Antigravity CLI") as HTMLElement;

    expect(popover.style.overflowY).toBe("hidden");
    expect(scrollList.style.overflowY).toBe("auto");
    expect(scrollList.style.overscrollBehavior).toBe("contain");
    expect(groupCard.style.flexShrink).toBe("0");
    expect(toggleBtn.style.flexShrink).toBe("0");
  });
});
