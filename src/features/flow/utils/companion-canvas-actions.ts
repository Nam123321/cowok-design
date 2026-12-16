// @story 05.1
// @implements AC-03, AC-04 (4-Path Launchpad Creation & Sample Data Studio Persistence)
import { apiHarnessDaemon } from "../../../api/harness-daemon";
import { apiScreenFixture } from "../../../api/screen-fixture";
import { apiVersionSnapshot } from "../../../api/version-snapshot";
import type { FixtureVariant } from "../../../lib/validations/screen-fixture";
import type { SampleDataPreset } from "../components/SampleDataStudioModal";
import { seedReferenceUiUxSpec } from "./launchpad-reference-specs";

const ENTRY_PATH_BY_LAUNCHPAD = {
  prd: "prompt_prd",
  templates: "starter_template",
  design: "design_import",
  git: "git_codebase",
} as const;

const MAX_LAUNCHPAD_SLUG_LEN = 48;
const MAX_LAUNCHPAD_NAME_LEN = 80;
const MAX_LAUNCHPAD_BRIEF_LEN = 2000;
const SLUG_TIMESTAMP_RADIX = 36;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const VARIANT_BY_PRESET: Record<SampleDataPreset, FixtureVariant> = {
  HAPPY: "DEFAULT",
  EMPTY: "EMPTY",
  LONG_TEXT: "DEFAULT",
  VALIDATION_ERROR: "ERROR",
};

function firstNonEmptyString(values: unknown[], fallback: string): string {
  for (const v of values) {
    if (typeof v === "string" && v.trim().length > 0) return v.trim();
  }
  return fallback;
}

function optionalStringField(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function buildLaunchpadRequest(
  pathType: "prd" | "templates" | "design" | "git",
  data: Record<string, unknown>
) {
  const folderBaseName =
    typeof data.localFolderPath === "string" && data.localFolderPath.trim()
      ? data.localFolderPath.trim().replace(/[\\/]+$/, "").split(/[\\/]/).pop() || ""
      : "";
  const rawTitle = firstNonEmptyString(
    [folderBaseName, data.prdFileName, data.templateId, data.designUrl, data.gitRepoUrl],
    `cowok-${pathType}`
  );
  const cleanSlug = rawTitle
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_LAUNCHPAD_SLUG_LEN);
  const slugBase = cleanSlug || `cowok-${pathType}`;
  const brief = firstNonEmptyString(
    [data.prdText, data.clipboardSnippet, data.designUrl, data.gitRepoUrl, data.localFolderPath],
    `Initialized from ${pathType}`
  );

  return {
    slug: `${slugBase}-${Date.now().toString(SLUG_TIMESTAMP_RADIX)}`,
    name: rawTitle.slice(0, MAX_LAUNCHPAD_NAME_LEN) || "New Launchpad Workspace",
    product_brief: brief.slice(0, MAX_LAUNCHPAD_BRIEF_LEN),
    workspace_root: optionalStringField(data.localFolderPath),
    provenance: "scratch" as const,
    entryPath: ENTRY_PATH_BY_LAUNCHPAD[pathType],
    templateId: typeof data.templateId === "string" ? data.templateId : undefined,
    designSourceUrl: optionalStringField(data.designUrl),
    gitRepoUrl: optionalStringField(data.gitRepoUrl),
    gitBranch: optionalStringField(data.gitBranch),
  };
}

async function fileToBase64Browser(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const CHUNK_SIZE = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK_SIZE));
  }
  return btoa(binary);
}

async function uploadAttachedInputsToProject(
  projectId: string,
  data: Record<string, unknown>
): Promise<string[]> {
  if (!UUID_RE.test(projectId)) return [];
  const rawList = Array.isArray(data.attachedFiles)
    ? data.attachedFiles.filter((item): item is File => typeof File !== "undefined" && item instanceof File)
    : [];
  const savedPaths: string[] = [];
  for (const file of rawList) {
    const contentBase64 = await fileToBase64Browser(file);
    const uploaded = await apiHarnessDaemon.uploadProjectInputFile(projectId, {
      fileName: file.name,
      contentBase64,
    });
    savedPaths.push(uploaded.relPath);
  }
  const folderPath = typeof data.localFolderPath === "string" ? data.localFolderPath.trim() : "";
  if (folderPath) {
    try {
      const folderRes = await apiHarnessDaemon.importProjectInputFolder(projectId, { folderPath });
      for (const item of folderRes.imported) {
        if (!savedPaths.includes(item.relPath)) savedPaths.push(item.relPath);
      }
    } catch {
      // Non-blocking: local folder might be unreachable or rejected by system path jail
    }
  }
  return savedPaths;
}

function summarizeLaunchpadMaterial(
  entryKind: "fe-dag" | "presentation",
  pathType: "prd" | "templates" | "design" | "git",
  data: Record<string, unknown>,
  savedPaths: string[] = []
): string {
  const label = ENTRY_PATH_BY_LAUNCHPAD[pathType];
  if (savedPaths.length > 0) {
    return `[${entryKind}:${label}] Đã lưu ${savedPaths.length} tệp vào .cowok-design/inputs/ (${savedPaths.map((p) => p.split("/").pop()).join(", ")})`;
  }
  const snippet = firstNonEmptyString(
    [data.prdFileName, data.designUrl, data.gitRepoUrl, data.templateId],
    ""
  );
  return snippet
    ? `[${entryKind}:${label}] ${snippet.slice(0, MAX_LAUNCHPAD_BRIEF_LEN)}`
    : `[${entryKind}:${label}] Workspace initialized`;
}

function notifyProjectInputsSaved(projectId: string, count: number): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("cowok:project-inputs-updated", { detail: { projectId, count } }));
  if (count > 0) {
    window.dispatchEvent(new CustomEvent("cowok:toast", {
      detail: { kind: "success", message: `Đã lưu ${count} tài liệu vào kho dự án (.cowok-design/inputs/).` },
    }));
  }
}

export async function applyLaunchpadMaterialToProject(
  projectId: string,
  entryKind: "fe-dag" | "presentation",
  pathType: "prd" | "templates" | "design" | "git",
  data: Record<string, unknown>
): Promise<void> {
  const isDeck = pathType === "templates" && (data.templateId === "tpl-slide-deck" || data.templateId === "awesome-re:executive-keynote-16-9");
  const resolvedKind: "fe-dag" | "presentation" = isDeck ? "presentation" : entryKind;
  try {
    const savedPaths = await uploadAttachedInputsToProject(projectId, data);
    const briefSummary = summarizeLaunchpadMaterial(resolvedKind, pathType, data, savedPaths);
    if (UUID_RE.test(projectId)) {
      await apiHarnessDaemon.updateProject(projectId, { product_brief: briefSummary });
      await seedReferenceUiUxSpec(projectId, data);
    }
    if (pathType === "git" && typeof data.gitRepoUrl === "string" && data.gitRepoUrl.trim() && UUID_RE.test(projectId)) {
      await apiVersionSnapshot.bindGitRemote(projectId, data.gitRepoUrl.trim());
    }
    notifyProjectInputsSaved(projectId, savedPaths.length);
  } catch (err) {
    if (typeof window !== "undefined") {
      const message = err instanceof Error ? err.message : "";
      window.dispatchEvent(new CustomEvent("cowok:sample-fixture-error", { detail: { message } }));
    }
  }
}

export async function submitLaunchpadProject(
  pathType: "prd" | "templates" | "design" | "git",
  data: Record<string, unknown>
): Promise<void> {
  try {
    const created = await apiHarnessDaemon.createProjectFromLaunchpad(
      buildLaunchpadRequest(pathType, data)
    );
    const savedPaths = await uploadAttachedInputsToProject(created.id, data);
    await seedReferenceUiUxSpec(created.id, data);
    notifyProjectInputsSaved(created.id, savedPaths.length);
    const isDeck = pathType === "templates" && (data.templateId === "tpl-slide-deck" || data.templateId === "awesome-re:executive-keynote-16-9");
    const entryKind = isDeck ? "presentation" : "fe-dag";
    window.dispatchEvent(new CustomEvent("cowok:project-created", { detail: { ...created, entryKind } }));
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    window.dispatchEvent(new CustomEvent("cowok:project-create-error", { detail: { message } }));
  }
}

export async function applyStudioSampleFixture(
  projectId: string | undefined,
  nodeId: string | null | undefined,
  preset: SampleDataPreset,
  json: string
): Promise<void> {
  const variant = VARIANT_BY_PRESET[preset] || "DEFAULT";
  window.dispatchEvent(new CustomEvent("cowok:sample-fixture-applied", {
    detail: { projectId, nodeId, preset, variant, fixtureJson: json },
  }));
  if (!projectId || !nodeId || !UUID_RE.test(projectId)) return;
  try {
    await apiScreenFixture.saveFixture(projectId, nodeId, {
      variant,
      payloadJson: json,
      presetKey: preset,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    window.dispatchEvent(new CustomEvent("cowok:sample-fixture-error", { detail: { message } }));
  }
}
