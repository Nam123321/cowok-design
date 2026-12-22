// @story 05.6
// @implements AC-01, AC-02, AC-03, AC-04, AC-05, AC-06
import { useCallback, useEffect, useRef, useState } from "react";
import {
  generateBrandProposals,
  getFeDataContract,
  listHeritagePacks,
  revealSpecsFolder,
  scanSketchComponentsApi,
} from "../../api/cognitive-studio";
import type {
  BrandPreviewBundle,
  BrandProposalV1,
  FeDataContractDraft,
  HeritageDesignPack,
  PopularComponentAuditItem,
} from "../../lib/validations/cognitive-studio";
import { useHiddenSpecsState, type OccConflictState } from "./useHiddenSpecsState";
import {
  useStudioCoreState,
  useStudioMutations,
  useStudioRefs,
  type BrandSubChatBatchMutation,
  type FetchProposalsOptions,
  type ProposalStyleOverride,
} from "./useBrandProposalMutations";

export type { BrandSubChatBatchMutation, OccConflictState };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_REFERENCE_APPS = 6;

export interface BrandStudioControllerParams {
  projectId?: string;
  screenId?: string;
  portalKey?: string;
  locale: string;
  initialThemeModes?: string[];
  onApplyBrandTokens?: (proposal: BrandProposalV1, activeModeId: string) => void;
  onSyncToMainChat?: (summaryText: string) => void;
}

interface BrandFetcherOpts {
  projectId: string | undefined;
  screenId: string;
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

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

function parseReferenceApps(raw: string): string[] {
  return raw.split(",").map((s) => s.trim()).filter((s) => s.length > 0).slice(0, MAX_REFERENCE_APPS);
}

function mergeStyleOverrides(proposals: BrandProposalV1[], overrides: Record<string, ProposalStyleOverride>): BrandProposalV1[] {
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

function resetStudioForInvalidProject(opts: BrandFetcherOpts): void {
  opts.setProposals([]);
  opts.setSelectedProposalId("");
  opts.setPreviewBundle(null);
  opts.setIsLoadingStudio(false);
  opts.setStudioError(
    opts.locale === "vi"
      ? "Vui lòng chọn hoặc tạo dự án hợp lệ để tạo đề xuất diện mạo."
      : "Select or create a valid project to generate brand proposals."
  );
}

async function executeBrandProposalsFetch(p: {
  opts: BrandFetcherOpts;
  callOpts?: FetchProposalsOptions;
  seq: number;
  seqRef: React.MutableRefObject<number>;
  controller: AbortController;
}): Promise<void> {
  const { opts, callOpts, seq, seqRef, controller } = p;
  const modes = callOpts?.modes ?? opts.requestedModesRef.current;
  const curMode = opts.activeModeRef.current;
  const mode = callOpts?.activeMode ?? (modes.includes(curMode) ? curMode : modes[0] ?? "warm");
  const requestedProposalId = (callOpts?.proposalId ?? opts.selectedProposalRef.current).trim();
  try {
    const res = await generateBrandProposals({
      projectId: opts.projectId!,
      referenceApps: parseReferenceApps(callOpts?.refsText ?? opts.referenceAppsRef.current),
      themeModes: modes, locale: opts.locale, activeModeId: mode, selectedProposalId: requestedProposalId || undefined,
      activeScreenId: opts.screenId && opts.screenId !== "default" ? opts.screenId : undefined,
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
}

function useSequencedBrandFetcher(opts: BrandFetcherOpts) {
  const {
    projectId, screenId, isValidProject, locale, requestedModesRef, activeModeRef, selectedProposalRef,
    referenceAppsRef, styleOverridesRef, setProposals, setActiveModeId, setSelectedProposalId,
    setPreviewBundle, setIsLoadingStudio, setStudioError,
  } = opts;
  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => { abortRef.current?.abort(); }, []);

  return useCallback(async (callOpts?: FetchProposalsOptions) => {
    const seq = ++seqRef.current;
    abortRef.current?.abort();
    const stableOpts: BrandFetcherOpts = {
      projectId, screenId, isValidProject, locale, requestedModesRef, activeModeRef, selectedProposalRef,
      referenceAppsRef, styleOverridesRef, setProposals, setActiveModeId, setSelectedProposalId,
      setPreviewBundle, setIsLoadingStudio, setStudioError,
    };
    if (!isValidProject || !projectId) { resetStudioForInvalidProject(stableOpts); return; }
    const controller = new AbortController();
    abortRef.current = controller;
    setIsLoadingStudio(true);
    setStudioError(null);
    await executeBrandProposalsFetch({ opts: stableOpts, callOpts, seq, seqRef, controller });
  }, [
    activeModeRef, isValidProject, locale, projectId, referenceAppsRef, requestedModesRef, screenId,
    selectedProposalRef, setActiveModeId, setIsLoadingStudio, setPreviewBundle, setProposals,
    setSelectedProposalId, setStudioError, styleOverridesRef,
  ]);
}

function useSequencedComponentScanner(opts: {
  projectId: string | undefined;
  isValidProject: boolean;
  setAuditItems: React.Dispatch<React.SetStateAction<PopularComponentAuditItem[]>>;
  setExtractedKinds: React.Dispatch<React.SetStateAction<string[]>>;
}) {
  const { projectId, isValidProject, setAuditItems, setExtractedKinds } = opts;
  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => { abortRef.current?.abort(); }, []);

  return useCallback(async (selectedKinds?: string[]) => {
    if (!isValidProject || !projectId) return;
    const seq = ++seqRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await scanSketchComponentsApi(
        { projectId, portalId: "SalesApp", surface: "fe", selectedKinds },
        controller.signal
      );
      if (seq !== seqRef.current || controller.signal.aborted) return;
      setAuditItems(res.data.auditItems);
      setExtractedKinds(res.data.extractedKinds);
    } catch { /* preserve existing audit items on abort/offline */ }
  }, [isValidProject, projectId, setAuditItems, setExtractedKinds]);
}

function useStudioSideData(
  projectId: string | undefined,
  screenId: string,
  portalKey: string | undefined,
  isValidProject: boolean
) {
  const [feContract, setFeContract] = useState<FeDataContractDraft | null>(null);
  const [feContractTs, setFeContractTs] = useState("");
  const [feContractDiskPath, setFeContractDiskPath] = useState(".cowok-design/specs/fe-data-contract.draft.ts");
  const [heritagePacks, setHeritagePacks] = useState<HeritageDesignPack[]>([]);

  const loadFeContract = useCallback(async () => {
    if (!isValidProject || !projectId) return;
    try {
      const res = await getFeDataContract(projectId, screenId, portalKey);
      setFeContract(res.data.draft);
      setFeContractTs(res.data.draftTsSource);
      if (res.data.diskPath) setFeContractDiskPath(res.data.diskPath);
    } catch { /* preserve existing contract */ }
  }, [isValidProject, portalKey, projectId, screenId]);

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

export function useBrandStudioController(params: BrandStudioControllerParams) {
  const { projectId, screenId = "default", portalKey, locale, initialThemeModes, onApplyBrandTokens, onSyncToMainChat } = params;
  const isValidProject = Boolean(projectId && UUID_RE.test(projectId));
  const core = useStudioCoreState(initialThemeModes);
  const refs = useStudioRefs(core);
  const hiddenSpec = useHiddenSpecsState(projectId, isValidProject);
  const sideData = useStudioSideData(projectId, screenId, portalKey, isValidProject);
  const fetchBrandProposals = useSequencedBrandFetcher({
    projectId, screenId, isValidProject, locale, ...refs,
    setProposals: core.setProposals, setActiveModeId: core.setActiveModeId, setSelectedProposalId: core.setSelectedProposalId,
    setPreviewBundle: core.setPreviewBundle, setIsLoadingStudio: core.setIsLoadingStudio, setStudioError: core.setStudioError,
  });
  const runComponentScan = useSequencedComponentScanner({ projectId, isValidProject, setAuditItems: core.setAuditItems, setExtractedKinds: core.setExtractedKinds });

  const { loadHeritagePacksList, loadFeContract } = sideData;
  const { loadHiddenSpecs } = hiddenSpec;

  useEffect(() => {
    if (core.isStudioOpen) void Promise.all([fetchBrandProposals(), runComponentScan(), loadHeritagePacksList()]);
  }, [core.isStudioOpen, fetchBrandProposals, loadHeritagePacksList, runComponentScan]);

  useEffect(() => {
    if (core.isHiddenSpecOpen) void Promise.all([loadHiddenSpecs(), loadFeContract()]);
  }, [core.isHiddenSpecOpen, loadFeContract, loadHiddenSpecs]);

  const mutations = useStudioMutations({ projectId, isValidProject, core, refs, setHeritagePacks: sideData.setHeritagePacks, fetchBrandProposals, runComponentScan, onApplyBrandTokens, onSyncToMainChat });

  return {
    projectId,
    isStudioOpen: core.isStudioOpen, openStudio: () => core.setIsStudioOpen(true), closeStudio: () => core.setIsStudioOpen(false),
    isHiddenSpecOpen: core.isHiddenSpecOpen, openHiddenSpec: () => core.setIsHiddenSpecOpen(true), closeHiddenSpec: () => core.setIsHiddenSpecOpen(false),
    requestedModes: core.requestedModes, linkedDesignSystemModes: core.linkedDesignSystemModes, activeModeId: core.activeModeId, referenceAppsText: core.referenceAppsText, setReferenceAppsText: core.setReferenceAppsText,
    proposals: core.proposals, selectedProposalId: core.selectedProposalId, previewBundle: core.previewBundle, auditItems: core.auditItems, extractedKinds: core.extractedKinds,
    feContract: sideData.feContract, feContractTs: sideData.feContractTs, feContractDiskPath: sideData.feContractDiskPath, openSpecsFolder: sideData.openSpecsFolder,
    heritagePacks: sideData.heritagePacks, entryMode: core.entryMode, setEntryMode: core.setEntryMode,
    isLoadingStudio: core.isLoadingStudio, studioError: core.studioError, clearStudioError: () => core.setStudioError(null),
    toastNotice: core.toastNotice, clearToast: () => core.setToastNotice(null), syncToMainChat: onSyncToMainChat, hiddenSpec, fetchBrandProposals, ...mutations,
  };
}
