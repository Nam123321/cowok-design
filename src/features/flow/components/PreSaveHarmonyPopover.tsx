// @story 17.2
// @implements AC-01, AC-05 (Pre-Save Quick Harmony Audit <5ms & Local vs Project-Wide Sync Routing Popover)
export { PreSaveHarmonyPopover, type PreSaveHarmonyPopoverProps } from "./PreSaveHarmonyDialog";
export { resolveActiveEditFfId } from "../hooks/useProjectSyncExecutionState";
export { extractElementOuterHtmlByFfId, useStageSyncAndVariationState } from "../hooks/useStageEditPlaneState";
export { inferSelectedArchetype } from "./inferSelectedArchetype";
export { useMasterCatalogHydration } from "../hooks/useMasterCatalogHydration";
export { useStageMaterialVault } from "../hooks/useStageMaterialVault";
export { StageEditPlaneOverlays } from "./StageEditPlaneOverlays";
