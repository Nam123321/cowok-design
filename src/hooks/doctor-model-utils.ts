// @story 04.3, 04.5, 08.7
// @implements Clean-Room EV-001 & EV-002 (Pure Provider & Model Visibility Utilities)
import type {
  CliDiagnosticItem,
  DoctorModelOption,
  ProviderUsageDto,
} from "../lib/validations/workbench-settings";

export type SelectableChatModel = DoctorModelOption & {
  providerName: string;
  ready: boolean;
  accountLabel?: string | null;
  complianceLane?: string | null;
  complianceNote?: string | null;
};

export interface RegistryModelRow {
  providerId: string;
  modelId: string;
  displayName?: string;
  isDefaultForProvider?: boolean;
  contextWindow?: number | null;
  supportedEfforts?: string[];
  defaultEffort?: string | null;
  enabled: boolean;
}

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

function resolvePreferredSource(
  prevSource: SelectableChatModel["source"],
  nextSource: SelectableChatModel["source"]
): SelectableChatModel["source"] {
  if (prevSource === "live_api" || prevSource === "cli_cache") {
    return prevSource;
  }
  return nextSource ?? prevSource;
}

function mergeComplianceAndEfforts(
  prev: SelectableChatModel,
  item: SelectableChatModel
): Pick<
  SelectableChatModel,
  "supportedEfforts" | "defaultEffort" | "complianceLane" | "complianceNote"
> {
  const hasPrevEfforts = Boolean(prev.supportedEfforts && prev.supportedEfforts.length > 0);
  return {
    supportedEfforts: hasPrevEfforts ? prev.supportedEfforts : item.supportedEfforts ?? [],
    defaultEffort: prev.defaultEffort ?? item.defaultEffort ?? null,
    complianceLane: prev.complianceLane ?? item.complianceLane ?? null,
    complianceNote: prev.complianceNote ?? item.complianceNote ?? null,
  };
}

function upsertSelectableModel(
  byId: Map<string, SelectableChatModel>,
  item: SelectableChatModel
): void {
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
    source: resolvePreferredSource(prev.source, item.source),
    recommended: prev.recommended || item.recommended,
    ...mergeComplianceAndEfforts(prev, item),
  });
}

interface ConnectedProviderMeta {
  providerName: string;
  complianceLane: string | null;
  accountLabel: string | null;
  complianceNote: string | null;
}

function recordProviderMeta(
  map: Map<string, ConnectedProviderMeta>,
  canonProvider: string,
  meta: ConnectedProviderMeta
): void {
  if (!canonProvider) return;
  const existing = map.get(canonProvider);
  if (!existing) {
    map.set(canonProvider, meta);
    return;
  }
  if (!existing.complianceLane && meta.complianceLane) {
    map.set(canonProvider, meta);
  }
}

function collectUsageProvidersByFilter(
  usageProviders: ProviderUsageDto[],
  byokOnly: boolean,
  byId: Map<string, SelectableChatModel>,
  connectedProviders: Set<string>,
  providerMetaByCanon: Map<string, ConnectedProviderMeta>
): void {
  const defaultLane = byokOnly ? "byok_api" : "byos_local_cli";
  for (const usage of usageProviders) {
    if (!usage.ok || usage.status !== "ready") continue;
    const isByok = usage.id.startsWith("byok-");
    if (isByok !== byokOnly) continue;
    const meta: ConnectedProviderMeta = {
      providerName: usage.name,
      complianceLane: usage.complianceLane ?? defaultLane,
      accountLabel: usage.accountLabel ?? null,
      complianceNote: usage.complianceNote ?? null,
    };
    const usageCanon = normalizeProviderKey(usage.id);
    connectedProviders.add(usageCanon);
    recordProviderMeta(providerMetaByCanon, usageCanon, meta);
    for (const m of usage.models ?? []) {
      const mCanon = normalizeProviderKey(m.providerId);
      connectedProviders.add(mCanon);
      recordProviderMeta(providerMetaByCanon, mCanon, meta);
      upsertSelectableModel(byId, {
        ...m,
        providerName: usage.name,
        ready: true,
        accountLabel: meta.accountLabel,
        complianceLane: meta.complianceLane,
        complianceNote: meta.complianceNote,
      });
    }
  }
}

function collectReadyCliToolModels(
  readyTools: CliDiagnosticItem[],
  usageById: Map<string, ProviderUsageDto>,
  byId: Map<string, SelectableChatModel>,
  connectedProviders: Set<string>,
  providerMetaByCanon: Map<string, ConnectedProviderMeta>
): void {
  for (const tool of readyTools) {
    const usage = usageById.get(tool.id);
    const list = usage?.models?.length ? usage.models : tool.models ?? [];
    const fallbackLane = tool.id === "ollama" ? "local_runtime" : "byos_local_cli";
    const meta: ConnectedProviderMeta = {
      providerName: tool.name,
      complianceLane: usage?.complianceLane ?? fallbackLane,
      accountLabel: tool.accountLabel ?? usage?.accountLabel ?? null,
      complianceNote: usage?.complianceNote ?? null,
    };
    const toolCanon = normalizeProviderKey(tool.id);
    connectedProviders.add(toolCanon);
    recordProviderMeta(providerMetaByCanon, toolCanon, meta);
    for (const m of list) {
      const mCanon = normalizeProviderKey(m.providerId);
      connectedProviders.add(mCanon);
      recordProviderMeta(providerMetaByCanon, mCanon, meta);
      upsertSelectableModel(byId, {
        ...m,
        providerName: tool.name,
        ready: true,
        accountLabel: meta.accountLabel,
        complianceLane: meta.complianceLane,
        complianceNote: meta.complianceNote,
      });
    }
  }
}

function collectConnectedRegistryModels(
  registryModels: DoctorModelOption[],
  byId: Map<string, SelectableChatModel>,
  connectedProviders: Set<string>,
  providerMetaByCanon: Map<string, ConnectedProviderMeta>
): void {
  for (const reg of registryModels) {
    const canon = normalizeProviderKey(reg.providerId);
    if (!connectedProviders.has(canon)) continue;
    const meta = providerMetaByCanon.get(canon);
    upsertSelectableModel(byId, {
      ...reg,
      providerName: meta?.providerName || reg.providerId || "API",
      ready: true,
      accountLabel: meta?.accountLabel ?? null,
      complianceLane: meta?.complianceLane ?? null,
      complianceNote: meta?.complianceNote ?? null,
    });
  }
}

export function collectSelectableModels(
  readyTools: CliDiagnosticItem[],
  usageProviders: ProviderUsageDto[],
  registryModels: DoctorModelOption[] = [],
  ...filterArgs: [disabledModelIds?: Set<string>, opts?: { includeDisabled?: boolean }]
): SelectableChatModel[] {
  const [disabledModelIds, opts] = filterArgs;
  const byId = new Map<string, SelectableChatModel>();
  const connectedProviders = new Set<string>();
  const providerMetaByCanon = new Map<string, ConnectedProviderMeta>();
  const usageById = new Map(usageProviders.map((u) => [u.id, u]));

  collectUsageProvidersByFilter(usageProviders, true, byId, connectedProviders, providerMetaByCanon);
  collectReadyCliToolModels(readyTools, usageById, byId, connectedProviders, providerMetaByCanon);
  collectUsageProvidersByFilter(usageProviders, false, byId, connectedProviders, providerMetaByCanon);
  collectConnectedRegistryModels(registryModels, byId, connectedProviders, providerMetaByCanon);

  const all = Array.from(byId.values());
  if (opts?.includeDisabled || !disabledModelIds || disabledModelIds.size === 0) {
    return all;
  }
  return all.filter((m) => !isModelVisibilityDisabled(m, disabledModelIds));
}

export function splitRegistryRows(rows: RegistryModelRow[]): {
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
