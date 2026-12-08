// @story 17.8
// @implements AC-05, AC-06 (PA 1 Inline Live Proxied 3D Frame, <=1 Active Coordinator & React Fiber Inspector)
import React from "react";
import { useTranslation } from "../../../hooks/useTranslation";
import { useLiveProxiedFrameState } from "../hooks/useLiveProxiedFrameState";
import {
  ExternalLocalhostBar,
  FiberSelectionChipBar,
  Live3dToolbar,
  VerifyResultBanner,
  type Live3dExternalActions,
  type LiveProxiedPreviewFrameProps,
} from "./Live3dSubcomponents";
import { isSafePreviewUrl } from "./livePreviewUrlHelpers";

export { isSafePreviewUrl, resolvePreviewTargetOrigin } from "./livePreviewUrlHelpers";
export {
  claimLivePreviewSlot,
  releaseLivePreviewSlot,
  getActiveLivePreviewSlotId,
} from "../hooks/livePreviewSlotRegistry";
export {
  formatFiberSelectionSummary,
  useLive3dPreviewController,
} from "../hooks/useLive3dPreviewController";
export type { Live3dExternalActions, LiveProxiedPreviewFrameProps };

const FIBER_CHIP_Z_INDEX = 15;

export const LiveProxiedPreviewFrame: React.FC<LiveProxiedPreviewFrameProps> = (props) => {
  const { t } = useTranslation();
  const s = useLiveProxiedFrameState(props);
  const safePreviewUrl = isSafePreviewUrl(props.previewUrl) ? props.previewUrl : null;
  let stageContent: React.ReactNode;
  if (props.isStarting) {
    stageContent = <div data-testid="live-3d-loading" style={{ padding: "16px", fontSize: "11px", color: "var(--text-secondary)" }}>{t("canvas.live3d.starting", "Starting live 3D proxy...")}</div>;
  } else if (safePreviewUrl) {
    stageContent = <iframe ref={s.iframeRef} onLoad={s.handleIframeLoad} sandbox="allow-scripts allow-forms" title={t("canvas.live3d.iframeTitle", "Live Proxied 3D Preview")} data-testid="live-proxied-3d-iframe" src={safePreviewUrl} style={{ width: "100%", height: "100%", minHeight: "320px", border: "none", backgroundColor: "var(--bg-surface)" }} />;
  } else {
    stageContent = <div data-testid="live-3d-unsafe-url" style={{ padding: "16px", fontSize: "11px", color: "var(--state-danger)" }}>{t("canvas.live3d.invalidLoopbackUrl", "Unsafe live preview URL blocked.")}</div>;
  }

  return (
    <div data-testid="live-proxied-3d-container" data-slot-id={s.resolvedSlotId} style={{ display: "flex", flexDirection: "column", width: "100%", height: "100%", minHeight: "320px", backgroundColor: "var(--bg-surface)", position: "relative" }}>
      {!props.hideHeaderToolbar && (
        <Live3dToolbar inspectMode={s.inspectMode} showUrlBar={s.showUrlBar} verifying={s.verifying} hasExternalUrlHandler={Boolean(props.onConnectExternalUrl)} previewUrl={props.previewUrl} onToggleInspect={s.toggleInspect} onToggleUrlBar={() => s.setShowUrlBar((v) => !v)} onVerifyChrome={() => { void s.handleVerifyChrome(); }} onBackTo2d={s.handleBackTo2d} />
      )}
      {s.showUrlBar && props.onConnectExternalUrl && <ExternalLocalhostBar initialUrl={props.externalTargetUrl} onConnect={props.onConnectExternalUrl} />}
      {s.verifyResult && <VerifyResultBanner result={s.verifyResult} onDismiss={() => s.setVerifyResult(null)} />}
      <div style={{ position: "relative", flex: 1, minHeight: "280px", width: "100%" }}>
        {stageContent}
        {s.selectedFiber && (
          <div style={{ position: "absolute", bottom: "10px", left: "10px", right: "10px", zIndex: FIBER_CHIP_Z_INDEX }}>
            <FiberSelectionChipBar selection={s.selectedFiber} onForward={(sel) => props.onForwardSelectionToChat?.(sel)} onClear={() => s.setSelectedFiber(null)} />
          </div>
        )}
      </div>
    </div>
  );
};
