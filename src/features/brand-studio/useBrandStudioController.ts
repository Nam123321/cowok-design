// @story 05.6
// @implements AC-01, AC-02, AC-03, AC-04, AC-05, AC-06
import { useCallback, useEffect, useRef, useState } from "react";
import {
  CognitiveStudioApiError,
  generateBrandProposals,
  getFeDataContract,
  getHiddenSpecs,
  listHeritagePacks,
  putHiddenSpec,
  revealSpecsFolder,
  saveHeritagePack,
  scanSketchComponentsApi,
} from "../../api/cognitive-studio";
import type {
  AdaptiveEntryMode,
  BrandPreviewBundle,
  BrandProposalV1,
  FeDataContractDraft,
  HeritageDesignPack,
  HiddenSpecDocument,
  HiddenSpecKey,
  PopularComponentAuditItem,
} from "../../lib/validations/cognitive-studio";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_SINGLE_MODE: readonly string[] = ["warm"];
const MAX_REFERENCE_APPS = 6;
const MIN_REQUESTED_MODES = 1;
const MAX_REQUESTED_MODES = 6;

type ProposalStyleOverride = Partial<Pick<BrandProposalV1, "radiusScale" | "density">>;

export interface BrandSubChatBatchMutation {
  nextProposalId?: string;
  nextModeId?: string;
  nextReferenceAppsText?: string;
  radiusScale?: BrandProposalV1["radiusScale"];
  density?: BrandProposalV1["density"];
}

export interface OccConflictState {
  specKey: HiddenSpecKey;
  expectedRevision: number;
  currentRevision: number;
  message: string;
}

export interface BrandStudioControllerParams {
  projectId?: string;
  screenId?: string;
  locale: string;
  initialThemeModes?: string[];
  onApplyBrandTokens?: (proposal: BrandProposalV1, activeModeId: string) => void;
  onSyncToMainChat?: (summaryText: string) => void;
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

function parseReferenceApps(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .slice(0, MAX_REFERENCE_APPS);
}

function useHiddenSpecSave(opts: {
  projectId: string | undefined;
  isValidProject: boolean;
  selectedSpecKey: HiddenSpecKey;
  draftMarkdown: string;
  specsRef: React.MutableRefObject<HiddenSpecDocument[]>;
  setSpecs: React.Dispatch<React.SetStateAction<HiddenSpecDocument[]>>;
  setOccConflict: React.Dispatch<React.SetStateAction<OccConflictState | null>>;
  setIsSavingSpec: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  const { projectId, isValidProject, selectedSpecKey, draftMarkdown, specsRef, setSpecs, setOccConflict, setIsSavingSpec } = opts;
  return useCallback(async (overrideRevision?: number) => {
    if (!isValidProject || !projectId) return false;
    const current = specsRef.current.find((s) => s.specKey === selectedSpecKey);
    const expectedRevision = overrideRevision ?? current?.revision ?? 0;
    setIsSavingSpec(true);
    try {
      const res = await putHiddenSpec({ projectId, specKey: selectedSpecKey, contentMarkdown: draftMarkdown, expectedRevision });
      setOccConflict(null);
      setSpecs((prev) => prev.map((s) => (s.specKey === res.data.specKey ? res.data : s)));
      return true;
    } catch (err) {
      if (err instanceof CognitiveStudioApiError && err.code === "STALE_MAPPING") {
        setOccConflict({
          specKey: selectedSpecKey,
          expectedRevision,
          currentRevision: Number(err.details?.currentRevision ?? expectedRevision + 1),
          message: err.message,
        });
      }
      return false;
    } finally {
      setIsSavingSpec(false);
    }
  }, [draftMarkdown, isValidProject, projectId, selectedSpecKey, setIsSavingSpec, setOccConflict, setSpecs, specsRef]);
}

function useHiddenSpecsState(projectId: string | undefined, isValidProject: boolean) {
  const [specs, setSpecs] = useState<HiddenSpecDocument[]>([]);
  const [selectedSpecKey, setSelectedSpecKey] = useState<HiddenSpecKey>("02_BRAND_IDENTITY");
  const [draftMarkdown, setDraftMarkdown] = useState("");
  const [isLoadingSpecs, setIsLoadingSpecs] = useState(false);
  const [specsLoadError, setSpecsLoadError] = useState<string | null>(null);
  const [isSavingSpec, setIsSavingSpec] = useState(false);
  const [occConflict, setOccConflict] = useState<OccConflictState | null>(null);
  const specsRef = useRef<HiddenSpecDocument[]>([]);
  specsRef.current = specs;

  const loadHiddenSpecs = useCallback(async () => {
    if (!isValidProject || !projectId) return;
    setIsLoadingSpecs(true);
    setSpecsLoadError(null);
    try {
      const res = await getHiddenSpecs(projectId);
      setSpecs(res.data.specs);
      setOccConflict(null);
      const active = res.data.specs.find((s) => s.specKey === selectedSpecKey) ?? res.data.specs[0];
      if (active) {
        setSelectedSpecKey(active.specKey);
        setDraftMarkdown(active.contentMarkdown);
      }
    } catch (err) {
      const msg =
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : "Không thể tải danh sách đặc tả ẩn 01..09.";
      setSpecsLoadError(msg);
    } finally {
      setIsLoadingSpecs(false);
    }
  }, [isValidProject, projectId, selectedSpecKey]);

  const selectSpecKey = useCallback((key: HiddenSpecKey) => {
    setSelectedSpecKey(key);
    setOccConflict(null);
    const found = specsRef.current.find((s) => s.specKey === key);
    if (found) setDraftMarkdown(found.contentMarkdown);
  }, []);

  const saveActiveSpec = useHiddenSpecSave({
    projectId, isValidProject, selectedSpecKey, draftMarkdown, specsRef, setSpecs, setOccConflict, setIsSavingSpec,
  });

  return {
    specs, selectedSpecKey, draftMarkdown, setDraftMarkdown, isLoadingSpecs, specsLoadError,
    isSavingSpec, occConflict, loadHiddenSpecs, selectSpecKey, saveActiveSpec,
    clearOccConflict: () => setOccConflict(null),
  };
}

interface FetchProposalsOptions {
  modes?: string[];
  activeMode?: string;
  proposalId?: string;
  refsText?: string;
}

interface BrandFetcherOpts {
  projectId: string | undefined;
  isValidProject: boolean;
  locale: string;
  requestedModesRef: React.MutableRefObject<string[]>;
  activeModeRef: React.MutableRefObject<string>;
  selectedProposalRef: React.MutableRefObject<string>;
  referenceAppsRef: React.MutableRefObject<string>;
  styleOverridesRef: React.MutableRefObject<Record<string, ProposalStyleOverride>>;
  setProposals: React.Dispatch<React.SetStateAction<BrandProposalV1[]>>;
  setActiveModeId: React.Dispatch<React.SetStateAction<string>>;
  setSelectedProposalId: React.Dispatch<React.SetStateAction<string>>;
  setPreviewBundle: React.Dispatch<React.SetStateAction<BrandPreviewBundle | null>>;
  setIsLoadingStudio: React.Dispatch<React.SetStateAction<boolean>>;
  setStudioError: React.Dispatch<React.SetStateAction<string | null>>;
}

function mergeStyleOverrides(
  proposals: BrandProposalV1[],
  overrides: Record<string, ProposalStyleOverride>
): BrandProposalV1[] {
  return proposals.map((p) => {
    const ov = overrides[p.id];
    return ov ? { ...p, ...ov } : p;
  });
}

function formatStudioErrorMessage(err: unknown, locale: string): string {
  if (err instanceof Error && err.message.trim().length > 0) return err.message;
  return locale.startsWith("vi")
    ? "Không thể tải đề xuất diện mạo từ máy chủ. Vui lòng thử lại."
    : "Failed to load brand proposals from the engine. Please retry.";
}

function useSequencedBrandFetcher(opts: BrandFetcherOpts) {
  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => { abortRef.current?.abort(); }, []);

  return useCallback(async (callOpts?: FetchProposalsOptions) => {
    const modes = callOpts?.modes ?? opts.requestedModesRef.current;
    const curMode = opts.activeModeRef.current;
    const mode = callOpts?.activeMode ?? (modes.includes(curMode) ? curMode : modes[0] ?? "warm");
    const seq = ++seqRef.current;
    abortRef.current?.abort();
    if (!opts.isValidProject || !opts.projectId) {
      opts.setProposals([]);
      opts.setSelectedProposalId("");
      opts.setPreviewBundle(null);
      opts.setIsLoadingStudio(false);
      opts.setStudioError(
        opts.locale === "vi"
          ? "Vui lòng chọn hoặc tạo dự án hợp lệ để tạo đề xuất diện mạo."
          : "Select or create a valid project to generate brand proposals."
      );
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    opts.setIsLoadingStudio(true);
    opts.setStudioError(null);
    const requestedProposalId = (callOpts?.proposalId ?? opts.selectedProposalRef.current).trim();
    try {
      const res = await generateBrandProposals({
        projectId: opts.projectId,
        referenceApps: parseReferenceApps(callOpts?.refsText ?? opts.referenceAppsRef.current),
        themeModes: modes,
        locale: opts.locale,
        activeModeId: mode,
        selectedProposalId: requestedProposalId || undefined,
      }, controller.signal);
      if (seq !== seqRef.current || controller.signal.aborted) return;
      opts.setStudioError(null);
      opts.setProposals(mergeStyleOverrides(res.data.proposals, opts.styleOverridesRef.current));
      opts.setActiveModeId(res.data.activeModeId);
      opts.setSelectedProposalId(res.data.selectedProposalId);
      opts.setPreviewBundle(res.data.previewBundle);
    } catch (err) {
      if (seq === seqRef.current && !controller.signal.aborted && !isAbortError(err)) {
        opts.setStudioError(formatStudioErrorMessage(err, opts.locale));
      }
    } finally {
      if (seq === seqRef.current) opts.setIsLoadingStudio(false);
    }
  }, [opts]);
}

function useSequencedComponentScanner(opts: {
  projectId: string | undefined;
  isValidProject: boolean;
  setAuditItems: React.Dispatch<React.SetStateAction<PopularComponentAuditItem[]>>;
  setExtractedKinds: React.Dispatch<React.SetStateAction<string[]>>;
}) {
  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => { abortRef.current?.abort(); }, []);

  return useCallback(async (selectedKinds?: string[]) => {
    if (!opts.isValidProject || !opts.projectId) return;
    const seq = ++seqRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await scanSketchComponentsApi(
        { projectId: opts.projectId, portalId: "SalesApp", surface: "fe", selectedKinds },
        controller.signal
      );
      if (seq !== seqRef.current || controller.signal.aborted) return;
      opts.setAuditItems(res.data.auditItems);
      opts.setExtractedKinds(res.data.extractedKinds);
    } catch { /* preserve existing audit items on abort/offline */ }
  }, [opts]);
}

function useStudioSideData(projectId: string | undefined, screenId: string, isValidProject: boolean) {
  const [feContract, setFeContract] = useState<FeDataContractDraft | null>(null);
  const [feContractTs, setFeContractTs] = useState("");
  const [feContractDiskPath, setFeContractDiskPath] = useState(".cowok-design/specs/fe-data-contract.draft.ts");
  const [heritagePacks, setHeritagePacks] = useState<HeritageDesignPack[]>([]);

  const loadFeContract = useCallback(async () => {
    if (!isValidProject || !projectId) return;
    try {
      const res = await getFeDataContract(projectId, screenId);
      setFeContract(res.data.draft);
      setFeContractTs(res.data.draftTsSource);
      if (res.data.diskPath) setFeContractDiskPath(res.data.diskPath);
    } catch { /* preserve existing contract */ }
  }, [isValidProject, projectId, screenId]);

  const loadHeritagePacksList = useCallback(async () => {
    if (!isValidProject) return;
    try {
      const res = await listHeritagePacks();
      setHeritagePacks(res.data.packs);
    } catch { /* ignore offline */ }
  }, [isValidProject]);

  const openSpecsFolder = useCallback(async (fileName = "fe-data-contract.draft.ts"): Promise<{ opened: boolean; path: string } | null> => {
    if (!isValidProject || !projectId) return null;
    try {
      const res = await revealSpecsFolder({ projectId, fileName });
      return { opened: res.data.opened, path: res.data.relativePath };
    } catch {
      return null;
    }
  }, [isValidProject, projectId]);

  return { feContract, feContractTs, feContractDiskPath, heritagePacks, setHeritagePacks, loadFeContract, loadHeritagePacksList, openSpecsFolder };
}

function useStudioCoreState(initialThemeModes?: string[]) {
  const [isStudioOpen, setIsStudioOpen] = useState(false);
  const [isHiddenSpecOpen, setIsHiddenSpecOpen] = useState(false);
  const [requestedModes, setRequestedModes] = useState<string[]>(
    initialThemeModes && initialThemeModes.length > 0 ? initialThemeModes : [...DEFAULT_SINGLE_MODE]
  );
  const [activeModeId, setActiveModeId] = useState<string>(requestedModes[0] ?? "warm");
  const [referenceAppsText, setReferenceAppsText] = useState("");
  const [proposals, setProposals] = useState<BrandProposalV1[]>([]);
  const [selectedProposalId, setSelectedProposalId] = useState<string>("");
  const [previewBundle, setPreviewBundle] = useState<BrandPreviewBundle | null>(null);
  const [auditItems, setAuditItems] = useState<PopularComponentAuditItem[]>([]);
  const [extractedKinds, setExtractedKinds] = useState<string[]>([]);
  const [entryMode, setEntryMode] = useState<AdaptiveEntryMode>("GREENFIELD");
  const [isLoadingStudio, setIsLoadingStudio] = useState(false);
  const [studioError, setStudioError] = useState<string | null>(null);
  const [toastNotice, setToastNotice] = useState<string | null>(null);

  return {
    isStudioOpen, setIsStudioOpen, isHiddenSpecOpen, setIsHiddenSpecOpen,
    requestedModes, setRequestedModes, activeModeId, setActiveModeId,
    referenceAppsText, setReferenceAppsText, proposals, setProposals,
    selectedProposalId, setSelectedProposalId, previewBundle, setPreviewBundle,
    auditItems, setAuditItems, extractedKinds, setExtractedKinds,
    entryMode, setEntryMode, isLoadingStudio, setIsLoadingStudio,
    studioError, setStudioError, toastNotice, setToastNotice,
  };
}

function useStudioRefs(core: ReturnType<typeof useStudioCoreState>) {
  const requestedModesRef = useRef(core.requestedModes);
  requestedModesRef.current = core.requestedModes;
  const activeModeRef = useRef(core.activeModeId);
  activeModeRef.current = core.activeModeId;
  const selectedProposalRef = useRef(core.selectedProposalId);
  selectedProposalRef.current = core.selectedProposalId;
  const referenceAppsRef = useRef(core.referenceAppsText);
  referenceAppsRef.current = core.referenceAppsText;
  const auditItemsRef = useRef(core.auditItems);
  auditItemsRef.current = core.auditItems;
  const styleOverridesRef = useRef<Record<string, ProposalStyleOverride>>({});
  return { requestedModesRef, activeModeRef, selectedProposalRef, referenceAppsRef, auditItemsRef, styleOverridesRef };
}

interface StudioMutationsOpts {
  projectId: string | undefined;
  isValidProject: boolean;
  core: ReturnType<typeof useStudioCoreState>;
  refs: ReturnType<typeof useStudioRefs>;
  setHeritagePacks: React.Dispatch<React.SetStateAction<HeritageDesignPack[]>>;
  fetchBrandProposals: (o?: FetchProposalsOptions) => Promise<void>;
  runComponentScan: (selectedKinds?: string[]) => Promise<void>;
  onApplyBrandTokens?: (proposal: BrandProposalV1, activeModeId: string) => void;
  onSyncToMainChat?: (summaryText: string) => void;
}

function useHeritagePackActions(opts: StudioMutationsOpts) {
  const { projectId, isValidProject, core, refs, setHeritagePacks, fetchBrandProposals } = opts;

  const saveCurrentHeritagePack = useCallback(async (name: string, nextEntryMode: AdaptiveEntryMode) => {
    if (!isValidProject || !projectId) return;
    const activeProposal = core.proposals.find((p) => p.id === core.selectedProposalId) ?? core.proposals[0];
    const selectedComps = refs.auditItemsRef.current.filter((i) => i.selected).map((i) => i.componentKind);
    const res = await saveHeritagePack({
      sourceProjectId: projectId,
      name,
      entryMode: nextEntryMode,
      brandIdentity: activeProposal ? { proposalId: activeProposal.id, brandName: activeProposal.brandName } : {},
      componentRegistry: { components: selectedComps },
      presentationTheme: { aspectRatio: "16:9", activeModeId: core.activeModeId },
      themeModes: refs.requestedModesRef.current,
    });
    setHeritagePacks((prev) => [res.data.pack, ...prev]);
    core.setToastNotice(`Saved Heritage Pack: ${res.data.pack.name}`);
  }, [core, isValidProject, projectId, refs, setHeritagePacks]);

  const applyHeritagePack = useCallback((pack: HeritageDesignPack) => {
    const nextMode = pack.themeModes[0] ?? "warm";
    refs.requestedModesRef.current = pack.themeModes;
    refs.activeModeRef.current = nextMode;
    core.setRequestedModes(pack.themeModes);
    core.setEntryMode(pack.entryMode);
    core.setActiveModeId(nextMode);
    void fetchBrandProposals({ modes: pack.themeModes, activeMode: nextMode });
    core.setToastNotice(`Loaded Heritage Pack: ${pack.name}`);
  }, [core, fetchBrandProposals, refs]);

  return { saveCurrentHeritagePack, applyHeritagePack };
}

function appendBoundedMode(modes: string[], modeId: string): string[] {
  if (modes.includes(modeId)) return modes;
  return modes.length >= MAX_REQUESTED_MODES ? [...modes.slice(1), modeId] : [...modes, modeId];
}

function recordProposalStyleOverride(
  opts: StudioMutationsOpts,
  targetId: string,
  patch: ProposalStyleOverride
): void {
  const clean: ProposalStyleOverride = {};
  if (patch.radiusScale) clean.radiusScale = patch.radiusScale;
  if (patch.density) clean.density = patch.density;
  if (Object.keys(clean).length === 0) return;
  opts.refs.styleOverridesRef.current[targetId] = { ...(opts.refs.styleOverridesRef.current[targetId] ?? {}), ...clean };
  opts.core.setProposals((prev) => prev.map((p) => (p.id === targetId ? { ...p, ...clean } : p)));
}

function useBrandProposalMutations(opts: StudioMutationsOpts) {
  const { core, refs, fetchBrandProposals } = opts;

  const updateActiveProposalStyle = useCallback((patch: ProposalStyleOverride) => {
    recordProposalStyleOverride(opts, refs.selectedProposalRef.current, patch);
  }, [opts, refs]);

  const updateActiveProposalTokens = useCallback(
    (tokenPatch: Record<string, string>, fontPatch?: { heading?: string; body?: string }) => {
      const targetId = refs.selectedProposalRef.current;
      const activeMode = refs.activeModeRef.current;
      core.setProposals((prev) =>
        prev.map((prop) => {
          if (prop.id !== targetId) return prop;
          const nextModes = prop.themeModes.map((m) =>
            m.modeId === activeMode ? { ...m, tokens: { ...m.tokens, ...tokenPatch } } : m
          );
          const nextFonts = fontPatch
            ? {
                ...prop.fontPairing,
                heading: fontPatch.heading ?? prop.fontPairing.heading,
                body: fontPatch.body ?? prop.fontPairing.body,
              }
            : prop.fontPairing;
          return { ...prop, themeModes: nextModes, fontPairing: nextFonts };
        })
      );
      const inlineEntries = Object.entries(tokenPatch)
        .filter(([k, v]) => /^--[a-zA-Z0-9-]+$/.test(k) && /^#[0-9a-fA-F]{3,8}$|^var\(--[a-zA-Z0-9-]+\)$|^[0-9.]+(?:px|rem|em|%)$/.test(v.trim()))
        .map(([k, v]) => `${k}:${v};`)
        .join("");
      if (inlineEntries) {
        core.setPreviewBundle((prev) => {
          if (!prev) return prev;
          const overrideStyle = `<style data-cowok-std="1">:root{${inlineEntries}}</style>`;
          return {
            ...prev,
            pages: prev.pages.map((pg) => {
              const cleaned = pg.renderedHtml.replace(/<style data-cowok-std="1">[\s\S]*?<\/style>/g, "");
              const nextHtml = cleaned.includes("</head>")
                ? cleaned.replace("</head>", `${overrideStyle}</head>`)
                : `${overrideStyle}${cleaned}`;
              return { ...pg, renderedHtml: nextHtml };
            }),
          };
        });
      }
    },
    [core, refs]
  );

  const applySubChatBatch = useCallback((batch: BrandSubChatBatchMutation) => {
    const targetId = batch.nextProposalId ?? refs.selectedProposalRef.current;
    if (batch.nextProposalId) {
      refs.selectedProposalRef.current = batch.nextProposalId;
      core.setSelectedProposalId(batch.nextProposalId);
    }
    recordProposalStyleOverride(opts, targetId, { radiusScale: batch.radiusScale, density: batch.density });
    const nextModes = batch.nextModeId ? appendBoundedMode(refs.requestedModesRef.current, batch.nextModeId) : refs.requestedModesRef.current;
    const nextActive = batch.nextModeId ?? refs.activeModeRef.current;
    if (batch.nextModeId) {
      refs.requestedModesRef.current = nextModes;
      refs.activeModeRef.current = nextActive;
      core.setRequestedModes(nextModes);
      core.setActiveModeId(nextActive);
    }
    if (batch.nextReferenceAppsText) {
      refs.referenceAppsRef.current = batch.nextReferenceAppsText;
      core.setReferenceAppsText(batch.nextReferenceAppsText);
    }
    if (batch.nextProposalId || batch.nextModeId || batch.nextReferenceAppsText) {
      void fetchBrandProposals({ modes: nextModes, activeMode: nextActive, proposalId: targetId, refsText: batch.nextReferenceAppsText ?? refs.referenceAppsRef.current });
    }
  }, [core, fetchBrandProposals, opts, refs]);

  const selectMode = useCallback((modeId: string) => {
    refs.activeModeRef.current = modeId;
    core.setActiveModeId(modeId);
    void fetchBrandProposals({ activeMode: modeId });
  }, [core, fetchBrandProposals, refs]);

  const selectProposal = useCallback((proposalId: string) => {
    refs.selectedProposalRef.current = proposalId;
    core.setSelectedProposalId(proposalId);
    void fetchBrandProposals({ proposalId });
  }, [core, fetchBrandProposals, refs]);

  return { updateActiveProposalStyle, updateActiveProposalTokens, applySubChatBatch, selectMode, selectProposal };
}

function useStudioMutations(opts: StudioMutationsOpts) {
  const { projectId, isValidProject, core, refs, fetchBrandProposals, runComponentScan, onApplyBrandTokens, onSyncToMainChat } = opts;
  const heritageActions = useHeritagePackActions(opts);
  const proposalActions = useBrandProposalMutations(opts);

  const toggleRequestedMode = useCallback((modeId: string) => {
    const prev = refs.requestedModesRef.current;
    const next = prev.includes(modeId)
      ? (prev.length > MIN_REQUESTED_MODES ? prev.filter((m) => m !== modeId) : prev)
      : appendBoundedMode(prev, modeId);
    const nextActive = next.includes(refs.activeModeRef.current) ? refs.activeModeRef.current : next[0]!;
    refs.requestedModesRef.current = next;
    refs.activeModeRef.current = nextActive;
    core.setRequestedModes(next);
    core.setActiveModeId(nextActive);
    void fetchBrandProposals({ modes: next, activeMode: nextActive });
  }, [core, fetchBrandProposals, refs]);

  const toggleAuditComponent = useCallback((componentKind: string) => {
    const next = refs.auditItemsRef.current.map((it) =>
      it.componentKind === componentKind ? { ...it, selected: !it.selected } : it
    );
    refs.auditItemsRef.current = next;
    core.setAuditItems(next);
    void runComponentScan(next.filter((i) => i.selected).map((i) => i.componentKind));
  }, [core, refs, runComponentScan]);

  const applySelectedBrand = useCallback(() => {
    const activeProposal = core.proposals.find((p) => p.id === core.selectedProposalId) ?? core.proposals[0];
    if (activeProposal) {
      onApplyBrandTokens?.(activeProposal, core.activeModeId);
      onSyncToMainChat?.(`[Brand Studio] Đã áp dụng ${activeProposal.brandName} (${core.activeModeId} · ${activeProposal.radiusScale} · ${activeProposal.density})`);
      core.setToastNotice(`Applied ${activeProposal.brandName} (${core.activeModeId})`);
    }
    core.setIsStudioOpen(false);
  }, [core, onApplyBrandTokens, onSyncToMainChat]);

  const saveStandardizedDesignSpecs = useCallback(
    async (specInput: {
      archetype: string;
      fxIds: string[];
      speedMs: number;
      staggerDelayMs: number;
      easingPreset: string;
      toastMessage: string;
    }) => {
      const activeProposal = core.proposals.find((p) => p.id === core.selectedProposalId) ?? core.proposals[0];
      if (!activeProposal) return false;
      onApplyBrandTokens?.(activeProposal, core.activeModeId);
      if (isValidProject && projectId) {
        try {
          const listRes = await getHiddenSpecs(projectId);
          const findRev = (key: HiddenSpecKey) => listRes.data.specs.find((s) => s.specKey === key)?.revision ?? 0;
          const activeModeObj = activeProposal.themeModes.find((m) => m.modeId === core.activeModeId) ?? activeProposal.themeModes[0];
          const tokBlock = Object.entries(activeModeObj?.tokens ?? {})
            .map(([k, v]) => `- \`${k}\`: \`${v}\` [CONFIRMED]`)
            .join("\n");
          const updates: Array<{ specKey: HiddenSpecKey; md: string }> = [
            {
              specKey: "04_DESIGN_TOKENS",
              md: `# 04_DESIGN_TOKENS\n\n- Active Mode: \`${core.activeModeId}\` [CONFIRMED]\n- Radius Scale: \`${activeProposal.radiusScale}\` [CONFIRMED]\n- Density: \`${activeProposal.density}\` [CONFIRMED]\n- Fonts: \`${activeProposal.fontPairing.heading}\` / \`${activeProposal.fontPairing.body}\` [CONFIRMED]\n${tokBlock}\n`,
            },
            {
              specKey: "07_COMPONENT_REGISTRY",
              md: `# 07_COMPONENT_REGISTRY\n\n- Standardized Target: \`${specInput.archetype}\` [CONFIRMED]\n- Radius: \`${activeProposal.radiusScale}\` · Density: \`${activeProposal.density}\` [CONFIRMED]\n`,
            },
            {
              specKey: "08_INTERACTION_STATES",
              md: `# 08_INTERACTION_STATES\n\n- Default Effects Stack: \`${specInput.fxIds.join(", ") || "none"}\` [CONFIRMED]\n- Timing: \`${specInput.speedMs}ms\` · Stagger \`${specInput.staggerDelayMs}ms\` · Easing \`${specInput.easingPreset}\` [CONFIRMED]\n`,
            },
          ];
          await Promise.all(
            updates.map((u) =>
              putHiddenSpec({
                projectId,
                specKey: u.specKey,
                contentMarkdown: u.md,
                expectedRevision: findRev(u.specKey),
              }).catch(() => undefined)
            )
          );
          if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("cowok:project-state-invalidated", { detail: { projectId, reason: "brand_standardize" } }));
          }
        } catch { /* keep non-blocking in offline test runs */ }
      }
      core.setToastNotice(specInput.toastMessage);
      return true;
    },
    [core, isValidProject, onApplyBrandTokens, projectId]
  );

  return { toggleRequestedMode, toggleAuditComponent, applySelectedBrand, saveStandardizedDesignSpecs, ...proposalActions, ...heritageActions };
}

export function useBrandStudioController(params: BrandStudioControllerParams) {
  const { projectId, screenId = "default", locale, initialThemeModes, onApplyBrandTokens, onSyncToMainChat } = params;
  const isValidProject = Boolean(projectId && UUID_RE.test(projectId));
  const core = useStudioCoreState(initialThemeModes);
  const refs = useStudioRefs(core);
  const hiddenSpec = useHiddenSpecsState(projectId, isValidProject);
  const sideData = useStudioSideData(projectId, screenId, isValidProject);

  const fetchBrandProposals = useSequencedBrandFetcher({
    projectId, isValidProject, locale, ...refs,
    setProposals: core.setProposals, setActiveModeId: core.setActiveModeId,
    setSelectedProposalId: core.setSelectedProposalId, setPreviewBundle: core.setPreviewBundle,
    setIsLoadingStudio: core.setIsLoadingStudio, setStudioError: core.setStudioError,
  });
  const runComponentScan = useSequencedComponentScanner({
    projectId, isValidProject, setAuditItems: core.setAuditItems, setExtractedKinds: core.setExtractedKinds,
  });

  useEffect(() => {
    if (core.isStudioOpen) void Promise.all([fetchBrandProposals(), runComponentScan(), sideData.loadHeritagePacksList()]);
  }, [core.isStudioOpen, locale]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (core.isHiddenSpecOpen) void Promise.all([hiddenSpec.loadHiddenSpecs(), sideData.loadFeContract()]);
  }, [core.isHiddenSpecOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const mutations = useStudioMutations({
    projectId, isValidProject, core, refs, setHeritagePacks: sideData.setHeritagePacks,
    fetchBrandProposals, runComponentScan, onApplyBrandTokens, onSyncToMainChat,
  });

  return {
    isStudioOpen: core.isStudioOpen, openStudio: () => core.setIsStudioOpen(true), closeStudio: () => core.setIsStudioOpen(false),
    isHiddenSpecOpen: core.isHiddenSpecOpen, openHiddenSpec: () => core.setIsHiddenSpecOpen(true), closeHiddenSpec: () => core.setIsHiddenSpecOpen(false),
    requestedModes: core.requestedModes, activeModeId: core.activeModeId,
    referenceAppsText: core.referenceAppsText, setReferenceAppsText: core.setReferenceAppsText,
    proposals: core.proposals, selectedProposalId: core.selectedProposalId, previewBundle: core.previewBundle,
    auditItems: core.auditItems, extractedKinds: core.extractedKinds,
    feContract: sideData.feContract, feContractTs: sideData.feContractTs, feContractDiskPath: sideData.feContractDiskPath,
    openSpecsFolder: sideData.openSpecsFolder, heritagePacks: sideData.heritagePacks,
    entryMode: core.entryMode, setEntryMode: core.setEntryMode,
    isLoadingStudio: core.isLoadingStudio, studioError: core.studioError, clearStudioError: () => core.setStudioError(null),
    toastNotice: core.toastNotice, clearToast: () => core.setToastNotice(null),
    syncToMainChat: onSyncToMainChat,
    hiddenSpec, fetchBrandProposals, ...mutations,
  };
}
