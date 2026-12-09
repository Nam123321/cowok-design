// @story 17.10
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { deChartScaffold, deDiagramScaffold } from "../../packages/design-craft/engine/builder-tools.mjs";
import { qcAntiSlopLinter } from "../../packages/design-craft/engine/qc-tools.mjs";
import { executeMcpTool, handleJsonRpcRequest, listToolDefinitions } from "../../packages/design-craft/mcp/server.mjs";

const REPO_ROOT = path.resolve(__dirname, "../..");
const DESIGN_CRAFT_ROOT = path.join(REPO_ROOT, "packages", "design-craft");
const CLI_PATH = path.join(DESIGN_CRAFT_ROOT, "bin", "design-craft.mjs");

function runCli(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI_PATH, ...args], {
      cwd: DESIGN_CRAFT_ROOT,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => (stdout += c.toString("utf8")));
    child.stderr.on("data", (c) => (stderr += c.toString("utf8")));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

describe("Story 17.10 WS-4: Clean-Room Chart & Diagram Primitives and Anti-Slop Linter Upgrades", () => {
  it("de-chart-scaffold renders zero-CDN concentric HTML+SVG with CSS vars, spotlight, tabular-nums, Overview|Matrix, and XSS escaping", () => {
    const res = deChartScaffold({
      id: "latency-chart",
      kind: "telemetry",
      title: "P95 Latency Drop <script>alert(1)</script>",
      subtitle: "Edge PoP comparison \"onmouseover=\"alert(1)",
      unit: "ms<img src=x onerror=alert(1)>",
      viewMode: "overview",
      spotlightId: "edge-v2",
      items: [
        { id: "edge-v2", label: "Edge <b>v2</b>", value: 42, target: 50, note: "Active <script>x</script>" },
        { id: "legacy-v1", label: "Legacy v1", value: 118, target: 50, note: "Baseline" },
      ],
    });

    expect(res.ok).toBe(true);
    expect(res.tool).toBe("de-chart-scaffold");
    expect(res.spotlightId).toBe("edge-v2");
    expect(res.itemCount).toBe(2);

    // Zero-CDN & CSS variable inheritance
    expect(res.html).not.toMatch(/https?:\/\//i);
    expect(res.html).not.toContain("<script");
    expect(res.html).toContain("var(--bg-surface)");
    expect(res.html).toContain("var(--text-primary)");
    expect(res.html).toContain("var(--border-default");
    expect(res.html).toContain("var(--accent");

    // Concentric radius, tabular-nums, ARIA, Overview | Matrix
    expect(res.html).toContain("border-radius:14px");
    expect(res.html).toContain("border-radius:8px");
    expect(res.html).toContain("tabular-nums");
    expect(res.html).toContain('role="img"');
    expect(res.html).toContain("aria-label=");
    expect(res.html).toContain('data-chart-view="overview"');
    expect(res.html).toContain('data-available-views="overview|matrix"');
    expect(res.html).toContain('data-chart-view-tab="overview"');
    expect(res.html).toContain('data-chart-view-tab="matrix"');

    // Pre-Attentive Spotlight
    expect(res.html).toContain('data-row-id="edge-v2" data-spotlight="true" data-muted="false"');
    expect(res.html).toContain('data-row-id="legacy-v1" data-spotlight="false" data-muted="true"');

    // XSS escaping
    expect(res.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(res.html).not.toContain("<img src=x onerror=alert(1)>");
    expect(res.html).not.toContain('"onmouseover="alert(1)');
    expect(res.html).toContain("Edge &lt;b&gt;v2&lt;/b&gt;");
  });

  it("de-diagram-scaffold renders responsive viewBox SVG, arrow marker, legend, and escapes XSS", () => {
    const res = deDiagramScaffold({
      id: "optical-stack",
      kind: "optical-cross-section",
      direction: "LR",
      title: "Optical Stack <script>evil()</script>",
      nodes: [
        { id: "glass", label: "Cover Glass <i>0.5mm</i>", sublabel: "AR Coating" },
        { id: "sensor", label: "CMOS Sensor", sublabel: "Back-Illuminated", highlight: true },
      ],
      edges: [{ from: "glass", to: "sensor", label: "99% <transmission>", highlight: true }],
      legend: [{ label: "Active Optical Path <svg onload=1>", tone: "accent" }],
    });

    expect(res.ok).toBe(true);
    expect(res.tool).toBe("de-diagram-scaffold");
    expect(res.nodeCount).toBe(2);
    expect(res.edgeCount).toBe(1);
    expect(res.html).not.toMatch(/https?:\/\//i);
    expect(res.html).not.toContain("<script");
    expect(res.html).not.toContain("<svg onload=1>");
    expect(res.svg).toMatch(/viewBox="0 0 \d+ \d+"/);
    expect(res.svg).toContain('style="display:block;width:100%;height:auto;"');
    expect(res.svg).not.toContain('height="auto" role=');
    expect(res.svg).not.toMatch(/<svg[^>]*\sheight="auto"/);
    expect(res.svg).toContain("<marker id=");
    expect(res.svg).toContain("marker-end=");
    expect(res.html).toContain("<figcaption");
    expect(res.html).toContain("var(--bg-surface)");
    expect(res.html).toContain("var(--accent");
    expect(res.html).toContain("&lt;script&gt;evil()&lt;/script&gt;");
    expect(res.html).toContain("99% &lt;transmission&gt;");
  });

  it("exposes de-chart-scaffold and de-diagram-scaffold via MCP schemas, CLI, and README with packaging compliance", async () => {
    const defs = listToolDefinitions();
    const chartDef = defs.find((d) => d.name === "de-chart-scaffold");
    const diagramDef = defs.find((d) => d.name === "de-diagram-scaffold");
    expect(chartDef?.inputSchema.additionalProperties).toBe(false);
    expect(diagramDef?.inputSchema.additionalProperties).toBe(false);

    const mcpChart = executeMcpTool("de-chart-scaffold", {
      title: "Throughput",
      items: [{ id: "n1", label: "Node 1", value: 90, spotlight: true }],
    });
    expect(mcpChart.ok).toBe(true);
    expect(mcpChart.html).toContain("Throughput");

    const rpcResp = handleJsonRpcRequest({
      jsonrpc: "2.0",
      id: 42,
      method: "tools/call",
      params: {
        name: "de-diagram-scaffold",
        arguments: { title: "Pipeline", direction: "TB" },
      },
    });
    expect(rpcResp?.result?.isError).toBe(false);
    const rpcPayload = JSON.parse(rpcResp?.result?.content[0]?.text ?? "{}");
    expect(rpcPayload.ok).toBe(true);
    expect(rpcPayload.direction).toBe("TB");

    const cliChart = await runCli(["chart-scaffold", "--title", "CLI Telemetry", "--unit", "req/s"]);
    expect(cliChart.code).toBe(0);
    expect(JSON.parse(cliChart.stdout).tool).toBe("de-chart-scaffold");

    const cliDiagram = await runCli(["diagram-scaffold", "--title", "CLI Flow", "--kind", "flow"]);
    expect(cliDiagram.code).toBe(0);
    expect(JSON.parse(cliDiagram.stdout).tool).toBe("de-diagram-scaffold");

    const readme = fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "README.md"), "utf8");
    expect(readme).toContain("de-chart-scaffold");
    expect(readme).toContain("de-diagram-scaffold");
    expect(readme).toContain("Primary Goal");

    const pkgVerifier = await import(
      pathToFileURL(path.join(REPO_ROOT, "scripts/verify-github-repo-packaging.mjs")).href
    );
    const report = pkgVerifier.verifyDesignCraftPackaging(DESIGN_CRAFT_ROOT, { requireMultiHostManifests: false });
    expect(report.violations).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.mcpSchemaCount).toBeGreaterThanOrEqual(26);
  });

  it("qc-anti-slop-linter emits lightweight advisories for duplicate headings, unguarded <pre>, and < 40px buttons", () => {
    const badHtml = `
      <style>
        .btn-sm { height: 32px; }
        pre { padding: 12px; }
      </style>
      <h1><span>Aurora</span><span>Aurora</span></h1>
      <h2>Section Title</h2>
      <h2>Section Title</h2>
      <pre><code>very long code line</code></pre>
      <button style="height: 30px;">Go</button>
    `;
    const res = qcAntiSlopLinter({ content: badHtml, allowRawHex: true });
    expect(res.passed).toBe(true);
    expect(res.errorCount).toBe(0);
    const ruleIds = res.violations.map((v: { ruleId: string }) => v.ruleId);
    expect(ruleIds).toContain("ADVISORY_DUPLICATE_HEADING_TEXT");
    expect(ruleIds).toContain("ADVISORY_PRE_OVERFLOW_GUARD");
    expect(ruleIds).toContain("ADVISORY_COMPACT_BUTTON_HEIGHT");

    const cleanHtml = `
      <style>
        .btn-ok { height: 44px; line-height: 24px; }
        pre { min-width: 0; overflow-x: auto; padding: 12px; }
      </style>
      <h1><span>Aurora</span><span aria-hidden="true">Aurora</span></h1>
      <h2 aria-hidden="true">Section Title</h2>
      <h2>Section Title</h2>
      <pre><code>guarded code</code></pre>
      <button style="min-height: 44px; line-height: 20px;">Go</button>
    `;
    const cleanRes = qcAntiSlopLinter({ content: cleanHtml, allowRawHex: true });
    expect(cleanRes.passed).toBe(true);
    expect(cleanRes.violations).toEqual([]);
    expect(cleanRes.score).toBe(10);
  });

  it("hardens de-patch-dom against XSS/nested tags, null metrics in scaffolds, and CSS/hex lint bypasses", async () => {
    const mod = await import("../../packages/design-craft/engine/builder-tools.mjs");

    // 1. dePatchDom strips script/on* inside replaceInnerHtml, preserves nested tags, blocks setAttr on*/javascript:
    const nestedHtml = `<div data-ff-id="outer"><div>inner</div><span>keep</span></div>`;
    const patched = mod.dePatchDom({
      html: nestedHtml,
      patches: [
        {
          targetId: "outer",
          op: "replaceInnerHtml",
          value: `<p onclick="alert(1)">ok</p><svg/onload=alert(1)></svg><iframe title="><svg/onload=alert(1)>"></iframe><a href="&#106;avascript:alert(1)">x</a><a href="java\tscript:alert(2)">y</a><img src="data:image/svg+xml,<svg onload=alert(1)>"><script>evil()</script>`,
        },
        { targetId: "outer", op: "addClass", value: "foo bar foo" },
      ],
    });
    expect(patched.appliedCount).toBe(2);
    expect(patched.patchedHtml).not.toContain("<script");
    expect(patched.patchedHtml).not.toContain("<iframe");
    expect(patched.patchedHtml).not.toContain("onclick");
    expect(patched.patchedHtml).not.toContain("onload");
    expect(patched.patchedHtml).not.toContain("javascript:");
    expect(patched.patchedHtml).not.toContain("image/svg+xml");
    expect(patched.patchedHtml).not.toContain("<span>keep</span>");
    expect(patched.patchedHtml).toContain(`class="foo bar"`);
    expect(patched.patchedHtml.endsWith("</div>")).toBe(true);
    expect(() =>
      mod.dePatchDom({ html: nestedHtml, patches: [{ targetId: "outer", op: "setAttr", attr: "onerror", value: "alert(1)" }] })
    ).toThrow(/Disallowed event\/active attribute/);
    expect(() =>
      mod.dePatchDom({ html: nestedHtml, patches: [{ targetId: "outer", op: "setAttr", attr: "href", value: "java\tscript:alert(1)" }] })
    ).toThrow(/Disallowed unsafe URI scheme/);

    const hrefFrag = qcAntiSlopLinter({ content: `<a href="#cafe">Cafe</a><svg fill="url(#f0f)"></svg>` });
    expect(hrefFrag.violations.some((v: { ruleId: string }) => v.ruleId === "RAW_HEX_COLOR")).toBe(false);

    // 2. deChartScaffold & deDiagramScaffold ignore null coordinates and non-array nodes cleanly
    const chartNull = mod.deChartScaffold({ items: [{ id: "neg", label: "Delta", value: -12, target: null }] });
    expect(chartNull.html).toContain(`data-negative="true"`);
    const diagNull = mod.deDiagramScaffold({
      nodes: [null, { id: "a", label: "Node A", x: null, y: null, width: null, height: null }],
    });
    expect(diagNull.svg).toContain(`x="28" y="28"`);

    // 3. qcAntiSlopLinter catches @media compact buttons, unrelated .table min-width/overflow-x not masking <pre>, #RGB, and dark:!bg
    const trickyHtml = `
      <style>
        .table { min-width: 0; overflow-x: auto; }
        @media (max-width: 768px) { .btn { height: 28px; } }
      </style>
      <div class="dark:!bg-slate-900" style="color:#abc">hi</div>
      <pre><code>long</code></pre>
    `;
    const tricky = qcAntiSlopLinter({ content: trickyHtml });
    const ids = tricky.violations.map((v: { ruleId: string }) => v.ruleId);
    expect(ids).toContain("FORBIDDEN_TAILWIND_DARK");
    expect(ids).toContain("RAW_HEX_COLOR");
    expect(ids).toContain("ADVISORY_PRE_OVERFLOW_GUARD");
    expect(ids).toContain("ADVISORY_COMPACT_BUTTON_HEIGHT");
  });

  it("validates 26-prompt routing-eval.json schema, slug integrity, zero brand leaks, and standalone assembly inclusion", () => {
    const evalPath = path.join(DESIGN_CRAFT_ROOT, "evals", "routing-eval.json");
    expect(fs.existsSync(evalPath)).toBe(true);
    const raw = fs.readFileSync(evalPath, "utf8");
    const parsed = JSON.parse(raw) as {
      schemaVersion: string;
      suite: string;
      minPassRate: number;
      maxForbiddenLeakRate: number;
      cases: Array<{
        id: string;
        category: string;
        language: string;
        prompt: string;
        expectedAllSkills?: string[];
        expectedAnySkills?: string[];
        expectedAnyLessons?: string[];
        forbiddenSkills?: string[];
        forbiddenLessons?: string[];
      }>;
    };

    expect(parsed.schemaVersion).toBe("1.0.0");
    expect(parsed.minPassRate).toBe(1.0);
    expect(parsed.maxForbiddenLeakRate).toBe(0.0);
    expect(parsed.cases.length).toBeGreaterThanOrEqual(26);

    const lower = raw.toLowerCase();
    for (const brand of ["waterline", "melune", "noverba", "dj zak", "derdan", "cell.core"]) {
      expect(lower).not.toContain(brand);
    }

    const validSkills = new Set(
      fs
        .readdirSync(path.join(DESIGN_CRAFT_ROOT, "skills"), { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
    );
    const lessonsIndex = JSON.parse(
      fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "lessons", "index.json"), "utf8")
    ) as { lessons: Array<{ slug: string }> };
    const validLessons = new Set(lessonsIndex.lessons.map((l) => l.slug));

    const categories = new Set<string>();
    for (const c of parsed.cases) {
      categories.add(c.category);
      expect(c.prompt.trim().length).toBeGreaterThan(20);
      for (const s of [...(c.expectedAllSkills ?? []), ...(c.expectedAnySkills ?? []), ...(c.forbiddenSkills ?? [])]) {
        expect(validSkills.has(s)).toBe(true);
      }
      for (const l of [...(c.expectedAnyLessons ?? []), ...(c.forbiddenLessons ?? [])]) {
        expect(validLessons.has(l)).toBe(true);
      }
    }
    expect(categories.has("creative_uber")).toBe(true);
    expect(categories.has("core_domain")).toBe(true);
    expect(categories.has("adversarial_confusable")).toBe(true);

    const assembler = fs.readFileSync(
      path.join(REPO_ROOT, "scripts", "assemble-design-craft-repo.ts"),
      "utf8"
    );
    expect(assembler).toContain('"evals/"');
    expect(assembler).toContain('"evals"');
  });
});
