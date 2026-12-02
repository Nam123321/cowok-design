// @story 16.3
// @implements AC-05 (RightDrawer [5.25] — 100% Scrubbed Sanitized Diagnostic Ticket Preview before Opt-In Submit)
import React from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useFormatter } from "../../hooks/useFormatter";
import { useTranslation } from "../../hooks/useTranslation";
import type {
  SanitizedTicketPreviewData,
  StructuredDiagnosticSignature,
} from "../../lib/validations/harness-telemetry";
import type { SubmitTicketReceipt } from "./hooks/useHarnessTelemetry";
import "./plugins.css";

const HEADER_ICON_SIZE = 14;
const CLOSE_ICON_SIZE = 12;
const DRAWER_Z_INDEX = 9990;
const BACKDROP_Z_INDEX = DRAWER_Z_INDEX - 1;

const DRAWER_STYLE: React.CSSProperties = {
  position: "fixed",
  top: 0,
  right: 0,
  bottom: 0,
  width: "420px",
  maxWidth: "100vw",
  backgroundColor: "var(--bg-surface)",
  borderLeft: "1px solid var(--border-subtle)",
  boxShadow: "var(--shadow-lg)",
  zIndex: DRAWER_Z_INDEX,
  display: "flex",
  flexDirection: "column",
  fontFamily: "var(--font-sans)",
};

function buildSignatureRows(
  signature: StructuredDiagnosticSignature,
  formatNumber: (v: number) => string,
  t: (k: string, f: string) => string
) {
  return [
    { label: t("harnessTelemetry.sigStage", "Stage"), value: signature.stage },
    { label: t("harnessTelemetry.sigDecisionTier", "Decision Tier"), value: signature.decisionTier },
    { label: t("harnessTelemetry.sigModelBucket", "Model Family"), value: signature.modelFamilyBucket },
    {
      label: t("harnessTelemetry.sigOfficialPlugins", "Official Plugins"),
      value: signature.officialPlugins.length > 0 ? signature.officialPlugins.join(", ") : "none",
    },
    {
      label: t("harnessTelemetry.sigCustomPrivate", "Custom Private Count"),
      value: formatNumber(signature.customPrivateCount),
    },
    {
      label: t("harnessTelemetry.sigMissingHandler", "Missing Handler"),
      value: signature.missingHandlerKind ?? "none",
    },
    { label: t("harnessTelemetry.sigQcRule", "QC Rule Failed"), value: signature.qcRuleFailed ?? "none" },
  ];
}

const SignaturePreviewGrid: React.FC<{ signature: StructuredDiagnosticSignature }> = ({ signature }) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatter();
  const rows = buildSignatureRows(signature, formatNumber, t);
  return (
    <div className="plugin-eco-card" data-testid="sanitized-signature-preview">
      <div className="plugin-eco-slug">{t("harnessTelemetry.signatureHeading", "Structured Diagnostic Signature")}</div>
      {rows.map((item) => (
        <div key={item.label} className="plugin-eco-card-row">
          <span className="plugin-eco-meta">{item.label}</span>
          <span className="plugin-eco-slug">{item.value}</span>
        </div>
      ))}
    </div>
  );
};

const TicketSubmitBanner: React.FC<{ result: SubmitTicketReceipt }> = ({ result }) => {
  const { t } = useTranslation();
  if (result.queued) {
    return (
      <div className="plugin-eco-badge plugin-eco-badge-active" data-testid="sanitized-ticket-submit-receipt">
        {t("harnessTelemetry.ticketQueuedMsg", "Sanitized ticket queued")}: {result.ticketId}
      </div>
    );
  }
  return (
    <div className="plugin-eco-error-box" role="alert" data-testid="sanitized-ticket-submit-blocked">
      <span>
        {result.blockedReason || t("harnessTelemetry.ticketBlockedMsg", "Submission blocked until Opt-In is enabled.")}
      </span>
    </div>
  );
};

const TicketNoteScrubBar: React.FC<{
  noteDraft: string;
  previewLoading: boolean;
  onNoteChange: (val: string) => void;
  onRescrub: () => void;
}> = ({ noteDraft, previewLoading, onNoteChange, onRescrub }) => {
  const { t } = useTranslation();
  return (
    <>
      <label className="plugin-eco-meta" htmlFor="sanitized-ticket-note-input">
        {t("harnessTelemetry.noteInputLabel", "Optional context note (scrubbed by server before review)")}
      </label>
      <div className="plugin-eco-inline-bar">
        <input
          id="sanitized-ticket-note-input"
          type="text"
          className="plugin-eco-rationale-input"
          data-testid="sanitized-ticket-note-input"
          value={noteDraft}
          onChange={(e) => onNoteChange(e.target.value)}
          placeholder={t("harnessTelemetry.noteInputPlaceholder", "Describe the issue without secrets...")}
        />
        <button
          type="button"
          className="plugin-eco-btn"
          data-testid="sanitized-ticket-rescrub-btn"
          disabled={previewLoading}
          onClick={onRescrub}
        >
          {t("harnessTelemetry.rescrubBtn", "Refresh Scrub Preview")}
        </button>
      </div>
    </>
  );
};

const SanitizedTicketConfirmFooter: React.FC<{
  confirmed: boolean;
  submitting: boolean;
  submitResult: SubmitTicketReceipt | null;
  onConfirmedChange: (val: boolean) => void;
  onSubmit: () => void;
}> = ({ confirmed, submitting, submitResult, onConfirmedChange, onSubmit }) => {
  const { t } = useTranslation();
  return (
    <>
      <label className="plugin-eco-check-label" style={{ fontSize: "11px", color: "var(--text-primary)" }}>
        <input
          type="checkbox"
          data-testid="sanitized-ticket-confirm-checkbox"
          checked={confirmed}
          onChange={(e) => onConfirmedChange(e.target.checked)}
        />
        <span>{t("harnessTelemetry.confirmCheckboxLabel", "I reviewed the 100% scrubbed payload above and confirm Opt-In submission.")}</span>
      </label>
      {submitResult && <TicketSubmitBanner result={submitResult} />}
      <button
        type="button"
        className="plugin-eco-btn plugin-eco-btn-primary"
        data-testid="sanitized-ticket-submit-btn"
        disabled={!confirmed || submitting}
        onClick={onSubmit}
      >
        {submitting
          ? t("harnessTelemetry.submittingTicketBtn", "Submitting...")
          : t("harnessTelemetry.submitTicketBtn", "Confirm Opt-In & Submit Ticket")}
      </button>
    </>
  );
};

const SanitizedTicketPreviewBody: React.FC<{
  preview: SanitizedTicketPreviewData;
  noteDraft: string;
  confirmed: boolean;
  submitting: boolean;
  previewLoading: boolean;
  submitResult: SubmitTicketReceipt | null;
  onNoteChange: (val: string) => void;
  onRescrub: () => void;
  onConfirmedChange: (val: boolean) => void;
  onSubmit: () => void;
}> = (props) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatter();
  const optInClass = props.preview.telemetryOptInEnabled
    ? "plugin-eco-badge plugin-eco-badge-active"
    : "plugin-eco-badge plugin-eco-badge-warning";
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
      <div className="plugin-eco-actions">
        <span className="plugin-eco-badge" data-testid="sanitized-redaction-count">
          {t("harnessTelemetry.redactionCountLabel", "Redacted PII tokens")}: {formatNumber(props.preview.redactionCount)}
        </span>
        <span className={optInClass} data-testid="sanitized-optin-status">
          {props.preview.telemetryOptInEnabled
            ? t("harnessTelemetry.optInEnabled", "Cloud Opt-In: ON")
            : t("harnessTelemetry.optInDisabled", "Cloud Opt-In: OFF (Local-Only)")}
        </span>
      </div>
      <SignaturePreviewGrid signature={props.preview.signature} />
      <TicketNoteScrubBar
        noteDraft={props.noteDraft}
        previewLoading={props.previewLoading}
        onNoteChange={props.onNoteChange}
        onRescrub={props.onRescrub}
      />
      <div className="plugin-eco-meta">{t("harnessTelemetry.scrubbedNoteHeading", "100% Scrubbed Payload Preview")}</div>
      <pre className="plugin-eco-markdown-preview" data-testid="sanitized-scrubbed-note">
        {props.preview.scrubbedNote}
      </pre>
      <SanitizedTicketConfirmFooter
        confirmed={props.confirmed}
        submitting={props.submitting}
        submitResult={props.submitResult}
        onConfirmedChange={props.onConfirmedChange}
        onSubmit={props.onSubmit}
      />
    </div>
  );
};

const SanitizedDrawerHeader: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t } = useTranslation();
  return (
    <div className="plugin-eco-header" style={{ padding: "14px 16px", borderBottom: "1px solid var(--border-subtle)" }}>
      <div className="plugin-eco-title-group">
        <BrandIcon name="shield-check" size={HEADER_ICON_SIZE} color="var(--action-primary)" />
        <h3 className="plugin-eco-title">{t("harnessTelemetry.drawerTitle", "Sanitized Diagnostic Ticket Preview")}</h3>
      </div>
      <button type="button" className="plugin-eco-btn" data-testid="sanitized-drawer-close-btn" aria-label={t("common.close", "Close")} onClick={onClose}>
        <BrandIcon name="close" size={CLOSE_ICON_SIZE} color="currentColor" />
      </button>
    </div>
  );
};

export interface SanitizedTicketPreviewDrawerProps {
  isOpen: boolean;
  preview: SanitizedTicketPreviewData | null;
  loading: boolean;
  error: string | null;
  noteDraft: string;
  confirmed: boolean;
  submitting: boolean;
  submitResult: SubmitTicketReceipt | null;
  onClose: () => void;
  onNoteChange: (val: string) => void;
  onRescrub: () => void;
  onConfirmedChange: (val: boolean) => void;
  onSubmit: () => void;
}

export const SanitizedTicketPreviewDrawer: React.FC<SanitizedTicketPreviewDrawerProps> = (props) => {
  const { t } = useTranslation();
  if (!props.isOpen) return null;
  return (
    <>
      <div
        role="presentation"
        onClick={props.onClose}
        style={{ position: "fixed", inset: 0, backgroundColor: "var(--bg-overlay)", zIndex: BACKDROP_Z_INDEX }}
      />
      <aside role="dialog" aria-modal="true" aria-label={t("harnessTelemetry.drawerTitle", "Sanitized Diagnostic Ticket Preview")} data-pattern="RightDrawer-5.25" data-testid="sanitized-ticket-preview-drawer" style={DRAWER_STYLE}>
        <SanitizedDrawerHeader onClose={props.onClose} />
        <div style={{ flex: 1, overflowY: "auto", padding: "14px 16px", display: "flex", flexDirection: "column", gap: "10px" }}>
          <div className="plugin-eco-state-box" data-testid="sanitized-drawer-privacy-notice">
            {t("harnessTelemetry.localOnlyNotice", "Local telemetry never leaves this device unless Opt-In is enabled and you confirm a scrubbed payload.")}
          </div>
          {props.loading && !props.preview && (
            <div className="plugin-eco-state-box" data-testid="sanitized-drawer-loading">
              {t("harnessTelemetry.loadingPreview", "Scrubbing diagnostic preview...")}
            </div>
          )}
          {props.error && (
            <div className="plugin-eco-error-box" role="alert" data-testid="sanitized-drawer-error">
              <span>{props.error}</span>
            </div>
          )}
          {props.preview && <SanitizedTicketPreviewBody {...props} preview={props.preview} previewLoading={props.loading} />}
        </div>
      </aside>
    </>
  );
};
