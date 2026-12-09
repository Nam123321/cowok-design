// @story 17.2, 17.4
// @implements AC-03, AC-06 (Compact Editorial Mini-Specimen & Pointer-Reactive Visual Stage — Option 1+2+4, 100% Semantic CSS Vars & BrandIcon 1.85px)
import React from "react";
import type { CatalogMaterialItem } from "../../../lib/validations/material-vault";
import { AmbientDarkStage } from "./FxAmbientDarkStage";
import { EntranceStage } from "./FxEntranceStage";
import { HoverStage } from "./FxHoverStage";
import { MicroInteractionStage } from "./FxMicroInteractionStage";

export { FX_STAGE_CSS } from "./fxStageShared";

export const FxVisualStage: React.FC<{ item: CatalogMaterialItem; isActive: boolean }> = ({ item, isActive }) => {
  const isAmbientDark = item.uiGroup === "ambient_particles_3d";
  const stageClass = `cowok-fx-stage-box${isAmbientDark ? " cowok-fx-stage-dark" : ""}`;
  return (
    <div data-testid={`uep-fx-stage-${item.id}`} data-active={isActive ? "true" : "false"} className={stageClass}>
      {item.uiGroup === "entrance_scroll" && <EntranceStage id={item.id} />}
      {item.uiGroup === "hover_pointer" && <HoverStage id={item.id} />}
      {item.uiGroup === "ambient_particles_3d" && <AmbientDarkStage id={item.id} />}
      {item.uiGroup === "micro_interactions" && <MicroInteractionStage id={item.id} />}
    </div>
  );
};
