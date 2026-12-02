// @story 17.3
// @implements AC-04 (Waiver-Aware & Multi-Screen SNAP-SYNC Snapshot Metadata Extraction)
import type { VersionSnapshotResponse } from "../../../lib/validations/version-snapshot";

export interface SnapshotSyncWaiverMeta {
  isSyncSnapshot: boolean;
  waiverIds: string[];
  refactoredScreenIds: string[];
  updatedSpecKeys: string[];
}

function filterNonEmptyStrings(items: unknown[]): string[] {
  return items.filter((v): v is string => typeof v === "string" && v.trim().length > 0);
}

function parseStringArrayValue(raw: unknown): string[] {
  if (Array.isArray(raw)) return filterNonEmptyStrings(raw);
  if (typeof raw !== "string" || !raw.trim().startsWith("[")) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? filterNonEmptyStrings(parsed) : [];
  } catch {
    return [];
  }
}

function readStringArrayFromMeta(
  metadata: Record<string, unknown> | null | undefined,
  ...keys: string[]
): string[] {
  if (!metadata) return [];
  for (const key of keys) {
    const items = parseStringArrayValue(metadata[key]);
    if (items.length > 0) return items;
  }
  return [];
}

export function extractSnapshotSyncWaiverMeta(
  snapshot: VersionSnapshotResponse
): SnapshotSyncWaiverMeta {
  const waiverIds =
    snapshot.waiverIds && snapshot.waiverIds.length > 0
      ? snapshot.waiverIds
      : readStringArrayFromMeta(snapshot.metadata, "waiverIds", "waiver_ids");
  const refactoredScreenIds =
    snapshot.refactoredScreenIds && snapshot.refactoredScreenIds.length > 0
      ? snapshot.refactoredScreenIds
      : readStringArrayFromMeta(
          snapshot.metadata,
          "refactoredScreenIds",
          "refactored_screen_ids"
        );
  const updatedSpecKeys =
    snapshot.updatedSpecKeys && snapshot.updatedSpecKeys.length > 0
      ? snapshot.updatedSpecKeys
      : readStringArrayFromMeta(snapshot.metadata, "updatedSpecKeys", "updated_spec_keys");

  const isSyncSnapshot =
    snapshot.trigger === "project_sync" ||
    snapshot.versionTag.startsWith("SNAP-SYNC") ||
    Boolean(snapshot.snapshotTag?.startsWith("SNAP-SYNC")) ||
    waiverIds.length > 0 ||
    refactoredScreenIds.length > 0 ||
    updatedSpecKeys.length > 0;

  return {
    isSyncSnapshot,
    waiverIds,
    refactoredScreenIds,
    updatedSpecKeys,
  };
}
