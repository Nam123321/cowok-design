// @story 04.3, 04.5, 08.7
// @implements Clean-Room EV-001 & EV-002 (Shared BYOS Auto-Detection, Quota Sync & SQLite Model Visibility Hook)
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getModelsRegistry, updateModelsVisibility } from "../api/ai-harness";
import { apiWorkbenchSettings } from "../api/workbench-settings";
import type { ModelVisibilityUpdateItem } from "../lib/validations/ai-harness";
import type {
  CliDiagnosticItem,
  DoctorModelOption,
  ProviderUsageDto,
} from "../lib/validations/workbench-settings";
import {
  canonicalModelVisibilityKey,
  collectSelectableModels,
  isModelVisibilityDisabled,
  normalizeProviderKey,
  splitProviderAndModelId,
  splitRegistryRows,
  type SelectableChatModel,
} from "./doctor-model-utils";
import { useHybridByosQuotaRefresh } from "./useHybridByosQuotaRefresh";

export {
  canonicalModelVisibilityKey,
  collectSelectableModels,
  isModelVisibilityDisabled,
  normalizeProviderKey,
  splitProviderAndModelId,
  type SelectableChatModel,
};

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

interface CatalogSetters {
  setTools: React.Dispatch<React.SetStateAction<CliDiagnosticItem[]>>;
  setUsageProviders: React.Dispatch<React.SetStateAction<ProviderUsageDto[]>>;
  setRegistryModels: React.Dispatch<React.SetStateAction<DoctorModelOption[]>>;
  setAllRegistryModels: React.Dispatch<React.SetStateAction<DoctorModelOption[]>>;
  setDisabledModelIds: React.Dispatch<React.SetStateAction<Set<string>>>;
  setCheckedAtEpochMs: React.Dispatch<React.SetStateAction<number | null>>;
  setLoading: React.Dispatch<React.SetStateAction<boolean>>;
  setError: React.Dispatch<React.SetStateAction<string | null>>;
  setProbingId: React.Dispatch<React.SetStateAction<string | null>>;
  setSavingVisibility: React.Dispatch<React.SetStateAction<boolean>>;
}

async function fetchDoctorCatalogSnapshot(
  opts: { active?: boolean; refreshUsage?: boolean } | undefined,
  setters: CatalogSetters
): Promise<void> {
  const [matrixRes, usageRes, registryRes] = await Promise.all([
    apiWorkbenchSettings.getDoctorCliMatrix(opts?.active ? "active" : "passive"),
    apiWorkbenchSettings.getDoctorUsage(Boolean(opts?.refreshUsage)).catch(() => null),
    getModelsRegistry(undefined, { includeDisabled: true }).catch(() => null),
  ]);
  setters.setTools(matrixRes.clis || matrixRes.tools || []);
  if (usageRes) {
    setters.setUsageProviders(usageRes.providers || []);
    setters.setCheckedAtEpochMs(usageRes.checkedAtEpochMs);
  } else {
    setters.setCheckedAtEpochMs(Date.now());
  }
  if (registryRes?.models) {
    const parsed = splitRegistryRows(registryRes.models);
    setters.setRegistryModels(parsed.enabledModels);
    setters.setAllRegistryModels(parsed.allModels);
    setters.setDisabledModelIds(parsed.disabledSet);
  }
}

function useDoctorRefreshAction(setters: CatalogSetters) {
  return useCallback(
    async (opts?: { active?: boolean; refreshUsage?: boolean }) => {
      setters.setLoading(true);
      setters.setError(null);
      try {
        await fetchDoctorCatalogSnapshot(opts, setters);
      } catch (err) {
        setters.setError(err instanceof Error ? err.message : "provider_scan_failed");
      } finally {
        setters.setLoading(false);
      }
    },
    [setters]
  );
}

function useDoctorProbeAction(setters: CatalogSetters) {
  return useCallback(
    async (cliId: string) => {
      setters.setProbingId(cliId);
      try {
        const updated = await apiWorkbenchSettings.probeCliTool(cliId);
        setters.setTools((prev) => prev.map((t) => (t.id === cliId ? { ...t, ...updated } : t)));
        const usageRes = await apiWorkbenchSettings.getDoctorUsage(true).catch(() => null);
        if (usageRes) {
          setters.setUsageProviders(usageRes.providers || []);
          setters.setCheckedAtEpochMs(usageRes.checkedAtEpochMs);
        }
      } catch (err) {
        setters.setError(err instanceof Error ? err.message : "cli_probe_failed");
      } finally {
        setters.setProbingId(null);
      }
    },
    [setters]
  );
}

function applyOptimisticVisibilityUpdates(
  prev: Set<string>,
  updates: ModelVisibilityUpdateItem[]
): Set<string> {
  const next = new Set(prev);
  for (const item of updates) {
    const canon = canonicalModelVisibilityKey(item.modelId, item.providerId);
    const bare = item.modelId.trim();
    if (item.enabled) {
      next.delete(canon);
      next.delete(bare);
    } else {
      next.add(canon);
      next.add(bare);
    }
  }
  return next;
}

function useDoctorVisibilityAction(
  setters: CatalogSetters,
  selfDispatchingRef: React.MutableRefObject<boolean>
) {
  return useCallback(
    async (updates: ModelVisibilityUpdateItem[]) => {
      if (updates.length === 0) return;
      setters.setSavingVisibility(true);
      setters.setError(null);
      let prevSnapshot: Set<string> | null = null;
      setters.setDisabledModelIds((prev) => {
        prevSnapshot = prev;
        return applyOptimisticVisibilityUpdates(prev, updates);
      });
      try {
        const res = await updateModelsVisibility(updates);
        const parsed = splitRegistryRows(res.models || []);
        setters.setRegistryModels(parsed.enabledModels);
        setters.setAllRegistryModels(parsed.allModels);
        setters.setDisabledModelIds(parsed.disabledSet);
        if (typeof window !== "undefined") {
          selfDispatchingRef.current = true;
          try {
            window.dispatchEvent(new CustomEvent("cowok:settings-changed"));
          } finally {
            selfDispatchingRef.current = false;
          }
        }
      } catch (err) {
        if (prevSnapshot) setters.setDisabledModelIds(prevSnapshot);
        setters.setError(err instanceof Error ? err.message : "visibility_update_failed");
        throw err;
      } finally {
        setters.setSavingVisibility(false);
      }
    },
    [setters, selfDispatchingRef]
  );
}

function useDoctorLifecycleEffects(
  autoLoad: boolean,
  refresh: (opts?: { active?: boolean; refreshUsage?: boolean }) => Promise<void>,
  setLoading: React.Dispatch<React.SetStateAction<boolean>>,
  selfDispatchingRef: React.MutableRefObject<boolean>
): void {
  useEffect(() => {
    if (autoLoad) {
      refresh({ active: false, refreshUsage: false }).catch(() => undefined);
    }
  }, [autoLoad, refresh]);

  useEffect(() => {
    if (!autoLoad || typeof window === "undefined") return;
    const onSettingsChanged = () => {
      if (selfDispatchingRef.current) return;
      setLoading(true);
      refresh({ active: false, refreshUsage: false }).catch(() => undefined);
    };
    window.addEventListener("cowok:settings-changed", onSettingsChanged);
    return () => {
      window.removeEventListener("cowok:settings-changed", onSettingsChanged);
    };
  }, [autoLoad, refresh, setLoading, selfDispatchingRef]);
}

function classifyCliTools(tools: CliDiagnosticItem[]) {
  const readyTools = tools.filter((t) => t.status === "ready" || (t.installed && t.authenticated));
  const setupTools = tools.filter((t) => t.installed && t.status !== "ready" && !t.authenticated);
  const moreTools = tools.filter((t) => !t.installed);
  return { readyTools, setupTools, moreTools };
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

  const setters = useMemo<CatalogSetters>(
    () => ({ setTools, setUsageProviders, setRegistryModels, setAllRegistryModels, setDisabledModelIds, setCheckedAtEpochMs, setLoading, setError, setProbingId, setSavingVisibility }),
    []
  );
  const selfDispatchingRef = useRef<boolean>(false);
  const refresh = useDoctorRefreshAction(setters);
  const probeTool = useDoctorProbeAction(setters);
  const updateModelVisibility = useDoctorVisibilityAction(setters, selfDispatchingRef);
  useDoctorLifecycleEffects(autoLoad, refresh, setLoading, selfDispatchingRef);
  useHybridByosQuotaRefresh({ autoLoad, usageProviders, setUsageProviders, setCheckedAtEpochMs });
  const { readyTools, setupTools, moreTools } = useMemo(() => classifyCliTools(tools), [tools]);

  return {
    tools, readyTools, setupTools, moreTools, usageProviders, registryModels, allRegistryModels,
    disabledModelIds, savingVisibility, checkedAtEpochMs, loading, error, probingId,
    refresh, probeTool, updateModelVisibility,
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
