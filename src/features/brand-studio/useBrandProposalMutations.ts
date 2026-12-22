// @story 05.6
// @implements AC-01, AC-02, AC-03, AC-04, AC-05, AC-06
import { useCallback, useRef, useState } from "react";
import { getHiddenSpecs, putHiddenSpec, saveHeritagePack } from "../../api/cognitive-studio";
import type {
  AdaptiveEntryMode,
  BrandPreviewBundle,
  BrandProposalV1,
  HeritageDesignPack,
  HiddenSpecKey,
  PopularComponentAuditItem,
} from "../../lib/validations/cognitive-studio";

const DEFAULT_SINGLE_MODE: readonly string[] = ["warm"];
const MIN_REQUESTED_MODES = 1;
const MAX_REQUESTED_MODES = 6;

export type ProposalStyleOverride = Partial<Pick<BrandProposalV1, "radiusScale" | "density">>;

export interface BrandSubChatBatchMutation {
  nextProposalId?: string;
  nextModeId?: string;
  nextReferenceAppsText?: string;
  radiusScale?: BrandProposalV1["radiusScale"];
  density?: BrandProposalV1["density"];
}

export interface FetchProposalsOptions {
  modes?: string[];
  activeMode?: string;
  proposalId?: string;
  refsText?: string;
}

export function useStudioCoreState(initialThemeModes?: string[]) {
  const [isStudioOpen, setIsStudioOpen] = useState(false);
  const [isHiddenSpecOpen, setIsHiddenSpecOpen] = useState(false);
  const [requestedModes, setRequestedModes] = useState<string[]>(
    initialThemeModes && initialThemeModes.length > 0 ? initialThemeModes : [...DEFAULT_SINGLE_MODE]
  );
  const [linkedDesignSystemModes, setLinkedDesignSystemModes] = useState<string[] | null>(null);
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
    requestedModes, setRequestedModes, linkedDesignSystemModes, setLinkedDesignSystemModes, activeModeId, setActiveModeId,
    referenceAppsText, setReferenceAppsText, proposals, setProposals,
    selectedProposalId, setSelectedProposalId, previewBundle, setPreviewBundle,
    auditItems, setAuditItems, extractedKinds, setExtractedKinds,
    entryMode, setEntryMode, isLoadingStudio, setIsLoadingStudio,
    studioError, setStudioError, toastNotice, setToastNotice,
  };
}

export function useStudioRefs(core: ReturnType<typeof useStudioCoreState>) {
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

export interface StudioMutationsOpts {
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

function appendBoundedMode(modes: string[], modeId: string): string[] {
  if (modes.includes(modeId)) return modes;
  return modes.length >= MAX_REQUESTED_MODES ? [...modes.slice(1), modeId] : [...modes, modeId];
}

function recordProposalStyleOverride(opts: StudioMutationsOpts, targetId: string, patch: ProposalStyleOverride): void {
  const clean: ProposalStyleOverride = {};
  if (patch.radiusScale) clean.radiusScale = patch.radiusScale;
  if (patch.density) clean.density = patch.density;
  if (Object.keys(clean).length === 0) return;
  opts.refs.styleOverridesRef.current[targetId] = { ...(opts.refs.styleOverridesRef.current[targetId] ?? {}), ...clean };
  opts.core.setProposals((prev) => prev.map((p) => (p.id === targetId ? { ...p, ...clean } : p)));
}

function applyProposalTokenPatch(opts: {
  proposals: BrandProposalV1[];
  targetId: string;
  activeMode: string;
  tokenPatch: Record<string, string>;
  fontPatch?: { heading?: string; body?: string };
}): BrandProposalV1[] {
  return opts.proposals.map((prop) => {
    if (prop.id !== opts.targetId) return prop;
    const nextModes = prop.themeModes.map((m) =>
      m.modeId === opts.activeMode ? { ...m, tokens: { ...m.tokens, ...opts.tokenPatch } } : m
    );
    const nextFonts = opts.fontPatch
      ? { ...prop.fontPairing, heading: opts.fontPatch.heading ?? prop.fontPairing.heading, body: opts.fontPatch.body ?? prop.fontPairing.body }
      : prop.fontPairing;
    return { ...prop, themeModes: nextModes, fontPairing: nextFonts };
  });
}

function injectPreviewOverrideStyle(prev: BrandPreviewBundle | null, tokenPatch: Record<string, string>): BrandPreviewBundle | null {
  if (!prev) return prev;
  const inlineEntries = Object.entries(tokenPatch)
    .filter(([k, v]) => /^--[a-zA-Z0-9-]+$/.test(k) && /^#[0-9a-fA-F]{3,8}$|^var\(--[a-zA-Z0-9-]+\)$|^[0-9.]+(?:px|rem|em|%)$/.test(v.trim()))
    .map(([k, v]) => `${k}:${v};`)
    .join("");
  if (!inlineEntries) return prev;
  const overrideStyle = `<style data-cowok-std="1">:root{${inlineEntries}}</style>`;
  return {
    ...prev,
    pages: prev.pages.map((pg) => {
      const cleaned = pg.renderedHtml.replace(/<style data-cowok-std="1">[\s\S]*?<\/style>/g, "");
      const nextHtml = cleaned.includes("</head>") ? cleaned.replace("</head>", `${overrideStyle}</head>`) : `${overrideStyle}${cleaned}`;
      return { ...pg, renderedHtml: nextHtml };
    }),
  };
}

function useHeritagePackActions(opts: StudioMutationsOpts) {
  const { projectId, isValidProject, core, refs, setHeritagePacks, fetchBrandProposals } = opts;
  const saveCurrentHeritagePack = useCallback(async (name: string, nextEntryMode: AdaptiveEntryMode) => {
    if (!isValidProject || !projectId) return;
    const activeProposal = core.proposals.find((p) => p.id === core.selectedProposalId) ?? core.proposals[0];
    const selectedComps = refs.auditItemsRef.current.filter((i) => i.selected).map((i) => i.componentKind);
    const res = await saveHeritagePack({
      sourceProjectId: projectId, name, entryMode: nextEntryMode,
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

function applySubChatBatchMutation(opts: StudioMutationsOpts, batch: BrandSubChatBatchMutation): void {
  const { core, refs, fetchBrandProposals } = opts;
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
}

function useBrandProposalMutations(opts: StudioMutationsOpts) {
  const { core, refs, fetchBrandProposals } = opts;
  const updateActiveProposalStyle = useCallback((patch: ProposalStyleOverride) => {
    recordProposalStyleOverride(opts, refs.selectedProposalRef.current, patch);
  }, [opts, refs]);
  const updateActiveProposalTokens = useCallback((tokenPatch: Record<string, string>, fontPatch?: { heading?: string; body?: string }) => {
    const targetId = refs.selectedProposalRef.current;
    const activeMode = refs.activeModeRef.current;
    core.setProposals((prev) => applyProposalTokenPatch({ proposals: prev, targetId, activeMode, tokenPatch, fontPatch }));
    core.setPreviewBundle((prev) => injectPreviewOverrideStyle(prev, tokenPatch));
  }, [core, refs]);
  const applySubChatBatch = useCallback((batch: BrandSubChatBatchMutation) => {
    applySubChatBatchMutation(opts, batch);
  }, [opts]);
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
  const selectDesignSystem = useCallback((title: string, availableModes?: string[]) => {
    const cleanModes = (availableModes ?? [])
      .map((m) => m.trim().toLowerCase())
      .filter((m, idx, arr) => m.length > 0 && arr.indexOf(m) === idx)
      .slice(0, MAX_REQUESTED_MODES);
    const nextModes = cleanModes.length > 0 ? cleanModes : ["light"];
    const nextActive = nextModes[0];
    refs.styleOverridesRef.current = {};
    refs.referenceAppsRef.current = title;
    refs.requestedModesRef.current = nextModes;
    refs.activeModeRef.current = nextActive;
    refs.selectedProposalRef.current = "brand-spec-primary";
    core.setReferenceAppsText(title);
    core.setLinkedDesignSystemModes(nextModes);
    core.setRequestedModes(nextModes);
    core.setActiveModeId(nextActive);
    core.setSelectedProposalId("brand-spec-primary");
    void fetchBrandProposals({
      refsText: title,
      modes: nextModes,
      activeMode: nextActive,
      proposalId: "brand-spec-primary",
    });
  }, [core, fetchBrandProposals, refs]);
  const unlinkDesignSystemModes = useCallback(() => {
    core.setLinkedDesignSystemModes(null);
  }, [core]);

  return { updateActiveProposalStyle, updateActiveProposalTokens, applySubChatBatch, selectMode, selectProposal, selectDesignSystem, unlinkDesignSystemModes };
}

interface StandardizeSpecInput {
  archetype: string;
  fxIds: string[];
  speedMs: number;
  staggerDelayMs: number;
  easingPreset: string;
  toastMessage: string;
}

function buildStandardizedSpecUpdates(
  activeProposal: BrandProposalV1,
  activeModeId: string,
  specInput: StandardizeSpecInput
): Array<{ specKey: HiddenSpecKey; md: string }> {
  const activeModeObj = activeProposal.themeModes.find((m) => m.modeId === activeModeId) ?? activeProposal.themeModes[0];
  const tokBlock = Object.entries(activeModeObj?.tokens ?? {}).map(([k, v]) => `- \`${k}\`: \`${v}\` [CONFIRMED]`).join("\n");
  return [
    { specKey: "04_DESIGN_TOKENS", md: `# 04_DESIGN_TOKENS\n\n- Active Mode: \`${activeModeId}\` [CONFIRMED]\n- Radius Scale: \`${activeProposal.radiusScale}\` [CONFIRMED]\n- Density: \`${activeProposal.density}\` [CONFIRMED]\n- Fonts: \`${activeProposal.fontPairing.heading}\` / \`${activeProposal.fontPairing.body}\` [CONFIRMED]\n${tokBlock}\n` },
    { specKey: "07_COMPONENT_REGISTRY", md: `# 07_COMPONENT_REGISTRY\n\n- Standardized Target: \`${specInput.archetype}\` [CONFIRMED]\n- Radius: \`${activeProposal.radiusScale}\` · Density: \`${activeProposal.density}\` [CONFIRMED]\n` },
    { specKey: "08_INTERACTION_STATES", md: `# 08_INTERACTION_STATES\n\n- Default Effects Stack: \`${specInput.fxIds.join(", ") || "none"}\` [CONFIRMED]\n- Timing: \`${specInput.speedMs}ms\` · Stagger \`${specInput.staggerDelayMs}ms\` · Easing \`${specInput.easingPreset}\` [CONFIRMED]\n` },
  ];
}

async function persistStandardizedSpecs(opts: {
  projectId: string;
  activeProposal: BrandProposalV1;
  activeModeId: string;
  specInput: StandardizeSpecInput;
}): Promise<void> {
  const listRes = await getHiddenSpecs(opts.projectId);
  const findRev = (key: HiddenSpecKey) => listRes.data.specs.find((s) => s.specKey === key)?.revision ?? 0;
  const updates = buildStandardizedSpecUpdates(opts.activeProposal, opts.activeModeId, opts.specInput);
  await Promise.all(
    updates.map((u) =>
      putHiddenSpec({
        projectId: opts.projectId,
        specKey: u.specKey,
        contentMarkdown: u.md,
        expectedRevision: findRev(u.specKey),
      })
    )
  );
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("cowok:project-state-invalidated", { detail: { projectId: opts.projectId, reason: "brand_standardize" } }));
  }
}

export function useStudioMutations(opts: StudioMutationsOpts) {
  const { projectId, isValidProject, core, refs, fetchBrandProposals, runComponentScan, onApplyBrandTokens, onSyncToMainChat } = opts;
  const heritageActions = useHeritagePackActions(opts);
  const proposalActions = useBrandProposalMutations(opts);

  const toggleRequestedMode = useCallback((modeId: string) => {
    const prev = refs.requestedModesRef.current;
    const next = prev.includes(modeId) ? (prev.length > MIN_REQUESTED_MODES ? prev.filter((m) => m !== modeId) : prev) : appendBoundedMode(prev, modeId);
    const nextActive = next.includes(refs.activeModeRef.current) ? refs.activeModeRef.current : next[0]!;
    refs.requestedModesRef.current = next;
    refs.activeModeRef.current = nextActive;
    core.setRequestedModes(next);
    core.setActiveModeId(nextActive);
    void fetchBrandProposals({ modes: next, activeMode: nextActive });
  }, [core, fetchBrandProposals, refs]);

  const toggleAuditComponent = useCallback((componentKind: string) => {
    const next = refs.auditItemsRef.current.map((it) => (it.componentKind === componentKind ? { ...it, selected: !it.selected } : it));
    refs.auditItemsRef.current = next;
    core.setAuditItems(next);
    void runComponentScan(next.filter((i) => i.selected).map((i) => i.componentKind));
  }, [core, refs, runComponentScan]);

  const applySelectedBrand = useCallback(() => {
    const active = core.proposals.find((p) => p.id === core.selectedProposalId) ?? core.proposals[0];
    if (active) {
      onApplyBrandTokens?.(active, core.activeModeId);
      onSyncToMainChat?.(`[Brand Studio] Đã áp dụng ${active.brandName} (${core.activeModeId} · ${active.radiusScale} · ${active.density})`);
      core.setToastNotice(`Applied ${active.brandName} (${core.activeModeId})`);
    }
    core.setIsStudioOpen(false);
  }, [core, onApplyBrandTokens, onSyncToMainChat]);

  const saveStandardizedDesignSpecs = useCallback(async (specInput: StandardizeSpecInput) => {
    const active = core.proposals.find((p) => p.id === core.selectedProposalId) ?? core.proposals[0];
    if (!active) return false;
    core.setStudioError(null);
    try {
      if (isValidProject && projectId) {
        await persistStandardizedSpecs({ projectId, activeProposal: active, activeModeId: core.activeModeId, specInput });
      }
      onApplyBrandTokens?.(active, core.activeModeId);
      core.setToastNotice(specInput.toastMessage);
      return true;
    } catch (err) {
      core.setStudioError(err instanceof Error ? err.message : "Failed to save standardized brand specs");
      return false;
    }
  }, [core, isValidProject, onApplyBrandTokens, projectId]);

  return { toggleRequestedMode, toggleAuditComponent, applySelectedBrand, saveStandardizedDesignSpecs, ...proposalActions, ...heritageActions };
}
