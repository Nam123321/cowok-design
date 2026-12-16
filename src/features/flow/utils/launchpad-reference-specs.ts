// @story 05.1
// @implements AC-03 (UI/UX Reference Contract Seeding Helper for Launchpad)
import { apiHarnessDaemon } from "../../../api/harness-daemon";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface CatalogAppPayload {
  slug?: string;
  name?: string;
  repoUrl?: string;
  category?: string;
  stars?: number;
  licenseSpdx?: string;
  firewallVerdict?: string;
  description?: string;
  layoutArchetype?: string;
}

function formatCatalogAppSpecMarkdown(app: CatalogAppPayload): string {
  const archetype = app.layoutArchetype ?? "workspace-dashboard";
  return [
    `# UI/UX Reference Contract — ${app.name}`,
    `- **Upstream Awesome-RE Repo:** ${app.repoUrl} (★ ${app.stars ?? 0})`,
    `- **Category:** \`${app.category ?? "App"}\` · **Layout Archetype:** \`${archetype}\``,
    `- **License:** \`${app.licenseSpdx ?? "MIT"}\` · **Firewall Verdict:** \`${app.firewallVerdict ?? "REFERENCE_ONLY"}\``,
    `\n## Architectural Reference Summary\n${app.description ?? ""}`,
    `\n## Keep (Layout & Interaction Grammar)\n- Follow the \`${archetype}\` spatial hierarchy and interaction ergonomics`,
    `\n## Change (Project Brand & Domain)\n- Replace visual palette, typography, and copy with user-defined brand tokens and custom themeModes`,
    `\n## Do Not Copy (IP & Brand Boundary)\n- Never copy proprietary trademarks, logos, icons, or verbatim product copy`,
  ].join("\n");
}

function buildReferenceSpecMarkdown(data: Record<string, unknown>): string | null {
  const app = data.catalogApp as CatalogAppPayload | null | undefined;
  if (app && typeof app.name === "string" && typeof app.repoUrl === "string") {
    return formatCatalogAppSpecMarkdown(app);
  }
  const ingested = data.reaIngestOutcome as {
    record?: { slug?: string; sourceUrl?: string; licenseSpdx?: string; tier1aSummary?: string };
    firewall?: { verdict?: string };
  } | null | undefined;
  if (ingested?.record?.slug) {
    return [
      `# UI/UX Reference Contract — ${ingested.record.slug}`,
      `- **Source URL:** \`${ingested.record.sourceUrl ?? "design-tool"}\` · **License:** \`${ingested.record.licenseSpdx ?? "MIT"}\` · **Firewall Verdict:** \`${ingested.firewall?.verdict ?? "REFERENCE_ONLY"}\``,
      `\n## Tier-1A Design DNA Summary\n${ingested.record.tier1aSummary ?? ""}`,
    ].join("\n");
  }
  const reaRef = data.reaReference as { slug?: string; sourceUrl?: string; firewallVerdict?: string; tier1aSummary?: string } | null | undefined;
  if (reaRef && typeof reaRef.slug === "string") {
    return [
      `# UI/UX Reference Contract — ${reaRef.slug}`,
      `- **Source:** \`${reaRef.sourceUrl ?? "local-rea-cache"}\` · **Firewall Verdict:** \`${reaRef.firewallVerdict ?? "REFERENCE_ONLY"}\``,
      `\n## Tier-1A Design DNA Summary\n${reaRef.tier1aSummary ?? ""}`,
    ].join("\n");
  }
  return null;
}

export async function seedReferenceUiUxSpec(projectId: string, data: Record<string, unknown>): Promise<void> {
  if (!UUID_RE.test(projectId)) return;
  const markdown = buildReferenceSpecMarkdown(data);
  if (!markdown) return;
  try {
    await apiHarnessDaemon.putSpec(projectId, "05_SCREEN_SPECS.md", {
      markdown_content: markdown,
      change_summary: "Seeded UI/UX Reference Contract from Launchpad awesome-re / rea library",
    });
  } catch {
    // Non-blocking: project creation still succeeds
  }
}
