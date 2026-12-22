/** @vitest-environment jsdom */
// @story 04.4, 16.3
// @covers Slash command autocomplete detection, live catalog loading, keyboard selection & Escape dismiss
import React, { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as aiHarnessApi from "@/api/ai-harness";
import { AgentChatComposer } from "@/components/workbench/ChatPrimitivesBridge";
import {
  applySlashCommandSelection,
  detectActiveSlashQuery,
} from "@/components/workbench/SlashCommandPopover";

const MOCK_SHA = "a".repeat(64);

const ComposerHarness: React.FC<{ projectId?: string; onSend?: () => void }> = ({
  projectId,
  onSend = vi.fn(),
}) => {
  const [val, setVal] = useState("");
  return (
    <AgentChatComposer
      projectId={projectId}
      inputValue={val}
      onInputChange={setVal}
      onSend={onSend}
      attachmentChips={[]}
    />
  );
};

describe("SlashCommandPopover & AgentChatComposer autocomplete", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("detects slash queries at start or after whitespace, ignoring URLs and completed commands", () => {
    expect(detectActiveSlashQuery("/", 1)).toEqual({ start: 0, end: 1, query: "" });
    expect(detectActiveSlashQuery("/lea", 4)).toEqual({ start: 0, end: 4, query: "lea" });
    expect(detectActiveSlashQuery("hello /map", 10)).toEqual({ start: 6, end: 10, query: "map" });
    expect(detectActiveSlashQuery("https://example.com/foo", 23)).toBeNull();
    expect(detectActiveSlashQuery("/learn my rule", 14)).toBeNull();
    expect(applySlashCommandSelection("hi /ma", { start: 3, end: 6, query: "ma" }, "/map-userflow")).toEqual({
      nextValue: "hi /map-userflow ",
      nextCaret: 17,
    });
  });

  it("shows built-in commands + live skills catalog on '/', supports Enter/Tab/Escape without premature send", async () => {
    vi.spyOn(aiHarnessApi, "getSkillsCatalog").mockResolvedValue({
      catalogSha256: MOCK_SHA,
      tier1IndexSha256: MOCK_SHA,
      totalSkills: 1,
      bucketCounts: {
        design_craft: 1,
        host_skills: 0,
        upstream_verbatim: 0,
        sqlite_plugin: 0,
        learn_card: 0,
        user_skill: 0,
        user_material: 0,
      },
      skills: [
        {
          skillId: "map-userflow",
          name: "map-userflow",
          version: "3.0.0",
          bucket: "design_craft",
          description: "Multi-page E2E userflow DAG",
          tags: ["userflow", "dag"],
          referencePaths: [],
          tier1TokenEstimate: 40,
          contentSha256: MOCK_SHA,
        },
      ],
      warnings: [],
      optionalPeers: [],
    });

    const onSend = vi.fn();
    render(<ComposerHarness projectId="11111111-1111-4111-8111-111111111111" onSend={onSend} />);
    const ta = screen.getByTestId("chat-composer-textarea") as HTMLDivElement;
    const setEditorText = (text: string, caret: number) => {
      ta.textContent = text;
      const r = document.createRange();
      r.setStart(ta.firstChild!, caret);
      r.collapse(true);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(r);
      fireEvent.input(ta);
    };

    setEditorText("/", 1);
    expect(screen.getByTestId("chat-composer-slash-popover")).toBeTruthy();
    expect(screen.getByTestId("chat-composer-slash-item-learn")).toBeTruthy();
    expect(screen.getByTestId("chat-composer-slash-item-crystallize")).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByTestId("chat-composer-slash-item-map-userflow")).toBeTruthy();
    });

    // Navigate down twice (learn -> crystallize -> map-userflow) and accept with Enter
    fireEvent.keyDown(ta, { key: "ArrowDown" });
    fireEvent.keyDown(ta, { key: "ArrowDown" });
    fireEvent.keyDown(ta, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    expect(ta.getAttribute("data-serialized-value")).toBe("/map-userflow ");
    expect(screen.queryByTestId("chat-composer-slash-popover")).toBeNull();

    // Typing slash again and pressing Escape dismisses popover without clearing text
    setEditorText("/lea", 4);
    expect(screen.getByTestId("chat-composer-slash-popover")).toBeTruthy();
    fireEvent.keyDown(ta, { key: "Escape" });
    expect(screen.queryByTestId("chat-composer-slash-popover")).toBeNull();
    expect(ta.getAttribute("data-serialized-value")).toBe("/lea");
  });
});
