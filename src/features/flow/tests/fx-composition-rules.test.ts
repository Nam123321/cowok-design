// @story 17.2
// @implements AC-09 (FX Channel Composition Matrix: Exclusive Single-Select vs Multi-Combine & Orthogonal Cross-Channel Stacking)
import { describe, expect, it } from "vitest";
import {
  applyFxPreviewWithRules,
  applyFxToggleWithRules,
  DEFAULT_MASTER_FX_CATALOG,
  FX_CHANNEL_SELECTION_MODE,
  MAX_MULTI_CHANNEL_FX,
  resolveFxCardActionState,
  type FxStackEntry,
} from "../../../lib/validations/material-vault";

function findFx(id: string) {
  const item = DEFAULT_MASTER_FX_CATALOG.find((x) => x.id === id);
  if (!item) throw new Error(`Missing FX seed ${id}`);
  return item;
}

describe("Story 17.2 FX Mutual-Exclusion vs Multi-Combine Rules", () => {
  it("classifies entrance/hover/border_glow/ambient as exclusive and data_interactive as multi", () => {
    expect(FX_CHANNEL_SELECTION_MODE.entrance).toBe("exclusive");
    expect(FX_CHANNEL_SELECTION_MODE.hover).toBe("exclusive");
    expect(FX_CHANNEL_SELECTION_MODE.border_glow).toBe("exclusive");
    expect(FX_CHANNEL_SELECTION_MODE.ambient_particles_3d).toBe("exclusive");
    expect(FX_CHANNEL_SELECTION_MODE.data_interactive).toBe("multi");
    expect(MAX_MULTI_CHANNEL_FX).toBe(3);
  });

  it("replaces an active FX in the same exclusive channel while keeping orthogonal channels intact", () => {
    const reveal = findFx("reveal");
    const revealLeft = findFx("reveal-left");
    const glowBorder = findFx("glow-border");

    expect(resolveFxCardActionState(reveal, []).kind).toBe("select");

    let stack: FxStackEntry[] = applyFxToggleWithRules([], reveal);
    expect(stack.map((s) => s.fxId)).toEqual(["reveal"]);

    // Orthogonal channel shows "combine"
    expect(resolveFxCardActionState(glowBorder, stack).kind).toBe("combine");
    stack = applyFxToggleWithRules(stack, glowBorder);
    expect(stack.map((s) => s.fxId)).toEqual(["reveal", "glow-border"]);

    // Sibling in exclusive "entrance" channel shows "replace" and replaces only "reveal"
    const siblingAction = resolveFxCardActionState(revealLeft, stack);
    expect(siblingAction.kind).toBe("replace");
    expect(siblingAction.replacedEntry?.fxId).toBe("reveal");

    stack = applyFxToggleWithRules(stack, revealLeft);
    expect(stack.map((s) => s.fxId)).toEqual(["glow-border", "reveal-left"]);

    // Non-dirty hover preview also obeys mutual exclusion without dropping glow-border
    const preview = applyFxPreviewWithRules(stack, reveal);
    expect(preview.map((s) => s.fxId)).toEqual(["glow-border", "reveal"]);
    expect(stack.map((s) => s.fxId)).toEqual(["glow-border", "reveal-left"]);

    // Toggling active FX removes only itself
    stack = applyFxToggleWithRules(stack, revealLeft);
    expect(stack.map((s) => s.fxId)).toEqual(["glow-border"]);
  });

  it("stacks up to MAX_MULTI_CHANNEL_FX (3) concurrent MIT micro-interactions in data_interactive and blocks the 4th", () => {
    const multiItems = DEFAULT_MASTER_FX_CATALOG.filter((x) => x.fxChannel === "data_interactive");
    expect(multiItems.length).toBeGreaterThanOrEqual(4);

    let stack: FxStackEntry[] = [];
    for (let i = 0; i < 3; i++) {
      expect(resolveFxCardActionState(multiItems[i]!, stack).kind).toBe("combine");
      stack = applyFxToggleWithRules(stack, multiItems[i]!);
    }
    expect(stack).toHaveLength(3);

    // 4th entry in data_interactive hits cap
    expect(resolveFxCardActionState(multiItems[3]!, stack).kind).toBe("limit");
    const capped = applyFxToggleWithRules(stack, multiItems[3]!);
    expect(capped).toHaveLength(3);

    // Active ones remain toggleable off
    expect(resolveFxCardActionState(multiItems[1]!, stack).kind).toBe("active");
    const afterRemove = applyFxToggleWithRules(stack, multiItems[1]!);
    expect(afterRemove).toHaveLength(2);
    expect(resolveFxCardActionState(multiItems[3]!, afterRemove).kind).toBe("combine");
  });
});
