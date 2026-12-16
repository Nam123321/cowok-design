// @story 17.11
// @implements AC-04, AC-05, AC-08 (Shared Design System Canvas Showcase & Option E Pin Controller)
import { useCallback, useState } from "react";
import type { DesignSystemEntryDto } from "../../../lib/validations/design-systems";
import type { DeliverableKind } from "../../../lib/validations/deliverables";
import type { DesignSystemShowcasePinInput } from "./ProjectLifecycleContext";
import { persistEnforcementChange } from "../../sketch-polish/ux-pattern-lock-helpers";

const MAX_COMPARE_SYSTEMS = 3;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function nextCompareList(prev: DesignSystemEntryDto[], entry: DesignSystemEntryDto): DesignSystemEntryDto[] {
  if (prev.some((x) => x.slug === entry.slug)) return prev.filter((x) => x.slug !== entry.slug);
  if (prev.length >= MAX_COMPARE_SYSTEMS) return [...prev.slice(1), entry];
  return [...prev, entry];
}

function dispatchPinPersistence(opts: {
  projectId: string;
  activeDeliverableKind: DeliverableKind;
  activeCapsuleId?: string;
  pin: DesignSystemShowcasePinInput;
}): void {
  const validUuid = UUID_RE.test(opts.projectId);
  if (!validUuid) return;
  persistEnforcementChange({
    projectId: opts.projectId,
    isValidProject: validUuid,
    pat: {
      patternId: opts.pin.id,
      name: opts.pin.title,
      category: opts.pin.category,
      rationale: opts.pin.rationale,
      locked: true,
      enforcement: "promoted",
      scopeType: "kind",
    },
    next: "promoted",
    activeDeliverableKind: opts.activeDeliverableKind,
    activeScope: "kind",
    activeCapsuleId: opts.activeCapsuleId,
    onError: () => undefined,
  });
}

export function useDesignSystemShowcaseState(opts: {
  projectId: string;
  activeDeliverableKind: DeliverableKind;
  activeCapsuleId?: string;
  onRefreshGallery: () => void;
  onQuoteToChat?: (text: string) => void;
  onSelectBrandRefSystem?: (title: string) => void;
}) {
  const { projectId, activeDeliverableKind, activeCapsuleId, onRefreshGallery, onQuoteToChat, onSelectBrandRefSystem } = opts;
  const [activeShowcaseEntry, setActiveShowcaseEntry] = useState<DesignSystemEntryDto | null>(null);
  const [compareShowcaseEntries, setCompareShowcaseEntries] = useState<DesignSystemEntryDto[]>([]);

  const onSelectShowcaseEntry = useCallback(
    (entry: DesignSystemEntryDto | null) => {
      setActiveShowcaseEntry(entry);
      if (entry) onSelectBrandRefSystem?.(entry.title);
    },
    [onSelectBrandRefSystem],
  );

  const onToggleCompareEntry = useCallback((entry: DesignSystemEntryDto) => {
    setCompareShowcaseEntries((prev) => {
      const next = nextCompareList(prev, entry);
      if (next.length >= 2) setActiveShowcaseEntry(null);
      return next;
    });
  }, []);

  const onClearCompareEntries = useCallback(() => setCompareShowcaseEntries([]), []);

  const onPinShowcaseComponent = useCallback(
    (pin: DesignSystemShowcasePinInput) => {
      dispatchPinPersistence({ projectId, activeDeliverableKind, activeCapsuleId, pin });
      if (UUID_RE.test(projectId)) onRefreshGallery();
      onQuoteToChat?.(`[Pinned Component · ${pin.title}] (${pin.category}) — ${pin.rationale}`);
    },
    [activeCapsuleId, activeDeliverableKind, onQuoteToChat, onRefreshGallery, projectId],
  );

  return {
    activeShowcaseEntry,
    compareShowcaseEntries,
    onSelectShowcaseEntry,
    onToggleCompareEntry,
    onClearCompareEntries,
    onPinShowcaseComponent,
  };
}
