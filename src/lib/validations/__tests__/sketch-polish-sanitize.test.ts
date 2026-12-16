import { describe, expect, it } from "vitest";
import {
  stripUndefinedFromJsonRecord,
  SurgicalPatchRequestSchema,
} from "../sketch-polish";

describe("stripUndefinedFromJsonRecord", () => {
  it("strips undefined optional fields from nested fxStack entries before SurgicalPatchRequestSchema parse", () => {
    const rawPayloadJson = {
      fxStack: [
        { fxId: "tilt-3d", channel: "hover", motionAttr: "tilt" },
        { fxId: "reveal-up", channel: "enter", microAttr: undefined, iconAnimAttr: undefined },
        { fxId: "radar-sweep", channel: "ambient", motionAttr: undefined, microAttr: undefined, iconAnimAttr: undefined },
      ],
      nested: { keep: "ok", drop: undefined },
    };

    const normalized = stripUndefinedFromJsonRecord(rawPayloadJson);
    const parsed = SurgicalPatchRequestSchema.parse({
      projectId: "11111111-1111-4111-8111-111111111111",
      screenId: "slide-1",
      baseArtifactSha256: "a".repeat(64),
      ffId: "ff-hero-card",
      opKind: "TOKEN_SWAP",
      payloadJson: normalized,
    });

    const parsedStack = parsed.payloadJson.fxStack as Array<Record<string, unknown>>;
    expect(parsedStack).toHaveLength(3);
    expect("microAttr" in parsedStack[1]).toBe(false);
    expect("iconAnimAttr" in parsedStack[1]).toBe(false);
    expect("motionAttr" in parsedStack[2]).toBe(false);
    expect(parsed.payloadJson.nested).toEqual({ keep: "ok" });
  });
});
