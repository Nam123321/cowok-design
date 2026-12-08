// @story 05.6
// @implements AC-01, AC-02, AC-03, AC-04, AC-05, AC-06
import { useCallback, useRef, useState } from "react";
import { CognitiveStudioApiError, getHiddenSpecs, putHiddenSpec } from "../../api/cognitive-studio";
import { apiDeliverables } from "../../api/deliverables";
import type { DeliverableCapsuleDto } from "../../lib/validations/deliverables";
import type { HiddenSpecDocument, HiddenSpecKey } from "../../lib/validations/cognitive-studio";

export interface OccConflictState {
  specKey: HiddenSpecKey;
  expectedRevision: number;
  currentRevision: number;
  message: string;
}

interface Tier2Selection {
  capsuleId: string;
  specKey: string;
  revision: number;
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

async function saveTier2SpecRequest(opts: {
  projectId: string;
  selectedTier2: Tier2Selection;
  draftMarkdown: string;
  overrideRevision?: number;
  setSelectedTier2: React.Dispatch<React.SetStateAction<Tier2Selection | null>>;
  setOccConflict: React.Dispatch<React.SetStateAction<OccConflictState | null>>;
  setIsSavingSpec: React.Dispatch<React.SetStateAction<boolean>>;
}): Promise<boolean> {
  opts.setIsSavingSpec(true);
  try {
    const res = await apiDeliverables.putDeliverableSpec(
      opts.projectId,
      opts.selectedTier2.capsuleId,
      opts.selectedTier2.specKey,
      { contentMarkdown: opts.draftMarkdown, expectedRevision: opts.overrideRevision ?? opts.selectedTier2.revision }
    );
    opts.setSelectedTier2({
      capsuleId: opts.selectedTier2.capsuleId,
      specKey: res.spec.specKey,
      revision: res.spec.revision,
    });
    opts.setOccConflict(null);
    return true;
  } catch {
    return false;
  } finally {
    opts.setIsSavingSpec(false);
  }
}

function useHiddenSpecLoader(opts: {
  projectId: string | undefined;
  isValidProject: boolean;
  selectedSpecKeyRef: React.MutableRefObject<HiddenSpecKey>;
  selectedTier2Ref: React.MutableRefObject<Tier2Selection | null>;
  setSpecs: React.Dispatch<React.SetStateAction<HiddenSpecDocument[]>>;
  setCapsules: React.Dispatch<React.SetStateAction<DeliverableCapsuleDto[]>>;
  setOccConflict: React.Dispatch<React.SetStateAction<OccConflictState | null>>;
  setSelectedSpecKey: React.Dispatch<React.SetStateAction<HiddenSpecKey>>;
  setDraftMarkdown: React.Dispatch<React.SetStateAction<string>>;
  setIsLoadingSpecs: React.Dispatch<React.SetStateAction<boolean>>;
  setSpecsLoadError: React.Dispatch<React.SetStateAction<string | null>>;
}) {
  const { projectId, isValidProject, selectedSpecKeyRef, selectedTier2Ref, setSpecs, setCapsules, setOccConflict, setSelectedSpecKey, setDraftMarkdown, setIsLoadingSpecs, setSpecsLoadError } = opts;
  return useCallback(async () => {
    if (!isValidProject || !projectId) return;
    setIsLoadingSpecs(true);
    setSpecsLoadError(null);
    try {
      const [res, deliverablesRes] = await Promise.all([
        getHiddenSpecs(projectId),
        apiDeliverables.listDeliverables(projectId).catch(() => ({ capsules: [] })),
      ]);
      setSpecs(res.data.specs);
      setCapsules(deliverablesRes.capsules);
      setOccConflict(null);
      const active = res.data.specs.find((s) => s.specKey === selectedSpecKeyRef.current) ?? res.data.specs[0];
      if (active && !selectedTier2Ref.current) {
        setSelectedSpecKey(active.specKey);
        setDraftMarkdown(active.contentMarkdown);
      }
    } catch (err) {
      const msg = err instanceof Error && err.message.trim().length > 0 ? err.message : "Không thể tải danh sách đặc tả ẩn 01..09.";
      setSpecsLoadError(msg);
    } finally {
      setIsLoadingSpecs(false);
    }
  }, [isValidProject, projectId, selectedSpecKeyRef, selectedTier2Ref, setCapsules, setDraftMarkdown, setIsLoadingSpecs, setOccConflict, setSelectedSpecKey, setSpecs, setSpecsLoadError]);
}

function useHiddenSpecSelection(opts: {
  projectId: string | undefined;
  isValidProject: boolean;
  specsRef: React.MutableRefObject<HiddenSpecDocument[]>;
  setOccConflict: React.Dispatch<React.SetStateAction<OccConflictState | null>>;
}) {
  const [selectedTier2, setSelectedTier2] = useState<Tier2Selection | null>(null);
  const [selectedSpecKey, setSelectedSpecKey] = useState<HiddenSpecKey>("02_BRAND_IDENTITY");
  const [draftMarkdown, setDraftMarkdown] = useState("");

  const selectSpecKey = useCallback((key: HiddenSpecKey) => {
    setSelectedTier2(null);
    setSelectedSpecKey(key);
    opts.setOccConflict(null);
    const found = opts.specsRef.current.find((s) => s.specKey === key);
    if (found) setDraftMarkdown(found.contentMarkdown);
  }, [opts]);

  const selectTier2Spec = useCallback(async (capsuleId: string, specKey: string) => {
    opts.setOccConflict(null);
    setSelectedTier2({ capsuleId, specKey, revision: 1 });
    if (!opts.isValidProject || !opts.projectId) return;
    try {
      const res = await apiDeliverables.getDeliverableSpec(opts.projectId, capsuleId, specKey);
      setSelectedTier2({ capsuleId, specKey: res.spec.specKey, revision: res.spec.revision });
      setDraftMarkdown(res.spec.contentMarkdown);
    } catch { /* keep current draft when offline */ }
  }, [opts]);

  return { selectedTier2, setSelectedTier2, selectedSpecKey, setSelectedSpecKey, draftMarkdown, setDraftMarkdown, selectSpecKey, selectTier2Spec };
}

export function useHiddenSpecsState(projectId: string | undefined, isValidProject: boolean) {
  const [specs, setSpecs] = useState<HiddenSpecDocument[]>([]);
  const [capsules, setCapsules] = useState<DeliverableCapsuleDto[]>([]);
  const [isLoadingSpecs, setIsLoadingSpecs] = useState(false);
  const [specsLoadError, setSpecsLoadError] = useState<string | null>(null);
  const [isSavingSpec, setIsSavingSpec] = useState(false);
  const [occConflict, setOccConflict] = useState<OccConflictState | null>(null);
  const specsRef = useRef<HiddenSpecDocument[]>([]);
  specsRef.current = specs;

  const sel = useHiddenSpecSelection({ projectId, isValidProject, specsRef, setOccConflict });
  const selectedSpecKeyRef = useRef(sel.selectedSpecKey);
  selectedSpecKeyRef.current = sel.selectedSpecKey;
  const selectedTier2Ref = useRef(sel.selectedTier2);
  selectedTier2Ref.current = sel.selectedTier2;
  const loadHiddenSpecs = useHiddenSpecLoader({
    projectId, isValidProject, selectedSpecKeyRef, selectedTier2Ref,
    setSpecs, setCapsules, setOccConflict, setSelectedSpecKey: sel.setSelectedSpecKey, setDraftMarkdown: sel.setDraftMarkdown,
    setIsLoadingSpecs, setSpecsLoadError,
  });
  const saveTier1Spec = useHiddenSpecSave({
    projectId, isValidProject, selectedSpecKey: sel.selectedSpecKey, draftMarkdown: sel.draftMarkdown,
    specsRef, setSpecs, setOccConflict, setIsSavingSpec,
  });
  const saveActiveSpec = useCallback(async (overrideRevision?: number) => {
    if (sel.selectedTier2 && isValidProject && projectId) {
      return saveTier2SpecRequest({ projectId, selectedTier2: sel.selectedTier2, draftMarkdown: sel.draftMarkdown, overrideRevision, setSelectedTier2: sel.setSelectedTier2, setOccConflict, setIsSavingSpec });
    }
    return saveTier1Spec(overrideRevision);
  }, [isValidProject, projectId, saveTier1Spec, sel]);

  return {
    specs, capsules, selectedTier2: sel.selectedTier2, selectedSpecKey: sel.selectedSpecKey,
    draftMarkdown: sel.draftMarkdown, setDraftMarkdown: sel.setDraftMarkdown, isLoadingSpecs, specsLoadError,
    isSavingSpec, occConflict, loadHiddenSpecs, selectSpecKey: sel.selectSpecKey, selectTier2Spec: sel.selectTier2Spec,
    saveActiveSpec, clearOccConflict: () => setOccConflict(null),
  };
}
