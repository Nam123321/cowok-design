import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  analyzeMotionFrames,
  classifyEasingCurve,
  expandTraceFrames,
  scoreMotionReport,
} from "../../packages/design-craft/engine/motion-audit.mjs";
import { deCatalogLookup } from "../../packages/design-craft/engine/builder-tools.mjs";
import { qcLiveMotion } from "../../packages/design-craft/engine/qc-tools.mjs";
import { readResourceByUri } from "../../packages/design-craft/mcp/server.mjs";
import {
  applyMotionValues,
  decodeMotionValues,
  encodeMotionValues,
} from "../../packages/design-craft/engine/motion-share.mjs";

const REPO_ROOT = path.resolve(__dirname, "../..");
const DC_ROOT = path.join(REPO_ROOT, "packages", "design-craft");

describe("Phation/Reanimate/Stringers MIT Absorptions", () => {
  it("encodes and decodes tuned motion deltas and patches MOTION blocks safely", () => {
    const defaults = {
      snap: { stiffness: 300, damping: 28, mass: 1 },
      enter: [0.2, 0.8, 0.2, 1],
      staggerMs: 40,
    };
    const tuned = {
      snap: { stiffness: 420, damping: 32, mass: 1 },
      enter: [0.16, 1, 0.3, 1],
      staggerMs: 40, // unchanged -> omitted
    };
    const qs = encodeMotionValues(tuned, defaults);
    expect(qs).toContain("snap=s420_32_1");
    expect(qs).toContain("enter=b0.16_1_0.3_1");
    expect(qs).not.toContain("staggerMs");

    const decoded = decodeMotionValues(`https://example.com/preview?${qs}`);
    expect(decoded).toEqual({
      snap: { stiffness: 420, damping: 32, mass: 1 },
      enter: [0.16, 1, 0.3, 1],
    });

    const src = [
      "export const MOTION = {",
      "  snap: { type: 'spring', stiffness: 300, damping: 28, mass: 1 }, // keep me",
      "  staggerMs: 40,",
      "}",
    ].join("\n");
    const patched = applyMotionValues(src, decoded, "tuned test");
    expect(patched.applied).toEqual(["snap"]);
    expect(patched.skipped).toEqual(["enter"]);
    expect(patched.code).toContain("stiffness: 420, damping: 32, mass: 1");
    expect(patched.code).toContain("// keep me");
  });

  it("classifies linear vs ease-out vs overshoot curves and scores blockers deterministically", () => {
    const linear = Array.from({ length: 20 }, (_, i) => i * 10);
    expect(classifyEasingCurve(linear).family).toBe("linear");

    const easeOut = [0, 42, 72, 92, 105, 113, 117, 119, 120, 120];
    expect(classifyEasingCurve(easeOut).family).toBe("ease-out");

    const overshoot = [0, 40, 80, 115, 130, 126, 112, 100, 100];
    const overFit = classifyEasingCurve(overshoot);
    expect(overFit.family).toBe("overshoot-spring");
    expect(overFit.overshootRatio).toBeGreaterThan(0.22);

    const deltas = linear.map((x, idx) => [
      idx * 16,
      [[1, x, 20, 120, 40, 1, "", 4800, 1, "", 0, 0]],
      0,
      0,
    ]);
    const frames = expandTraceFrames(deltas);
    const analysis = analyzeMotionFrames(frames, 0);
    expect(analysis.movedAfterAct).toBe(true);
    expect(analysis.issues.some((i: { k: string }) => i.k === "linear-move")).toBe(true);

    const scored = scoreMotionReport(analysis.issues);
    expect(scored.status).toBe("FAIL");
    expect(scored.blockerCount).toBeGreaterThanOrEqual(1);
    expect(scoreMotionReport([]).status).toBe("PASS");
  });

  it("bundles 6 motion feels, core standard, merged 376 design systems with platforms, and mobile-ios-craft pack", () => {
    const feels = JSON.parse(fs.readFileSync(path.join(DC_ROOT, "catalogs/motion-feels.json"), "utf8"));
    expect(feels.feels.map((f: { id: string }) => f.id)).toEqual([
      "calm", "fluid", "snappy", "playful", "heavy", "mechanical",
    ]);
    const core = fs.readFileSync(path.join(DC_ROOT, "catalogs/motion-standard-core.md"), "utf8");
    expect(core).toContain("prefers-reduced-motion");

    const ds = JSON.parse(fs.readFileSync(path.join(DC_ROOT, "catalogs/design-systems/index.json"), "utf8"));
    expect(ds.count).toBeGreaterThanOrEqual(370);
    expect(ds.items.every((x: { platforms?: string[] }) => Array.isArray(x.platforms) && x.platforms.length >= 1)).toBe(true);
    const dell = ds.items.find((x: { slug: string }) => x.slug === "dell-1996");
    if (dell) expect(dell.category).not.toBe("ai");
    const calm = ds.items.find((x: { slug: string }) => x.slug === "calm");
    expect(calm?.platforms).toContain("mobile");
    expect(calm?.category).toBe("consumer");

    const packManifest = JSON.parse(fs.readFileSync(path.join(DC_ROOT, "optional-packs/mobile-ios-craft/manifest.json"), "utf8"));
    expect(packManifest.id).toBe("mobile-ios-craft");
    expect(packManifest.defaultOptIn).toBe(false);
    expect(packManifest.triggers).toContain("swiftui");

    const popular = JSON.parse(fs.readFileSync(path.join(DC_ROOT, "catalogs/popular-components.fe.json"), "utf8"));
    expect(popular.components.length).toBeGreaterThanOrEqual(25);
  });

  it("wires motion-feels, motion-standard-core, and optional qcLiveMotion trace/easing checks cleanly", () => {
    const feelsLookup = deCatalogLookup({ catalog: "motion-feels", query: "snappy" });
    expect(feelsLookup.ok).toBe(true);
    expect(feelsLookup.items).toHaveLength(1);
    expect(feelsLookup.items[0].id).toBe("snappy");

    const coreRes = readResourceByUri("cowok://design-craft/catalogs/motion-standard-core", { rootDir: REPO_ROOT });
    expect(coreRes.contents[0].mimeType).toBe("text/markdown");
    expect(coreRes.contents[0].text).toContain("prefers-reduced-motion");

    const cleanHtml = `<!doctype html><html><head><link rel="icon" href="data:,"></head><body><style>@media (prefers-reduced-motion: reduce){}</style></body></html>`;
    const legacy = qcLiveMotion({ html: cleanHtml });
    expect(legacy.passed).toBe(true);
    expect("motionAudit" in legacy).toBe(false);
    expect("easingCheck" in legacy).toBe(false);

    const linearFrames = Array.from({ length: 20 }, (_, i) => [
      i * 16,
      [[1, i * 10, 20, 120, 40, 1, "", 4800, 1, "", 0, 0]],
      0,
      0,
    ]);
    const traced = qcLiveMotion({
      html: cleanHtml,
      traceFrames: linearFrames,
      actFrame: 0,
      easingSample: [0, 40, 80, 115, 130, 126, 112, 100, 100],
    }) as {
      passed: boolean;
      motionAudit?: { status: string };
      easingCheck?: { family: string };
      issues: Array<{ ruleId: string }>;
    };
    expect(traced.passed).toBe(false);
    expect(traced.motionAudit?.status).toBe("FAIL");
    expect(traced.easingCheck?.family).toBe("overshoot-spring");
    expect(traced.issues.some((i: { ruleId: string }) => i.ruleId === "MOTION_TRACE_AUDIT_FAIL")).toBe(true);
  });
});
