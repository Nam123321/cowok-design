// @vitest-environment jsdom
// @story 17.9
// @implements AC-01, AC-02, AC-03, AC-05 (2-Tier Specs, Deliverables SDK, .docx Intake, Chat Trigger, Blueprint Overflow & 3-Tier Pattern UI)
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  DeliverablesClient,
} from "../../src/api/deliverables";
import type { PresentationApiClientLike } from "../../src/api/presentation";
import { normalizeTwoTierSpecKey } from "../../src/lib/validations/deliverables";
import {
  ALLOWED_CHAT_ATTACHMENT_ACCEPT,
  readSelectedChatFiles,
} from "../../src/features/chat-vault/read-selected-chat-files";
import { CasDropzonePanel } from "../../src/features/chat-vault/CasDropzonePanel";
import { AgentChatComposer } from "../../src/components/workbench/ChatPrimitivesBridge";
import { HtmlPreviewToolbar } from "../../src/features/flow/components/HtmlPreviewToolbar";
import { ProjectSyncReviewModal } from "../../src/features/flow/components/ProjectSyncReviewModal";
import { UxPatternLockPopover } from "../../src/features/sketch-polish/UxPatternLockPopover";
import { SpecHierarchyTree } from "../../src/features/brand-studio/SpecHierarchyTree";
import type { SyncPreviewItem } from "../../src/lib/validations/material-vault";
import type { HiddenSpecDocument } from "../../src/lib/validations/cognitive-studio";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";

const DELIVERABLE_FE_FILES = [
  "src/lib/validations/deliverables.ts",
  "src/lib/validations/deliverable-patterns.ts",
  "src/api/deliverables.ts",
  "src/features/chat-vault/read-selected-chat-files.ts",
  "src/features/chat-vault/CasDropzonePanel.tsx",
  "src/components/workbench/NewDeliverableTrigger.tsx",
  "src/components/workbench/ChatPrimitivesBridge.tsx",
  "src/features/flow/components/HtmlPreviewToolbarControls.tsx",
  "src/features/flow/components/HtmlPreviewToolbar.tsx",
  "src/features/flow/components/ProjectSyncReviewModal.tsx",
  "src/features/sketch-polish/UxPatternLockPopover.tsx",
  "src/features/brand-studio/SpecHierarchyTree.tsx",
];

describe("Story 17.9 — 2-Tier Specs, Deliverables SDK, .docx Intake, Chat Trigger & 3-Tier Pattern UI", () => {
  it("AC-01 & AC-02: DeliverablesClient validates every response via Zod .parse() and normalizes 01..09 legacy aliases", async () => {
    expect(normalizeTwoTierSpecKey("01_PRODUCT_BRIEF.md")).toEqual({
      tier: 1,
      canonicalKey: "PROJECT_CONTEXT",
      filename: "PROJECT_CONTEXT.md",
    });
    expect(normalizeTwoTierSpecKey("03_UX_FLOW")).toEqual({
      tier: 2,
      canonicalKey: "BLUEPRINT",
      filename: "BLUEPRINT.md",
    });

    const capsule = {
      id: "CAP-01",
      tenantId: "tenant-1",
      projectId: PROJECT_ID,
      kind: "deck",
      slug: "series-a-pitch",
      title: "Series A Pitch",
      audience: "VCs",
      goal: "Raise $8M",
      htmlRelpath: "series-a-pitch.html",
      blueprintRelpath: ".cowok-design/deliverables/decks/series-a-pitch/BLUEPRINT.md",
      artifactManifestRelpath: ".cowok-design/deliverables/decks/series-a-pitch/artifact.json",
      deckId: "deck-1",
      sessionId: "sess-1",
      sourceAttachmentIds: ["att-docx-1"],
      revision: 1,
      createdAt: 1000,
      updatedAt: 1000,
    };
    const specDoc = {
      capsuleId: "CAP-01",
      specKey: "BLUEPRINT.md",
      revision: 2,
      contentSha256: "a".repeat(64),
      contentMarkdown: "# Blueprint\n- Slide 1",
      updatedAt: 2000,
    };
    const patternEntry = {
      id: "pat-1",
      projectId: PROJECT_ID,
      patternSlug: "deck-single-chart",
      title: "Single Chart Focus",
      kindCategory: "ux_pattern",
      enforcement: "promoted",
      scopeType: "kind",
      appliesTo: ["deck"],
      specExcerpt: "One primary chart per slide",
      revision: 1,
      createdAt: 1000,
      updatedAt: 1000,
    };

    const mockClient = {
      request: vi.fn(async (url: string, _schema: unknown, init?: RequestInit) => {
        const method = init?.method || "GET";
        if (url.endsWith("/deliverables") && method === "GET") return { capsules: [capsule] };
        if (url.endsWith("/deliverables") && method === "POST") {
          return { capsule, createdSessionId: "sess-new", initialSpecs: [specDoc] };
        }
        if (url.includes("/specs/BLUEPRINT")) return { spec: specDoc };
        if (url.endsWith("/sync-blueprint")) {
          return { capsule: { ...capsule, revision: 2 }, blueprintSpec: specDoc, syncedSlideCount: 3 };
        }
        if (url.includes("/patterns/promote") || url.includes("/patterns/collect") || url.includes("/patterns/demote")) {
          return { entry: patternEntry, markdownRevision: 2 };
        }
        if (url.includes("/patterns")) return { entries: [patternEntry], markdownRevision: 2 };
        if (url.endsWith("/docx-intake")) {
          return {
            title: "Series A Memo",
            headings: ["Problem", "Traction"],
            sections: [{ heading: "Problem", paragraphs: ["Manual CRM"], bullets: ["Slow"] }],
            extractedTables: [{ headers: ["Quarter", "ARR"], rows: [["Q4", "$1.2M"]] }],
            casAttachmentId: "att-docx-1",
          };
        }
        return {};
      }),
    };

    const sdk = new DeliverablesClient(mockClient as unknown as PresentationApiClientLike);
    expect((await sdk.listDeliverables(PROJECT_ID)).capsules).toHaveLength(1);
    expect((await sdk.createDeliverable(PROJECT_ID, { kind: "deck", title: "Series A Pitch", sessionMode: "new_clean" })).createdSessionId).toBe("sess-new");
    expect((await sdk.getDeliverableSpec(PROJECT_ID, "CAP-01", "03_UX_FLOW.md")).spec.revision).toBe(2);
    expect((await sdk.putDeliverableSpec(PROJECT_ID, "CAP-01", "BLUEPRINT", { contentMarkdown: "# Updated", expectedRevision: 2 })).spec.specKey).toBe("BLUEPRINT.md");
    expect((await sdk.syncDeliverableBlueprint(PROJECT_ID, "CAP-01", { direction: "html_to_blueprint", expectedRevision: 1 })).syncedSlideCount).toBe(3);
    expect((await sdk.listProjectPatterns(PROJECT_ID, { kind: "deck", scope: "kind" })).entries[0]?.patternSlug).toBe("deck-single-chart");
    expect((await sdk.collectProjectPattern(PROJECT_ID, { title: "Single Chart Focus" })).markdownRevision).toBe(2);
    expect((await sdk.promoteProjectPattern(PROJECT_ID, { title: "Single Chart Focus", appliesTo: "deck", scopeType: "kind", specExcerpt: "1 chart" })).entry?.enforcement).toBe("promoted");
    expect((await sdk.demoteProjectPattern(PROJECT_ID, { patternSlug: "deck-single-chart" })).markdownRevision).toBe(2);
    expect((await sdk.ingestDocxMaterial({ attachmentId: "att-docx-1" })).title).toBe("Series A Memo");
  });

  it("AC-02: enables .docx in attachment accept filter, CasDropzonePanel, and binary CAS extraction", async () => {
    expect(ALLOWED_CHAT_ATTACHMENT_ACCEPT).toContain(".docx");
    expect(ALLOWED_CHAT_ATTACHMENT_ACCEPT).toContain("application/vnd.openxmlformats-officedocument.wordprocessingml.document");

    render(<CasDropzonePanel sessionId="sess-1" />);
    const input = screen.getByTestId("cas-dropzone-file-input") as HTMLInputElement;
    expect(input.getAttribute("accept")).toContain(".docx");

    const docxFile = new File(["PK\x03\x04binary"], "series-a.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    const parsed = await readSelectedChatFiles([docxFile]);
    expect(parsed.names).toEqual(["series-a.docx"]);
    expect(parsed.binaryFiles).toHaveLength(1);
    expect(parsed.snippets["series-a.docx"]).toBeUndefined();
  });

  it("AC-03: ✦ Ấn phẩm mới ▾ attaches Intent Chip on empty chat and opens Smart Session Creation popover on non-empty chat", () => {
    const onSelect = vi.fn();
    const { rerender } = render(
      <AgentChatComposer
        inputValue=""
        onInputChange={vi.fn()}
        onSend={vi.fn()}
        attachmentChips={[]}
        conversationMessageCount={0}
        onSelectDeliverableIntent={onSelect}
      />
    );

    fireEvent.click(screen.getByTestId("chat-new-deliverable-btn"));
    expect(screen.getByTestId("chat-new-deliverable-menu")).toBeTruthy();
    expect(screen.getByTestId("new-deliverable-kind-deck")).toBeTruthy();
    expect(screen.getByTestId("new-deliverable-kind-website")).toBeTruthy();
    expect(screen.getByTestId("new-deliverable-kind-app")).toBeTruthy();

    fireEvent.click(screen.getByTestId("new-deliverable-kind-deck"));
    expect(onSelect).toHaveBeenCalledWith({ kind: "deck", sessionMode: "current_session" });
    expect(screen.getByTestId("chat-deliverable-intent-chip")).toBeTruthy();
    expect(screen.queryByTestId("smart-session-creation-popover")).toBeNull();

    fireEvent.click(screen.getByTestId("chat-deliverable-intent-dismiss-btn"));
    expect(screen.queryByTestId("chat-deliverable-intent-chip")).toBeNull();

    rerender(
      <AgentChatComposer
        inputValue=""
        onInputChange={vi.fn()}
        onSend={vi.fn()}
        attachmentChips={[]}
        conversationMessageCount={3}
        onSelectDeliverableIntent={onSelect}
      />
    );
    fireEvent.click(screen.getByTestId("chat-new-deliverable-btn"));
    fireEvent.click(screen.getByTestId("new-deliverable-kind-website"));

    expect(screen.getByTestId("smart-session-creation-popover")).toBeTruthy();
    expect(screen.getByTestId("smart-session-new-clean-btn")).toBeTruthy();
    expect(screen.getByTestId("smart-session-carryover-btn")).toBeTruthy();
    expect(screen.getByTestId("smart-session-stay-current-btn")).toBeTruthy();

    fireEvent.click(screen.getByTestId("smart-session-new-clean-btn"));
    expect(onSelect).toHaveBeenLastCalledWith({ kind: "website", sessionMode: "new_clean" });
  });

  it("AC-02 & AC-01: Overflow menu renders Xem kịch bản (Blueprint) and SpecHierarchyTree groups 4 Tier-1 + Tier-2 Capsules with 01..09 fallback", () => {
    const onOpenBlueprint = vi.fn();
    render(
      <HtmlPreviewToolbar
        pointerMode="interact"
        onSetPointerMode={vi.fn()}
        isInlineCodeOpen={false}
        onToggleInlineCode={vi.fn()}
        viewportPreset="desktop-1440"
        onSetViewportPreset={vi.fn()}
        aspectRatio="auto"
        onSetAspectRatio={vi.fn()}
        isPresenting={false}
        onTogglePresenting={vi.fn()}
        isLeftStructureHidden={false}
        onToggleLeftStructureHidden={vi.fn()}
        hasActiveCapsule
        onOpenBlueprint={onOpenBlueprint}
      />
    );
    fireEvent.click(screen.getByTestId("toolbar-more-actions-btn"));
    fireEvent.click(screen.getByTestId("overflow-open-blueprint-btn"));
    expect(onOpenBlueprint).toHaveBeenCalledTimes(1);

    const legacySpecs: HiddenSpecDocument[] = [
      { specKey: "01_PRODUCT_BRIEF", title: "01", revision: 1, contentSha256: "a".repeat(64), contentMarkdown: "# Brief", updatedAt: 1 },
      { specKey: "02_BRAND_IDENTITY", title: "02", revision: 2, contentSha256: "b".repeat(64), contentMarkdown: "# Brand", updatedAt: 1 },
      { specKey: "03_UX_FLOW", title: "03", revision: 1, contentSha256: "c".repeat(64), contentMarkdown: "# Flow", updatedAt: 1 },
    ];
    const onTier1 = vi.fn();
    const onTier2 = vi.fn();
    const { rerender } = render(
      <SpecHierarchyTree
        specs={legacySpecs}
        capsules={[]}
        selectedTier1Key="02_BRAND_IDENTITY"
        onSelectTier1Spec={onTier1}
        onSelectTier2Spec={onTier2}
      />
    );
    expect(screen.getByTestId("spec-tier-1-group")).toBeTruthy();
    expect(screen.getByTestId("spec-tier-2-legacy")).toBeTruthy();
    fireEvent.click(screen.getByTestId("spec-tree-tier1-PROJECT_CONTEXT"));
    expect(onTier1).toHaveBeenCalledWith("01_PRODUCT_BRIEF");

    rerender(
      <SpecHierarchyTree
        specs={legacySpecs}
        capsules={[
          {
            id: "cap-deck-1",
            tenantId: "local-default",
            projectId: PROJECT_ID,
            kind: "deck",
            slug: "q4-board-review",
            title: "Q4 Board Review",
            audience: "Board",
            goal: "Review",
            htmlRelpath: "q4-board-review.html",
            blueprintRelpath: ".cowok-design/deliverables/decks/q4-board-review/BLUEPRINT.md",
            artifactManifestRelpath: "",
            sourceAttachmentIds: [],
            revision: 1,
            createdAt: 1,
            updatedAt: 1,
          },
        ]}
        selectedTier1Key="02_BRAND_IDENTITY"
        onSelectTier1Spec={onTier1}
        onSelectTier2Spec={onTier2}
      />
    );
    expect(screen.getByTestId("spec-capsule-q4-board-review")).toBeTruthy();
    fireEvent.click(screen.getByTestId("spec-tree-tier2-q4-board-review-BLUEPRINT"));
    expect(onTier2).toHaveBeenCalledWith("cap-deck-1", "BLUEPRINT");
  });

  it("AC-01 & AC-05: ProjectSyncReviewModal 3-tier mode/scope & UxPatternLockPopover scope tabs + Reference/Promoted toggle", async () => {
    const syncItems: SyncPreviewItem[] = [
      {
        itemId: "sync-card-radius",
        category: "radius_and_surface",
        summaryKey: "editPlane.sync.catSurface",
        beforeValue: "flat",
        afterValue: "elevated",
        defaultChecked: true,
        affectedScreens: [{ screenId: "SCR-1", screenTitle: "Home", matchedCount: 2 }],
        affectedElementCount: 2,
        skippedLockedElements: [],
        targetSpecKeys: ["DESIGN_TOKENS.md"],
        generatedArtifacts: [],
      },
    ];
    const onExecute = vi.fn();
    render(
      <ProjectSyncReviewModal
        isOpen
        syncItems={syncItems}
        currentSpecRevision={5}
        onClose={vi.fn()}
        onExecuteSync={onExecute}
      />
    );
    fireEvent.change(screen.getByTestId("project-sync-mode-select"), { target: { value: "reference" } });
    fireEvent.change(screen.getByTestId("promote-pattern-scope-select"), { target: { value: "kind" } });
    fireEvent.click(screen.getByTestId("project-sync-execute-btn"));
    expect(onExecute).toHaveBeenCalledWith({
      checkedItemIds: ["sync-card-radius"],
      uncheckedLocalItemIds: [],
      expectedSpecRevision: 5,
      tierDecisions: [{ itemId: "sync-card-radius", mode: "reference", scope: "kind" }],
    });

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/auth/local-session")) {
        return new Response(JSON.stringify({ sessionToken: "tok" }), { status: 200 });
      }
      if (url.includes("/patterns/promote") || url.includes("/patterns/demote")) {
        return new Response(JSON.stringify({ entry: null, markdownRevision: 2 }), { status: 200 });
      }
      if (url.includes("/patterns")) {
        return new Response(
          JSON.stringify({
            entries: [
              {
                id: "pat-1",
                tenantId: "t1",
                projectId: PROJECT_ID,
                patternSlug: "deck-16-9-safe-grid",
                title: "16:9 Safe-Area Typography Grid",
                kindCategory: "layout_grammar",
                enforcement: "promoted",
                scopeType: "kind",
                appliesTo: ["deck"],
                specExcerpt: "Server-loaded safe-area grid",
                createdAt: 1,
                updatedAt: 1,
              },
              {
                id: "pat-2",
                tenantId: "t1",
                projectId: PROJECT_ID,
                patternSlug: "deck-single-chart-focus",
                title: "Max 1 Primary Chart per Slide",
                kindCategory: "ux_pattern",
                enforcement: "reference",
                scopeType: "kind",
                appliesTo: ["deck"],
                specExcerpt: "Single chart focus",
                createdAt: 1,
                updatedAt: 1,
              },
            ],
            markdownRevision: 1,
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ ok: true, requestId: "r", data: { projectId: PROJECT_ID, selectedNavigation: "Topbar + Tabs", patterns: [], revision: 1, updatedAt: 1 } }), { status: 200 });
    });

    render(<UxPatternLockPopover projectId={PROJECT_ID} activeDeliverableKind="deck" />);
    fireEvent.click(screen.getByTestId("ux-pattern-lock-btn"));
    expect(screen.getByTestId("ux-pattern-scope-tabs")).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText("Server-loaded safe-area grid")).toBeTruthy();
    });

    // Toggle reference -> promoted via quick enforcement pill
    fireEvent.click(screen.getByTestId("ux-pattern-enforcement-toggle-deck-single-chart-focus"));
    await waitFor(() => {
      expect(fetchSpy.mock.calls.some(([u]) => String(u).includes("/patterns/promote"))).toBe(true);
    });

    // Uncheck server-promoted pattern via checkbox, then save batch -> calls /patterns/demote
    const item = screen.getByTestId("ux-pattern-item-deck-16-9-safe-grid");
    fireEvent.click(within(item).getByRole("checkbox"));
    fireEvent.click(screen.getByTestId("ux-pattern-save-lock-btn"));
    await waitFor(() => {
      expect(fetchSpy.mock.calls.some(([u]) => String(u).includes("/patterns/demote"))).toBe(true);
    });
  });

  it("AC-05: enforces Formatting Guardian (FG-1..FG-5) zero Buffer.*, zero dark:, zero .toLocaleString(), zero hardcoded hex across Story 17.9 FE files", () => {
    for (const relPath of DELIVERABLE_FE_FILES) {
      const content = fs.readFileSync(path.resolve(process.cwd(), relPath), "utf8");
      expect(content, `${relPath} must not call .toLocaleString()`).not.toMatch(/\.toLocale(?:Date|Time)?String\s*\(/);
      expect(content, `${relPath} must not call new Intl.NumberFormat`).not.toMatch(/new\s+Intl\.(?:Number|DateTime)Format/);
      expect(content, `${relPath} must not use Node Buffer`).not.toMatch(/\bBuffer\./);
      expect(content, `${relPath} must not use Tailwind dark: classes`).not.toMatch(/\bdark:[a-z]/);
      expect(content, `${relPath} must not hardcode hex colors`).not.toMatch(/#[0-9a-fA-F]{6}\b/);
    }
  });
});
