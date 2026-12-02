// @story 04.2, 04.5, 11.1, 16.2
// @implements Full-Width Provider Quota Row with Multi-Group AGY/Codex Bars, Official Dashboard Links & Single-Line Account Controls
import React from "react";
import { LlmProviderLogo } from "@/components/ui/LlmProviderLogo";
import { useFormatter } from "@/hooks/useFormatter";
import { useTranslation } from "@/hooks/useTranslation";
import type { ByokProviderCooldown } from "@/lib/validations/bot-fleet";
import type { ByosAccountDto } from "@/lib/validations/decision";
import type {
  ProviderUsageDto,
  QuotaGroupBucketDto,
  QuotaWindowDto,
} from "@/lib/validations/workbench-settings";
import { ByosAccountActionRow } from "./ByosAccountActionRow";

const CARD_LOGO_SIZE = 16;
const STATUS_DOT_SIZE = 6;
const WEIGHT_SEMIBOLD = 600;
const WEIGHT_MEDIUM = 500;
const DANGER_THRESHOLD_PCT = 90;
const WARNING_THRESHOLD_PCT = 70;
const MAX_PCT = 100;
const BAR_MIN_COL_PX = 210;

const PROVIDER_TITLES: Readonly<Record<string, string>> = {
  claude: "Claude Code",
  agy: "Google Antigravity",
  codex: "OpenAI Codex",
  "github-copilot": "GitHub Copilot",
  opencode: "OpenCode",
  ollama: "Ollama",
};

export function normalizeQuotaToByosPid(rawId: string): string {
  const s = rawId.trim().toLowerCase();
  if (s === "copilot" || s === "github-copilot" || s === "gh-copilot") return "github-copilot";
  if (s === "claude-code" || s === "anthropic") return "claude";
  if (s === "google-antigravity" || s === "antigravity") return "agy";
  if (s === "openai-codex") return "codex";
  return s;
}

function formatQuotaProviderTitle(rawName: string, normId: string): string {
  return PROVIDER_TITLES[normId] ?? (rawName.replace(/\s+CLI$/i, "").trim() || rawName);
}

function resolveQuotaLaneBadge(isByok: boolean, complianceLane?: string | null): string {
  if (isByok) return "BYOK";
  if (complianceLane === "local_runtime") return "Local";
  return "BYOS";
}

function barFillColor(usedPercent: number): string {
  if (usedPercent >= DANGER_THRESHOLD_PCT) return "var(--state-danger)";
  if (usedPercent >= WARNING_THRESHOLD_PCT) return "var(--state-warning)";
  return "var(--state-success)";
}

const QuotaBarCell: React.FC<{ label: string; window: QuotaWindowDto }> = ({ label, window }) => {
  const { t, locale } = useTranslation();
  const { formatDate, formatTime } = useFormatter({ locale });
  const used = Math.min(MAX_PCT, Math.max(0, Math.round(window.usedPercent ?? 0)));
  const left = Math.min(MAX_PCT, Math.max(0, Math.round(window.remainingPercent ?? MAX_PCT - used)));
  const atLimit = used >= MAX_PCT && !window.resetPassed;
  const resetStr = window.resetsAtEpochMs ? `${formatDate(window.resetsAtEpochMs)} ${formatTime(window.resetsAtEpochMs)}`.trim() : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "10.5px", gap: "8px" }}>
        <span style={{ color: "var(--text-secondary)", fontWeight: WEIGHT_MEDIUM }}>{label}</span>
        <span style={{ color: atLimit ? "var(--state-warning)" : "var(--text-primary)", fontWeight: WEIGHT_SEMIBOLD }}>
          {atLimit ? t("quota.atLimit", "Đã chạm hạn mức") : `${left}% ${t("quota.percentLeft", "còn lại")}`}
          {resetStr ? ` · ${resetStr}` : ""}
        </span>
      </div>
      <div style={{ height: "4px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-subtle)", overflow: "hidden" }}>
        <div style={{ height: "100%", width: `${atLimit ? MAX_PCT : used}%`, backgroundColor: barFillColor(atLimit ? MAX_PCT : used), transition: "width var(--duration-fast)" }} />
      </div>
    </div>
  );
};

function bucketWindowLabel(windowType: QuotaGroupBucketDto["windowType"], t: (k: string, fb: string) => string): string {
  if (windowType === "FIVE_HOUR") return t("quota.fiveHourWindow", "5 giờ");
  if (windowType === "WEEKLY") return t("quota.weeklyWindow", "Tuần");
  return t("quota.monthlyWindow", "Tháng");
}

function toQuotaWindowDto(b: QuotaGroupBucketDto): QuotaWindowDto {
  return {
    available: true,
    usedPercent: b.usedPercent,
    remainingPercent: b.remainingPercent,
    resetsAt: b.resetsAt ?? null,
    resetsAtEpochMs: b.resetsAtEpochMs ?? null,
    windowMinutes: null,
    resetPassed: Boolean(b.resetPassed),
  };
}

const QuotaGroupsGrid: React.FC<{ groups: readonly QuotaGroupBucketDto[] }> = ({ groups }) => {
  const { t } = useTranslation();
  const ordered = new Map<string, QuotaGroupBucketDto[]>();
  for (const b of groups) {
    const arr = ordered.get(b.groupName) ?? [];
    arr.push(b);
    ordered.set(b.groupName, arr);
  }
  return (
    <div data-testid="quota-groups-grid" style={{ padding: "0 12px 10px", display: "flex", flexDirection: "column", gap: "8px" }}>
      {Array.from(ordered.entries()).map(([groupName, buckets]) => (
        <div key={groupName} style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
          <div style={{ fontSize: "10px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-muted)" }}>{groupName}</div>
          <div style={{ display: "grid", gridTemplateColumns: `repeat(auto-fit, minmax(${BAR_MIN_COL_PX}px, 1fr))`, gap: "12px" }}>
            {buckets.map((b) => (
              <QuotaBarCell key={b.id} label={bucketWindowLabel(b.windowType, t)} window={toQuotaWindowDto(b)} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
};

const ProviderHeaderRightSummary: React.FC<{
  prov: ProviderUsageDto;
  normId: string;
  isByok: boolean;
  hasQuotaBars: boolean;
  cooldown?: ByokProviderCooldown;
}> = ({ prov, normId, isByok, hasQuotaBars, cooldown }) => {
  const { t } = useTranslation();
  if (isByok) {
    const label = cooldown?.inCooldown
      ? `${t("quota.cooldownActive", "Tạm nghỉ 429")}: ${cooldown.retryAfterSecs}s`
      : t("quota.byokReadyStatus", "Sẵn sàng · 0 cooldown 429");
    return (
      <span style={{ fontSize: "10.5px", fontWeight: WEIGHT_MEDIUM, color: cooldown?.inCooldown ? "var(--state-warning)" : "var(--state-success)" }}>
        {label} · {(prov.models ?? []).length} models
      </span>
    );
  }
  if (prov.complianceLane === "local_runtime") {
    return (
      <span style={{ fontSize: "10.5px", fontWeight: WEIGHT_MEDIUM, color: "var(--state-success)" }}>
        {t("quota.unlimitedLocal", "Cục bộ · Không giới hạn")}
      </span>
    );
  }
  if (prov.quotaStatus === "LOADING") {
    return (
      <span data-testid={`quota-loading-badge-${normId}`} style={{ fontSize: "10px", color: "var(--text-muted)" }}>
        {t("quota.syncingLiveQuota", "Đang đồng bộ hạn mức...")}
      </span>
    );
  }
  if (hasQuotaBars) {
    return null;
  }
  const passiveNote = prov.quotaStatus === "UNAVAILABLE" && prov.note
    ? prov.note
    : t("quota.providerManagedQuota", "Hạn mức theo nhà cung cấp");
  return <span style={{ fontSize: "10px", color: "var(--text-muted)" }}>{passiveNote}</span>;
};

const FallbackDetectedAccountSubRow: React.FC<{ prov: ProviderUsageDto; title: string }> = ({ prov, title }) => {
  const { t } = useTranslation();
  const displayAccount = prov.accountLabel || title;
  return (
    <div data-testid={`quota-fallback-row-${prov.id}`} style={{ padding: "7px 12px", display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
      <span aria-hidden="true" style={{ width: `${STATUS_DOT_SIZE}px`, height: `${STATUS_DOT_SIZE}px`, borderRadius: "var(--radius-pill)", backgroundColor: "var(--state-success)", flexShrink: 0 }} />
      <span style={{ fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{displayAccount}</span>
      <span style={{ fontSize: "9.5px", fontWeight: WEIGHT_MEDIUM, padding: "1px 6px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--state-success-soft)", color: "var(--state-success)" }}>{t("byos.connectedStatusBadge", "Đã kết nối")}</span>
      <span style={{ fontSize: "9.5px", fontWeight: WEIGHT_SEMIBOLD, padding: "1px 6px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-selected)", color: "var(--action-primary)", border: "1px solid var(--border-subtle)" }}>{t("byos.activeShortBadge", "Active")}</span>
    </div>
  );
};

const QuotaCardAccountsFooter: React.FC<{
  prov: ProviderUsageDto;
  title: string;
  matchedAccounts: ByosAccountDto[];
  busyAccountId: string | null;
  onSwitch?: (acc: ByosAccountDto) => void;
  onRename?: (accountId: string, label: string) => void;
  onDisconnect?: (accountId: string) => void;
}> = ({ prov, title, matchedAccounts, busyAccountId, onSwitch, onRename, onDisconnect }) => (
  <div style={{ borderTop: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-subtle)" }}>
    {matchedAccounts.length > 0 ? matchedAccounts.map((acc, idx) => (
      <div key={acc.id} style={{ borderTop: idx > 0 ? "1px solid var(--border-subtle)" : "none" }}>
        <ByosAccountActionRow account={acc} sameProviderCount={matchedAccounts.length} variant="inline" busy={busyAccountId === acc.id} testIdPrefix="quota-account" onSwitch={onSwitch} onRename={onRename} onDisconnect={onDisconnect} />
      </div>
    )) : <FallbackDetectedAccountSubRow prov={prov} title={title} />}
  </div>
);

export const ProviderQuotaCard: React.FC<{
  prov: ProviderUsageDto;
  cooldown?: ByokProviderCooldown;
  matchedAccounts: ByosAccountDto[];
  busyAccountId: string | null;
  onSwitch?: (acc: ByosAccountDto) => void;
  onRename?: (accountId: string, label: string) => void;
  onDisconnect?: (accountId: string) => void;
}> = ({ prov, cooldown, matchedAccounts, busyAccountId, onSwitch, onRename, onDisconnect }) => {
  const { t } = useTranslation();
  const normId = normalizeQuotaToByosPid(prov.id);
  const title = formatQuotaProviderTitle(prov.name, normId);
  const isByok = prov.id.startsWith("byok-") || prov.complianceLane === "byok_api";
  const quotaGroups = prov.quotaGroups ?? [];
  const hasGroupedBuckets = quotaGroups.length > 0;
  const hasFlatWindows = !hasGroupedBuckets && Boolean(prov.fiveHour?.available || prov.weekly?.available);
  const badgeText = resolveQuotaLaneBadge(isByok, prov.complianceLane);

  return (
    <div data-testid={`settings-quota-card-${prov.id}`} style={{ borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)", overflow: "hidden" }}>
      <div style={{ padding: "9px 12px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", flexWrap: "wrap" }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "7px", minWidth: 0 }}>
          <LlmProviderLogo provider={normId} size={CARD_LOGO_SIZE} showFrame />
          <span style={{ fontSize: "12px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{title}</span>
          <span style={{ fontSize: "9.5px", fontWeight: WEIGHT_SEMIBOLD, padding: "1px 6px", borderRadius: "var(--radius-pill)", backgroundColor: isByok ? "var(--state-success-soft)" : "var(--bg-subtle)", color: isByok ? "var(--state-success)" : "var(--text-secondary)", border: "1px solid var(--border-subtle)" }}>{badgeText}</span>
          {prov.plan && <span style={{ fontSize: "10px", color: "var(--text-muted)" }}>{prov.plan}</span>}
        </div>
        <ProviderHeaderRightSummary prov={prov} normId={normId} isByok={isByok} hasQuotaBars={hasGroupedBuckets || hasFlatWindows} cooldown={cooldown} />
      </div>

      {hasGroupedBuckets && <QuotaGroupsGrid groups={quotaGroups} />}
      {hasFlatWindows && (
        <div style={{ padding: "0 12px 10px", display: "grid", gridTemplateColumns: `repeat(auto-fit, minmax(${BAR_MIN_COL_PX}px, 1fr))`, gap: "12px" }}>
          {prov.fiveHour?.available && <QuotaBarCell label={t("quota.fiveHourWindow", "5 giờ")} window={prov.fiveHour} />}
          {prov.weekly?.available && <QuotaBarCell label={t("quota.weeklyWindow", "Tuần")} window={prov.weekly} />}
        </div>
      )}

      {!isByok && (
        <QuotaCardAccountsFooter prov={prov} title={title} matchedAccounts={matchedAccounts} busyAccountId={busyAccountId} onSwitch={onSwitch} onRename={onRename} onDisconnect={onDisconnect} />
      )}
    </div>
  );
};
