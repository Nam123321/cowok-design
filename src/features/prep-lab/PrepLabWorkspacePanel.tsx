// @story 17.5
// @implements AC-01, AC-04 (Asset & FX Prep Lab Drawer inside [5.26] StudioDrawerShell)
import React from "react";
import { StudioDrawerShell } from "../../components/ui/studio-drawer/StudioDrawerShell";
import { useStudioDrawerLayout } from "../../components/ui/studio-drawer/useStudioDrawerLayout";
import { useTranslation } from "../../hooks/useTranslation";
import { PrepLabControlsPane, type PrepLabControlsPaneProps } from "./PrepLabControlsPane";
import { PrepLabStagePreview, type PrepLabStagePreviewProps } from "./PrepLabStagePreview";
import { usePrepLabController } from "./usePrepLabController";

export interface PrepLabWorkspacePanelProps {
  isOpen: boolean;
  projectId: string;
  capsuleId?: string;
  activeSkinId?: string;
  onClose: () => void;
  onExportedSnippet?: (snippet: string) => void;
  onSyncSubChatToMain?: (summaryText: string) => void;
}

type PrepControllerState = ReturnType<typeof usePrepLabController>;

function toControlsProps(ctrl: PrepControllerState): PrepLabControlsPaneProps {
  return {
    activeMode: ctrl.activeMode, onSelectMode: ctrl.selectMode, sourceImageMeta: ctrl.sourceImageMeta, onUploadFile: ctrl.loadImageFile,
    focalAnchor: ctrl.focalAnchor, onChangeFocalAnchor: ctrl.changeFocalAnchor, aspectPreset: ctrl.aspectPreset, onChangeAspectPreset: ctrl.changeAspectPreset,
    outputFormat: ctrl.outputFormat, onChangeOutputFormat: ctrl.setOutputFormat, scaleFactor: ctrl.scaleFactor, onChangeScaleFactor: ctrl.setScaleFactor,
    refractionPx: ctrl.refractionPx, onChangeRefractionPx: ctrl.changeRefractionPx, glassStyle: ctrl.glassStyle, onChangeGlassStyle: ctrl.changeGlassStyle,
    glassChromatic: ctrl.glassChromatic, onChangeGlassChromatic: ctrl.changeGlassChromatic, asciiCols: ctrl.asciiCols, onChangeAsciiCols: ctrl.changeAsciiCols,
    asciiCharset: ctrl.asciiCharset, onChangeAsciiCharset: ctrl.changeAsciiCharset, asciiInvert: ctrl.asciiInvert, onChangeAsciiInvert: ctrl.changeAsciiInvert,
    asciiColorized: ctrl.asciiColorized, onChangeAsciiColorized: ctrl.changeAsciiColorized, lightAzimuthDeg: ctrl.lightAzimuthDeg, onChangeLightAzimuthDeg: ctrl.changeLightAzimuthDeg,
    lightElevationDeg: ctrl.lightElevationDeg, onChangeLightElevationDeg: ctrl.changeLightElevationDeg, relightOutput: ctrl.relightOutput, onChangeRelightOutput: ctrl.changeRelightOutput,
    featherPx: ctrl.featherPx, onChangeFeatherPx: ctrl.changeFeatherPx, cutoutMethod: ctrl.cutoutMethod, onChangeCutoutMethod: ctrl.changeCutoutMethod,
    chromaThreshold: ctrl.chromaThreshold, onChangeChromaThreshold: ctrl.changeChromaThreshold, invertCutout: ctrl.invertCutout, onChangeInvertCutout: ctrl.changeInvertCutout,
    variantTone: ctrl.variantTone, onChangeVariantTone: ctrl.changeVariantTone, silhouetteTone: ctrl.silhouetteTone, onChangeSilhouetteTone: ctrl.setSilhouetteTone,
    ditherAlgorithm: ctrl.ditherAlgorithm, onChangeDitherAlgorithm: ctrl.changeDitherAlgorithm, ditherCellPx: ctrl.ditherCellPx, onChangeDitherCellPx: ctrl.changeDitherCellPx,
    duotonePreset: ctrl.duotonePreset, onChangeDuotonePreset: ctrl.changeDuotonePreset, grainIntensity: ctrl.grainIntensity, onChangeGrainIntensity: ctrl.changeGrainIntensity,
    chromaticShiftPx: ctrl.chromaticShiftPx, onChangeChromaticShiftPx: ctrl.changeChromaticShiftPx, crtScanlines: ctrl.crtScanlines, onChangeCrtScanlines: ctrl.changeCrtScanlines,
    loupeZoom: ctrl.loupeZoom, onChangeLoupeZoom: ctrl.setLoupeZoom, exportTarget: ctrl.exportTarget, onChangeExportTarget: ctrl.setExportTarget,
    onExportSnippet: ctrl.exportSnippet, onSaveToProject: ctrl.saveToProject, isSaving: ctrl.isSaving, assets: ctrl.assets, loadedAssetPath: ctrl.loadedAssetPath, onSelectAsset: ctrl.loadSavedAsset,
  };
}

function toStageProps(ctrl: PrepControllerState): PrepLabStagePreviewProps {
  return {
    activeMode: ctrl.activeMode, focalAnchor: ctrl.focalAnchor, silhouetteTone: ctrl.silhouetteTone,
    loupeZoom: ctrl.loupeZoom, undoDepth: ctrl.undoDepth, canvasWidth: ctrl.canvasSize.width,
    canvasHeight: ctrl.canvasSize.height, pixels: ctrl.pixels, renderVersion: ctrl.renderVersion,
    asciiPreview: ctrl.asciiPreview, asciiColorized: ctrl.asciiColorized,
    statusMessage: ctrl.statusMessage, exportPreview: ctrl.exportPreview,
  };
}

/** Local Asset & FX Prep Lab v2 drawer reusing [5.26] StudioDrawerShell. */
export const PrepLabWorkspacePanel: React.FC<PrepLabWorkspacePanelProps> = ({
  isOpen, projectId, capsuleId, activeSkinId = "original", onClose, onExportedSnippet, onSyncSubChatToMain,
}) => {
  const { t } = useTranslation();
  const layout = useStudioDrawerLayout();
  const ctrl = usePrepLabController({ isOpen, projectId, capsuleId, activeSkinId, onExportedSnippet, onSyncSubChatToMain });
  return (
    <StudioDrawerShell
      isOpen={isOpen}
      title={t("prepLab.drawerTitle", "Asset & FX Prep Lab")}
      titleId="prep-lab-drawer-title"
      testId="prep-lab-drawer"
      titleTestId="prep-lab-drawer-title"
      iconName="layers"
      layout={layout}
      canUndo={ctrl.canUndo}
      canRedo={ctrl.canRedo}
      onUndo={ctrl.undo}
      onRedo={ctrl.redo}
      onClose={onClose}
      mobileControlLabel={t("prepLab.mobileControls", "Thông số")}
      mobileCanvasLabel={t("prepLab.mobilePreview", "Xem trước")}
      masterContent={<PrepLabControlsPane {...toControlsProps(ctrl)} />}
      subChat={{
        selectedFfId: `prep-${ctrl.activeMode}`,
        pinCount: ctrl.assets.length,
        inputValue: ctrl.subChatInput,
        messages: ctrl.subChatMessages,
        onInputChange: ctrl.setSubChatInput,
        onSend: ctrl.sendSubChat,
      }}
      detailContent={<PrepLabStagePreview {...toStageProps(ctrl)} />}
    />
  );
};
