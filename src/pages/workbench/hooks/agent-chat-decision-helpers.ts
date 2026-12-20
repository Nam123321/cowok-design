// @story 04.4, 16.2
// @implements Decision Engine configuration & lock update helpers
import type React from "react";
import { apiDecision } from "@/api/decision";
import type { DecisionConfigDto, DecisionModelId } from "@/lib/validations/decision";

export interface DecisionStateBridge {
  projectId?: string;
  configRef: React.MutableRefObject<DecisionConfigDto | null>;
  getLock: () => boolean;
  setConfig: (cfg: DecisionConfigDto | null) => void;
  setLock: (locked: boolean) => void;
  syncConfig: (cfg: DecisionConfigDto) => void;
  setChatVaultError: (msg: string | null) => void;
  t: (k: string, f: string) => string;
}

export function formatDecisionUpdateError(err: unknown, t: (k: string, f: string) => string): string {
  if (err instanceof Error && err.message.trim()) return err.message;
  return t(
    "settings.decisionUpdateFailed",
    "Không thể cập nhật cấu hình Decision Engine — đã hoàn tác về trạng thái trước."
  );
}

export function commitDecisionConfigUpdate(params: {
  decisionMode: DecisionConfigDto["decisionMode"];
  selectedDecisionModel: DecisionModelId;
  projectId?: string;
  onSuccess: (cfg: DecisionConfigDto) => void;
  onRollback: () => void;
  setChatVaultError: (msg: string | null) => void;
  t: (k: string, f: string) => string;
}): void {
  apiDecision
    .updateDecisionConfig({
      decisionMode: params.decisionMode,
      selectedDecisionModel: params.selectedDecisionModel,
      projectId: params.projectId,
    })
    .then((res) => {
      params.onSuccess(res.data);
      params.setChatVaultError(null);
    })
    .catch((err) => {
      params.onRollback();
      params.setChatVaultError(formatDecisionUpdateError(err, params.t));
    });
}

export function toggleDecisionLocalOnlyLock(bridge: DecisionStateBridge, next: boolean): void {
  const prevConfig = bridge.configRef.current;
  const prevLock = bridge.getLock();
  const nextMode = next ? "local_only" : "third_party_allowed";
  bridge.setLock(next);
  if (prevConfig) {
    const optimistic: DecisionConfigDto = { ...prevConfig, decisionMode: nextMode };
    bridge.configRef.current = optimistic;
    bridge.setConfig(optimistic);
  }
  commitDecisionConfigUpdate({
    decisionMode: nextMode,
    selectedDecisionModel: prevConfig?.selectedDecisionModel ?? "typesafe_jev",
    projectId: bridge.projectId,
    onSuccess: bridge.syncConfig,
    setChatVaultError: bridge.setChatVaultError,
    t: bridge.t,
    onRollback: () => {
      bridge.configRef.current = prevConfig;
      bridge.setConfig(prevConfig);
      bridge.setLock(prevLock);
    },
  });
}

export function changeDecisionModelSelection(bridge: DecisionStateBridge, model: DecisionModelId): void {
  const prevConfig = bridge.configRef.current;
  if (prevConfig) {
    const nextCfg: DecisionConfigDto = { ...prevConfig, selectedDecisionModel: model };
    bridge.configRef.current = nextCfg;
    bridge.setConfig(nextCfg);
  }
  commitDecisionConfigUpdate({
    decisionMode: prevConfig?.decisionMode ?? "local_only",
    selectedDecisionModel: model,
    projectId: bridge.projectId,
    onSuccess: bridge.syncConfig,
    setChatVaultError: bridge.setChatVaultError,
    t: bridge.t,
    onRollback: () => {
      bridge.configRef.current = prevConfig;
      bridge.setConfig(prevConfig);
    },
  });
}
