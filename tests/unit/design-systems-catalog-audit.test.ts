import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runDoctorCommand } from "../../packages/design-craft/bin/design-craft.mjs";
import { deCatalogLookup, deDesignSystemAudit } from "../../packages/design-craft/engine/builder-tools.mjs";
import { executeMcpTool, listToolDefinitions, readResourceByUri } from "../../packages/design-craft/mcp/server.mjs";
import {
  buildDesignSystemCategoryDemoHtml,
  resolveShowcasePalette,
  wcagContrastRatio,
} from "../../src/features/flow/components/designSystemShowcaseHtml";
import {
  ApplyDesignSystemResponseSchema,
  AuditDesignSystemResponseSchema,
  DesignSystemDetailResponseSchema,
  DesignSystemEntrySchema,
  ListDesignSystemsResponseSchema,
} from "../../src/lib/validations/design-systems";

const REPO_ROOT = path.resolve(__dirname, "../..");
const DESIGN_CRAFT_ROOT = path.join(REPO_ROOT, "packages", "design-craft");

describe("Story 17.11: Bundled awesome-design-md Catalog, DNA Audit & Full 2-Tier Split-Brain Sync", () => {
  it("bundles 134 MIT design systems, slices, MIT notices, and Lesson 24 offline", () => {
    const idx = JSON.parse(
      fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "catalogs/design-systems/index.json"), "utf8"),
    );
    expect(idx.license).toBe("MIT");
    expect(idx.count).toBeGreaterThanOrEqual(100);
    expect(idx.items.length).toBe(idx.count);

    const linear = idx.items.find((x: { slug: string }) => x.slug === "linear-app");
    expect(linear).toBeTruthy();
    expect(linear.palette.backgroundHex).toBe("#010102");
    expect(linear.typography.headingFont).toContain("Linear");

    const slices = JSON.parse(
      fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "catalogs/design-systems/slices.json"), "utf8"),
    );
    expect(slices.components.length).toBeGreaterThanOrEqual(24);
    expect(slices.typography.length).toBe(idx.count);

    const lessonsIdx = JSON.parse(fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "lessons/index.json"), "utf8"));
    expect(lessonsIdx.count).toBe(24);
    expect(lessonsIdx.lessons).toHaveLength(24);
    expect(lessonsIdx.lessons.some((l: { id: string }) => l.id === "24")).toBe(true);

    const notices = fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "THIRD_PARTY_NOTICES.md"), "utf8");
    expect(notices).toContain("VoltAgent/awesome-design-md");
    expect(notices).toContain("MIT");
  });

  it("supports de-catalog-lookup and de-design-system-audit across engine, MCP, and CLI", () => {
    const lookup = deCatalogLookup({ catalog: "design-systems", query: "linear", limit: 5 });
    expect(lookup.ok).toBe(true);
    expect(lookup.items.some((x: { slug: string }) => x.slug === "linear-app")).toBe(true);

    const sliceLookup = deCatalogLookup({ catalog: "design-system-slices", sliceKind: "components", limit: 10 });
    expect(sliceLookup.ok).toBe(true);
    expect(sliceLookup.items.length).toBeGreaterThan(0);

    const auditPass = deDesignSystemAudit({
      slug: "linear-app",
      html: `<main style="background:#010102;font-family:'Linear Display',sans-serif;--bg-canvas:#010102;border-radius:8px;padding:16px"><h1>Launch</h1></main>`,
    });
    expect(auditPass.score).toBe(100);
    expect(auditPass.findings).toEqual([]);

    const auditDonts = deDesignSystemAudit({
      slug: "anthropic",
      html: `<main style="--bg-canvas:#faf9f5;--font-sans:Inter;border-radius:8px;padding:16px;box-shadow:0 24px 48px #000000"><h1>Test</h1></main>`,
    });
    expect(auditDonts.score).toBeLessThan(100);
    expect(auditDonts.findings.some((f: { rule: string }) => f.rule === "DS-DNA-06-DONTS-GUARD")).toBe(true);

    const auditSlop = deDesignSystemAudit({
      slug: "linear-app",
      html: `<div class="dark:bg-slate-900">Lorem ipsum dolor</div>`,
    });
    expect(auditSlop.score).toBeLessThan(100);
    expect(auditSlop.findings.some((f: { rule: string }) => f.rule === "DS-DNA-03-ANTI-SLOP")).toBe(true);

    const mcpDefs = listToolDefinitions().map((t: { name: string }) => t.name);
    expect(mcpDefs).toContain("de-design-system-audit");
    const mcpRes = executeMcpTool("de-design-system-audit", {
      slug: "stripe",
      html: "<section style='--bg-surface:#ffffff;--font-sans:Inter;border-radius:var(--radius-sm);padding:16px'><h2>Clean</h2></section>",
    });
    expect(mcpRes.ok).toBe(true);
    expect(mcpRes.score).toBe(100);

    const cliOut = execFileSync(
      "node",
      [
        path.join(DESIGN_CRAFT_ROOT, "bin/design-craft.mjs"),
        "design-system-audit",
        "--slug",
        "stripe",
        "--html",
        "<section style='--bg-surface:#ffffff;--font-sans:Inter;border-radius:8px;padding:12px'><h2>Clean</h2></section>",
      ],
      { encoding: "utf8" },
    );
    expect(JSON.parse(cliOut).tool).toBe("de-design-system-audit");
  });

  it("resolves cowok://design-craft/catalogs/design-systems MCP resources and verifies doctor sees 24 lessons", async () => {
    const idxResource = readResourceByUri("cowok://design-craft/catalogs/design-systems", {
      rootDir: REPO_ROOT,
    });
    expect(idxResource.contents[0].mimeType).toBe("application/json");
    const parsedIdx = JSON.parse(idxResource.contents[0].text);
    expect(parsedIdx.count).toBeGreaterThanOrEqual(100);

    const detailResource = readResourceByUri("cowok://design-craft/catalogs/design-systems/linear-app", {
      rootDir: REPO_ROOT,
    });
    expect(detailResource.contents[0].mimeType).toBe("text/markdown");
    expect(detailResource.contents[0].text.toLowerCase()).toContain("linear");

    expect(() =>
      readResourceByUri("cowok://design-craft/catalogs/design-systems/../package.json", {
        rootDir: REPO_ROOT,
      }),
    ).toThrow();

    const doctorReport = await runDoctorCommand({ bundleRoot: DESIGN_CRAFT_ROOT });
    expect(doctorReport.ok).toBe(true);
    expect(doctorReport.lessons.count).toBe(24);
    expect(doctorReport.lessons.indexCount).toBe(24);

    const unwrappedList = ListDesignSystemsResponseSchema.parse({ ok: true, data: { total: 134, items: [] } });
    expect(unwrappedList.total).toBe(134);
    const unwrappedApply = ApplyDesignSystemResponseSchema.parse({ ok: true, data: { appliedSlug: "linear-app", mode: "apply" } });
    expect(unwrappedApply.appliedSlug).toBe("linear-app");
    const unwrappedAudit = AuditDesignSystemResponseSchema.parse({ ok: true, data: { slug: "stripe", title: "Stripe", score: 100, passedChecks: 6, totalChecks: 6 } });
    expect(unwrappedAudit.score).toBe(100);
    expect(() => DesignSystemDetailResponseSchema.parse({ ok: true, data: { markdown: "# X" } })).toThrow();
  });

  it("ensures all 24/24 design-craft skills synchronize with 2-Tier 4+5 Living Specs", () => {
    const skillsDir = path.join(DESIGN_CRAFT_ROOT, "skills");
    const dirs = fs
      .readdirSync(skillsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
    expect(dirs).toHaveLength(24);
    for (const slug of dirs) {
      const md = fs.readFileSync(path.join(skillsDir, slug, "SKILL.md"), "utf8");
      expect(md, `Skill '${slug}' missing Living Spec Sync Targets (2-Tier 4+5)`).toContain(
        "## Living Spec Sync Targets (2-Tier 4+5)",
      );
    }
  });

  it("validates 134 catalog entries have clean non-truncated summaries, distinct dos/donts, and Step-2 Co-Discovery guidance", () => {
    const idx = JSON.parse(
      fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "catalogs/design-systems/index.json"), "utf8"),
    ) as { count: number; items: Array<{ slug: string; summary: string; dos: string[]; donts: string[] }> };
    expect(idx.count).toBeGreaterThanOrEqual(134);
    for (const item of idx.items) {
      if (item.dos.length > 0 && item.donts.length > 0) {
        expect(item.dos[0].trim().toLowerCase(), `${item.slug} dos[0] equals donts[0]`).not.toBe(
          item.donts[0].trim().toLowerCase(),
        );
      }
      expect(item.summary, `${item.slug} has cut-off summary`).not.toMatch(/\b(tightl|titles an)$/i);
    }

    const brandSkill = fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "skills/direct-brand-style/SKILL.md"), "utf8");
    expect(brandSkill).toContain("de-catalog-lookup");
    expect(brandSkill).toContain("OPEN_DESIGN_SYSTEM_EXPLORER");

    const lesson24 = fs.readFileSync(
      path.join(DESIGN_CRAFT_ROOT, "lessons/24-design-system-dna-and-qc-heuristics.md"),
      "utf8",
    );
    expect(lesson24).toContain("Discovery & Human Co-Selection");
    expect(lesson24).toContain("OPEN_DESIGN_SYSTEM_EXPLORER");
  });

  it("enforces polarity coherence and WCAG AA text contrast across all 134 catalog palettes and declared modes", () => {
    const idx = JSON.parse(
      fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "catalogs/design-systems/index.json"), "utf8"),
    ) as {
      items: Array<{
        slug: string;
        themeModes: string[];
        roundedTokens: Record<string, string>;
        componentTokens: Record<string, Record<string, string>>;
        palette: {
          backgroundHex: string;
          surfaceHex: string;
          textHex: string;
          primaryHex: string;
          onPrimaryHex?: string;
          modePalettes: Record<string, { backgroundHex: string; surfaceHex: string; textHex: string; primaryHex: string; onPrimaryHex: string }>;
        };
      }>;
    };
    const relLum = (hex: string): number => {
      const c = hex.replace("#", "");
      const lin = (s: number) => {
        const v = parseInt(c.slice(s, s + 2), 16) / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * lin(0) + 0.7152 * lin(2) + 0.0722 * lin(4);
    };
    const contrast = (a: string, b: string): number => {
      const la = relLum(a);
      const lb = relLum(b);
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    };

    for (const it of idx.items) {
      const { backgroundHex, surfaceHex, textHex, primaryHex } = it.palette;
      expect(Math.abs(relLum(backgroundHex) - relLum(surfaceHex)), `${it.slug} polarity mismatch`).toBeLessThanOrEqual(0.5);
      expect(contrast(textHex, backgroundHex), `${it.slug} low text/bg contrast`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(textHex, surfaceHex), `${it.slug} low text/surface contrast`).toBeGreaterThanOrEqual(4.5);
      expect(primaryHex, `${it.slug} primary equals bg`).not.toBe(backgroundHex);
      for (const [modeName, mp] of Object.entries(it.palette.modePalettes)) {
        expect(Math.abs(relLum(mp.backgroundHex) - relLum(mp.surfaceHex)), `${it.slug}.${modeName} polarity`).toBeLessThanOrEqual(0.5);
        expect(contrast(mp.textHex, mp.backgroundHex), `${it.slug}.${modeName} text/bg contrast`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(mp.textHex, mp.surfaceHex), `${it.slug}.${modeName} text/surface contrast`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(mp.onPrimaryHex, mp.primaryHex), `${it.slug}.${modeName} onPrimary contrast`).toBeGreaterThanOrEqual(3.0);
      }
    }

    const binance = idx.items.find((x) => x.slug === "binance")!;
    expect(binance.themeModes).toEqual(["dark", "light"]);
    expect(relLum(binance.palette.backgroundHex)).toBeLessThan(0.1);
    expect(binance.palette.primaryHex).toBe("#fcd535");
    expect(binance.palette.onPrimaryHex).toBe("#181a20");
    expect(binance.palette.modePalettes.light.backgroundHex).toBe("#ffffff");
    expect(binance.roundedTokens.md).toBe("6px");
    expect(binance.componentTokens["button-primary"]?.textColor).toBe("#181a20");

    const spotify = idx.items.find((x) => x.slug === "spotify")!;
    expect(spotify.themeModes).toEqual(["dark"]);
    expect(relLum(spotify.palette.backgroundHex)).toBeLessThan(0.1);
    expect(spotify.palette.primaryHex).toBe("#1ed760");
  });

  it("guarantees readable semantic accent/status/CTA colors across all 134 templates and all declared modes", () => {
    const idx = JSON.parse(
      fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "catalogs/design-systems/index.json"), "utf8"),
    ) as { items: unknown[] };
    const entries = idx.items.map((raw) => DesignSystemEntrySchema.parse(raw));
    const labels = {
      demoPrimaryBtn: "Launch",
      demoSecondaryBtn: "Docs",
      demoSearchPlaceholder: "Search",
      demoActiveStatus: "Active",
    };

    for (const entry of entries) {
      for (const mode of entry.themeModes) {
        const c = resolveShowcasePalette(entry, mode);
        expect(wcagContrastRatio(c.primary, c.bg), `${entry.slug}.${mode} primary/bg`).toBeGreaterThanOrEqual(1.2);
        expect(
          wcagContrastRatio(c.primary, c.surface) >= 1.35 || c.ctaBorder !== "none",
          `${entry.slug}.${mode} primary/surface border guard`,
        ).toBe(true);
        expect(wcagContrastRatio(c.onPrimary, c.primary), `${entry.slug}.${mode} onPrimary/primary`).toBeGreaterThanOrEqual(3.0);
        expect(wcagContrastRatio(c.textOnBg, c.bg), `${entry.slug}.${mode} textOnBg`).toBeGreaterThanOrEqual(4.5);
        expect(wcagContrastRatio(c.textOnSurface, c.surface), `${entry.slug}.${mode} textOnSurface`).toBeGreaterThanOrEqual(4.5);
        expect(wcagContrastRatio(c.accentTextOnBg, c.bg), `${entry.slug}.${mode} accentTextOnBg`).toBeGreaterThanOrEqual(4.5);
        expect(wcagContrastRatio(c.accentTextOnSurface, c.surface), `${entry.slug}.${mode} accentTextOnSurface`).toBeGreaterThanOrEqual(4.5);
      }
    }

    const bySlug = (slug: string) => entries.find((e) => e.slug === slug)!;
    const binance = bySlug("binance");
    expect(binance.palette.successHex).toBe("#0ecb81");
    expect(binance.palette.dangerHex).toBe("#f6465d");
    const binanceDark = resolveShowcasePalette(binance, "dark");
    expect(binanceDark.statusPositive).toBe("#0ecb81");
    expect(binanceDark.statusPositiveReadableOnSurface).toBe(true);
    const binanceLight = resolveShowcasePalette(binance, "light");
    expect(binanceLight.primary).toBe("#fcd535");
    expect(binanceLight.onPrimary).toBe("#181a20");
    expect(binanceLight.accentTextOnSurface).not.toBe("#fcd535");
    const binanceLightHtml = buildDesignSystemCategoryDemoHtml(binance, labels, "light");
    expect(binanceLightHtml).not.toContain("color:#fcd535");
    expect(binanceLightHtml).toContain("background:#0ecb81");

    const anthropicDark = resolveShowcasePalette(bySlug("anthropic"), "dark");
    expect(anthropicDark.primary).toBe("#ffffff");
    const framerLight = resolveShowcasePalette(bySlug("framer"), "light");
    expect(framerLight.primary).toBe("#000000");
    const wiseLight = resolveShowcasePalette(bySlug("wise"), "light");
    expect(wiseLight.primary).toBe("#9fe870");
    expect(wiseLight.accentTextOnSurface).not.toBe("#9fe870");
  });
});
