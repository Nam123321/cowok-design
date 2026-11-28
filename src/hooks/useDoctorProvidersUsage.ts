// @story 04.3, 04.5, 08.7
// @implements Clean-Room EV-001 & EV-002 (Shared BYOS Auto-Detection, Quota Sync & SQLite Model Visibility Hook)
import { useCallback, useEffect, useMemo, useState } from "react";
import { getModelsRegistry, updateModelsVisibility } from "../api/ai-harness";
import { apiWorkbenchSettings } from "../api/workbench-settings";
import type { ModelVisibilityUpdateItem } from "../lib/validations/ai-harness";
import type {
  CliDiagnosticItem,
  DoctorModelOption,
  ProviderUsageDto,
} from "../lib/validations/workbench-settings";

export interface DetectedProviderCatalogState {
  tools: CliDiagnosticItem[];
  readyTools: CliDiagnosticItem[];
  setupTools: CliDiagnosticItem[];
  moreTools: CliDiagnosticItem[];
  usageProviders: ProviderUsageDto[];
  registryModels: DoctorModelOption[];
  allRegistryModels: DoctorModelOption[];
  disabledModelIds: Set<string>;
  savingVisibility: boolean;
  checkedAtEpochMs: number | null;
  loading: boolean;
  error: string | null;
  probingId: string | null;
  refresh: (opts?: { active?: boolean; refreshUsage?: boolean }) => Promise<void>;
  probeTool: (cliId: string) => Promise<void>;
  updateModelVisibility: (updates: ModelVisibilityUpdateItem[]) => Promise<void>;
}

export type SelectableChatModel = DoctorModelOption & {
  providerName: string;
  ready: boolean;
  accountLabel?: string | null;
  complianceLane?: string | null;
  complianceNote?: string | null;
};

export function normalizeProviderKey(raw?: string | null): string {
  const s = (raw || "").trim().toLowerCase().replace(/^byok-/, "");
  if (s === "anthropic" || s === "claude-code") return "claude";
  if (s === "google" || s === "google-gemini" || s === "gemini-cli") return "gemini";
  if (s === "codex-cli") return "codex";
  return s;
}

export function canonicalModelVisibilityKey(modelId: string, providerId?: string | null): string {
  const trimmed = modelId.trim();
  const colonIdx = trimmed.indexOf(":");
  if (colonIdx > 0) {
    const prefix = normalizeProviderKey(trimmed.slice(0, colonIdx));
    const bare = trimmed.slice(colonIdx + 1).trim();
    if (prefix && bare) return `${prefix}:${bare}`;
  }
  const prov = normalizeProviderKey(providerId);
  return prov ? `${prov}:${trimmed}` : trimmed;
}

export function splitProviderAndModelId(
  modelId: string,
  fallbackProvider?: string | null
): { providerId: string; modelId: string } {
  const trimmed = modelId.trim();
  const colonIdx = trimmed.indexOf(":");
  if (colonIdx > 0) {
    const prefix = normalizeProviderKey(trimmed.slice(0, colonIdx));
    const bare = trimmed.slice(colonIdx + 1).trim();
    if (prefix && bare) {
      return { providerId: prefix, modelId: bare };
    }
  }
  return {
    providerId: normalizeProviderKey(fallbackProvider) || "custom",
    modelId: trimmed,
  };
}

export function isModelVisibilityDisabled(
  model: Pick<DoctorModelOption, "id" | "providerId">,
  disabledIds?: Set<string>
): boolean {
  if (!disabledIds || disabledIds.size === 0) return false;
  if (disabledIds.has(model.id)) return true;
  const canon = canonicalModelVisibilityKey(model.id, model.providerId);
  return disabledIds.has(canon);
}

export function collectSelectableModels(
  readyTools: CliDiagnosticItem[],
  usageProviders: ProviderUsageDto[],
  registryModels: DoctorModelOption[] = [],
  disabledModelIds?: Set<string>,
  opts?: { includeDisabled?: boolean }
): SelectableChatModel[] {
  const byId = new Map<string, SelectableChatModel>();
  const connectedProviders = new Set<string>();
  const usageById = new Map(usageProviders.map((u) => [u.id, u]));

  const upsertModel = (item: SelectableChatModel) => {
    if (!item.id || item.id === "cowok-swarm") return;
    const prev = byId.get(item.id);
    if (!prev) {
      byId.set(item.id, item);
      return;
    }
    byId.set(item.id, {
      ...prev,
      label: prev.label || item.label,
      contextWindow: prev.contextWindow ?? item.contextWindow ?? null,
      supportedEfforts:
        prev.supportedEfforts && prev.supportedEfforts.length > 0
          ? prev.supportedEfforts
          : item.supportedEfforts ?? [],
      defaultEffort: prev.defaultEffort ?? item.defaultEffort ?? null,
      source:
        prev.source === "live_api" || prev.source === "cli_cache"
          ? prev.source
          : item.source ?? prev.source,
      recommended: prev.recommended || item.recommended,
      complianceLane: prev.complianceLane ?? item.complianceLane ?? null,
      complianceNote: prev.complianceNote ?? item.complianceNote ?? null,
    });
  };

  // 1. Live-connected BYOK Vault API providers first (e.g. Google Gemini API, OpenAI API, Anthropic API)
  for (const usage of usageProviders) {
    if (!usage.ok || usage.status !== "ready") continue;
    if (!usage.id.startsWith("byok-")) continue;
    connectedProviders.add(normalizeProviderKey(usage.id));
    for (const m of usage.models ?? []) {
      connectedProviders.add(normalizeProviderKey(m.providerId));
      upsertModel({
        ...m,
        providerName: usage.name,
        ready: true,
        accountLabel: usage.accountLabel ?? null,
        complianceLane: usage.complianceLane ?? "byok_api",
        complianceNote: usage.complianceNote ?? null,
      });
    }
  }

  // 2. Live-detected & authenticated Local BYOS CLIs (Codex, Claude Code, Gemini CLI, Ollama, etc.)
  for (const tool of readyTools) {
    const usage = usageById.get(tool.id);
    connectedProviders.add(normalizeProviderKey(tool.id));
    const list = usage?.models?.length ? usage.models : tool.models ?? [];
    for (const m of list) {
      connectedProviders.add(normalizeProviderKey(m.providerId));
      upsertModel({
        ...m,
        providerName: tool.name,
        ready: true,
        accountLabel: tool.accountLabel ?? usage?.accountLabel ?? null,
        complianceLane: usage?.complianceLane ?? (tool.id === "ollama" ? "local_runtime" : "byos_local_cli"),
        complianceNote: usage?.complianceNote ?? null,
      });
    }
  }

  // 3. Also include any other ready usage providers
  for (const usage of usageProviders) {
    if (!usage.ok || usage.status !== "ready" || usage.id.startsWith("byok-")) continue;
    connectedProviders.add(normalizeProviderKey(usage.id));
    for (const m of usage.models ?? []) {
      connectedProviders.add(normalizeProviderKey(m.providerId));
      upsertModel({
        ...m,
        providerName: usage.name,
        ready: true,
        accountLabel: usage.accountLabel ?? null,
        complianceLane: usage.complianceLane ?? "byos_local_cli",
        complianceNote: usage.complianceNote ?? null,
      });
    }
  }

  // 4. Enrich / include persisted SQLite registry models ONLY for actually connected providers
  for (const reg of registryModels) {
    const canon = normalizeProviderKey(reg.providerId);
    if (!connectedProviders.has(canon)) continue;
    upsertModel({
      ...reg,
      providerName: reg.providerId || "API",
      ready: true,
      accountLabel: null,
    });
  }

  const all = Array.from(byId.values());
  if (opts?.includeDisabled || !disabledModelIds || disabledModelIds.size === 0) {
    return all;
  }
  return all.filter((m) => !isModelVisibilityDisabled(m, disabledModelIds));
}

function splitRegistryRows(
  rows: Array<{
    providerId: string;
    modelId: string;
    displayName?: string;
    isDefaultForProvider?: boolean;
    contextWindow?: number | null;
    supportedEfforts?: string[];
    defaultEffort?: string | null;
    enabled: boolean;
  }>
): {
  enabledModels: DoctorModelOption[];
  allModels: DoctorModelOption[];
  disabledSet: Set<string>;
} {
  const enabledModels: DoctorModelOption[] = [];
  const allModels: DoctorModelOption[] = [];
  const disabledSet = new Set<string>();

  for (const m of rows) {
    const compositeId = `${m.providerId}:${m.modelId}`;
    const item: DoctorModelOption = {
      id: compositeId,
      label: m.displayName || m.modelId,
      providerId: m.providerId,
      recommended: Boolean(m.isDefaultForProvider),
      contextWindow: m.contextWindow ?? null,
      supportedEfforts: m.supportedEfforts ?? [],
      defaultEffort: m.defaultEffort ?? null,
      source: "registry",
    };
    allModels.push(item);
    if (m.enabled) {
      enabledModels.push(item);
    } else {
      disabledSet.add(compositeId);
      disabledSet.add(canonicalModelVisibilityKey(compositeId, m.providerId));
    }
  }
  return { enabledModels, allModels, disabledSet };
}

export function useDoctorProvidersUsage(autoLoad = true): DetectedProviderCatalogState {
  const [tools, setTools] = useState<CliDiagnosticItem[]>([]);
  const [usageProviders, setUsageProviders] = useState<ProviderUsageDto[]>([]);
  const [registryModels, setRegistryModels] = useState<DoctorModelOption[]>([]);
  const [allRegistryModels, setAllRegistryModels] = useState<DoctorModelOption[]>([]);
  const [disabledModelIds, setDisabledModelIds] = useState<Set<string>>(() => new Set());
  const [savingVisibility, setSavingVisibility] = useState<boolean>(false);
  const [checkedAtEpochMs, setCheckedAtEpochMs] = useState<number | null>(null);
  const [loading, setLoading] = useState<boolean>(autoLoad);
  const [error, setError] = useState<string | null>(null);
  const [probingId, setProbingId] = useState<string | null>(null);

  const refresh = useCallback(async (opts?: { active?: boolean; refreshUsage?: boolean }) => {
    setLoading(true);
    setError(null);
    try {
      const [matrixRes, usageRes, registryRes] = await Promise.all([
        apiWorkbenchSettings.getDoctorCliMatrix(opts?.active ? "active" : "passive"),
        apiWorkbenchSettings.getDoctorUsage(Boolean(opts?.refreshUsage)).catch(() => null),
        getModelsRegistry(undefined, { includeDisabled: true }).catch(() => null),
      ]);
      setTools(matrixRes.clis || matrixRes.tools || []);
      if (usageRes) {
        setUsageProviders(usageRes.providers || []);
        setCheckedAtEpochMs(usageRes.checkedAtEpochMs);
      } else {
        setCheckedAtEpochMs(Date.now());
      }
      if (registryRes?.models) {
        const parsed = splitRegistryRows(registryRes.models);
        setRegistryModels(parsed.enabledModels);
        setAllRegistryModels(parsed.allModels);
        setDisabledModelIds(parsed.disabledSet);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "provider_scan_failed");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (autoLoad) void refresh({ active: false, refreshUsage: false });
  }, [autoLoad, refresh]);

  useEffect(() => {
    if (!autoLoad || typeof window === "undefined") return;
    const onSettingsChanged = () => {
      setLoading(true);
      void refresh({ active: false, refreshUsage: false });
    };
    window.addEventListener("cowok:settings-changed", onSettingsChanged);
    return () => {
      window.removeEventListener("cowok:settings-changed", onSettingsChanged);
    };
  }, [autoLoad, refresh]);

  const probeTool = useCallback(async (cliId: string) => {
    setProbingId(cliId);
    try {
      const updated = await apiWorkbenchSettings.probeCliTool(cliId);
      setTools((prev) => prev.map((t) => (t.id === cliId ? { ...t, ...updated } : t)));
      const usageRes = await apiWorkbenchSettings.getDoctorUsage(true).catch(() => null);
      if (usageRes) {
        setUsageProviders(usageRes.providers || []);
        setCheckedAtEpochMs(usageRes.checkedAtEpochMs);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "cli_probe_failed");
    } finally {
      setProbingId(null);
    }
  }, []);

  const handleUpdateModelVisibility = useCallback(async (updates: ModelVisibilityUpdateItem[]) => {
    if (updates.length === 0) return;
    setSavingVisibility(true);
    setError(null);
    try {
      const res = await updateModelsVisibility(updates);
      const parsed = splitRegistryRows(res.models || []);
      setRegistryModels(parsed.enabledModels);
      setAllRegistryModels(parsed.allModels);
      setDisabledModelIds(parsed.disabledSet);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("cowok:settings-changed"));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "visibility_update_failed");
      throw err;
    } finally {
      setSavingVisibility(false);
    }
  }, []);

  const readyTools = useMemo(
    () => tools.filter((t) => t.status === "ready" || (t.installed && t.authenticated)),
    [tools]
  );
  const setupTools = useMemo(
    () => tools.filter((t) => t.installed && t.status !== "ready" && !t.authenticated),
    [tools]
  );
  const moreTools = useMemo(() => tools.filter((t) => !t.installed), [tools]);

  return {
    tools,
    readyTools,
    setupTools,
    moreTools,
    usageProviders,
    registryModels,
    allRegistryModels,
    disabledModelIds,
    savingVisibility,
    checkedAtEpochMs,
    loading,
    error,
    probingId,
    refresh,
    probeTool,
    updateModelVisibility: handleUpdateModelVisibility,
  };
}

export function useSyncedDefaultModel(
  fallback: { id: string; label: string },
  readPersisted: () => { defaultModel?: string },
  presets: readonly { id: string; label: string }[]
): [{ id: string; label: string }, (m: { id: string; label: string }) => void] {
  const resolveById = useCallback(
    (id?: string): { id: string; label: string } => {
      if (!id) return fallback;
      return presets.find((p) => p.id === id) ?? { id, label: id };
    },
    [fallback, presets]
  );
  const [selected, setSelected] = useState<{ id: string; label: string }>(() =>
    resolveById(readPersisted().defaultModel)
  );
  useEffect(() => {
    const sync = () => setSelected(resolveById(readPersisted().defaultModel));
    window.addEventListener("cowok:settings-changed", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("cowok:settings-changed", sync);
      window.removeEventListener("storage", sync);
    };
  }, [readPersisted, resolveById]);
  return [selected, setSelected];
}
