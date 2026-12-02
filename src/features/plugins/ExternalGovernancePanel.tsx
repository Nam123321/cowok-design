// @story 16.4
// @implements AC-01, AC-02, AC-04 (3-Tier Governance Badges, hyperframes CLI Fallback Banner & sceneview-web Opt-In Toggle)
import React, { useState } from "react";
import { apiCraftGovernance } from "../../api/craft-governance";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useTranslation } from "../../hooks/useTranslation";
import type { OptionalPeerCatalogMeta } from "../../lib/validations/ai-harness";
import { loadPersistedSettings, savePersistedSettings } from "../../utils/workbench-settings-storage";
import { type GovernanceCatalogPort, useGovernanceCatalog } from "./hooks/useGovernanceCatalog";
import "./plugins.css";

const PANEL_ICON_SIZE = 14;
const SMALL_ICON_SIZE = 12;
const HASH_PREVIEW_CHARS = 12;

export type { GovernanceCatalogPort };

export interface ExternalGovernancePanelProps {
  projectId: string;
  port?: GovernanceCatalogPort;
}

const TIER_BADGE_CLASS: Record<string, string> = {
  CORE_FORGE_ABSORBED: "plugin-eco-badge plugin-eco-badge-active",
  EXTERNAL_CLI_PEER: "plugin-eco-badge plugin-eco-badge-warning",
  OPT_IN_SPECIALIST: "plugin-eco-badge plugin-eco-badge-human",
};

function resolvePeerBadgeLabel(
  peer: OptionalPeerCatalogMeta,
  t: (key: string, fallback: string) => string
): string {
  if (peer.governanceTier === "EXTERNAL_CLI_PEER" && peer.peerStatus) {
    return peer.peerStatus.available
      ? t("governance.peerAvailable", "CLI available")
      : t("governance.peerMissing", "CLI missing");
  }
  if (peer.governanceTier === "OPT_IN_SPECIALIST") {
    return peer.optInEnabled
      ? t("governance.optInOn", "Opt-In: ON (Zone 2)")
      : t("governance.optInOff", "Opt-In: OFF (0 tokens)");
  }
  return peer.active
    ? t("governance.coreActive", "Active")
    : t("governance.coreStandby", "JIT Standby");
}

const HyperframesFallbackBanner: React.FC<{ peer: OptionalPeerCatalogMeta }> = ({ peer }) => {
  const { t } = useTranslation();
  const status = peer.peerStatus;
  if (!status || status.available || !status.fallbackActive) return null;
  const label =
    status.fallbackLabel ||
    t(
      "governance.hyperframesMissingFallback",
      "hyperframes CLI missing — using CSS/DOM storyboard fallback"
    );
  return (
    <div
      className="plugin-eco-staging-diff"
      role="status"
      data-testid="hyperframes-peer-fallback-banner"
    >
      <div className="plugin-eco-title-group">
        <BrandIcon name="warning" size={SMALL_ICON_SIZE} color="var(--state-warning)" />
        <span className="plugin-eco-slug">{label}</span>
      </div>
      <span className="plugin-eco-meta">
        {t("governance.versionPinLabel", "Pinned version")}: {status.versionPin || "0.4.0"}
      </span>
    </div>
  );
};

const SceneviewOptInControl: React.FC<{
  peer: OptionalPeerCatalogMeta;
  optInEnabled: boolean;
  loading: boolean;
  onToggle: (next: boolean) => void;
}> = ({ peer, optInEnabled, loading, onToggle }) => {
  const { t } = useTranslation();
  if (peer.packId !== "sceneview-web") return null;
  return (
    <div className="plugin-eco-card-row" style={{ marginTop: "4px" }}>
      <span className="plugin-eco-meta">
        {t(
          "governance.sceneviewBoundaryNote",
          "Activates only for .glb / .3mf / AR viewer assets (separate from 3d-shader; 0 cloned upstream files)."
        )}
      </span>
      <label className="plugin-eco-check-label">
        <input
          type="checkbox"
          data-testid="sceneview-web-optin-toggle"
          checked={optInEnabled}
          disabled={loading}
          onChange={(e) => onToggle(e.target.checked)}
        />
        <span className="plugin-eco-slug">
          {t("governance.sceneviewToggleLabel", "Opt-In sceneview-web")}
        </span>
      </label>
    </div>
  );
};

const GovernancePeerRow: React.FC<{
  peer: OptionalPeerCatalogMeta;
  sceneviewOptIn: boolean;
  loading: boolean;
  onToggleSceneview: (next: boolean) => void;
}> = ({ peer, sceneviewOptIn, loading, onToggleSceneview }) => {
  const { t } = useTranslation();
  const tierClass = TIER_BADGE_CLASS[peer.governanceTier] || "plugin-eco-badge";
  const statusLabel = resolvePeerBadgeLabel(peer, t);
  return (
    <div className="plugin-eco-card" data-testid={`governance-peer-card-${peer.packId}`}>
      <div className="plugin-eco-card-row">
        <div className="plugin-eco-title-group">
          <span className="plugin-eco-slug">{peer.packId}</span>
          <span className={tierClass} data-testid="plugin-governance-tier-badge">
            {peer.governanceTier}
          </span>
        </div>
        <div className="plugin-eco-actions">
          {peer.versionPin && <span className="plugin-eco-badge">v{peer.versionPin}</span>}
          <span className="plugin-eco-badge" data-testid={`governance-peer-status-${peer.packId}`}>
            {statusLabel}
          </span>
        </div>
      </div>
      {peer.purpose && <div className="plugin-eco-meta">{peer.purpose}</div>}
      <HyperframesFallbackBanner peer={peer} />
      <SceneviewOptInControl
        peer={peer}
        optInEnabled={sceneviewOptIn}
        loading={loading}
        onToggle={onToggleSceneview}
      />
    </div>
  );
};

export const ExternalGovernancePanel: React.FC<ExternalGovernancePanelProps> = ({
  projectId,
  port = apiCraftGovernance,
}) => {
  const { t } = useTranslation();
  const [sceneviewOptIn, setSceneviewOptIn] = useState<boolean>(
    () => Boolean(loadPersistedSettings().sceneviewOptIn)
  );
  const { peers, tier1Hash, loading, error } = useGovernanceCatalog(port, projectId, sceneviewOptIn);
  const handleToggleSceneview = (next: boolean) => { setSceneviewOptIn(next); savePersistedSettings({ sceneviewOptIn: next }); };

  if (peers.length === 0 && !loading && !error) return null;
  return (
    <section className="plugin-eco-section" data-testid="external-governance-panel">
      <div className="plugin-eco-header">
        <div className="plugin-eco-title-group">
          <BrandIcon name="shield-check" size={PANEL_ICON_SIZE} color="var(--action-primary)" />
          <h3 className="plugin-eco-title">{t("governance.panelTitle", "3-Tier Registry Governance & Specialist Packs")}</h3>
        </div>
        {tier1Hash && (
          <span className="plugin-eco-badge" data-testid="governance-zone1-hash">
            {`${t("governance.zone1Label", "Zone 1")}: ${tier1Hash.slice(0, HASH_PREVIEW_CHARS)}`}
          </span>
        )}
      </div>
      {error && <div className="plugin-eco-error-box" role="alert" data-testid="governance-panel-error"><span>{error}</span></div>}
      <div className="plugin-eco-list">
        {peers.map((peer) => (
          <GovernancePeerRow key={peer.packId} peer={peer} sceneviewOptIn={sceneviewOptIn} loading={loading} onToggleSceneview={handleToggleSceneview} />
        ))}
      </div>
    </section>
  );
};
