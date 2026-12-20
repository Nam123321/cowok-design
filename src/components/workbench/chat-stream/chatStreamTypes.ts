// @story 04.4, 18.2
// @implements Shared ChatStream types, constants and bookmark style helper
import type React from "react";
import type { ReactTraceStep, SkillTraceSummary, VaultReceiptDto } from "@/lib/validations/chat-vault";

export interface SdiClarificationCardData {
  intentId: string;
  projectId: string;
  status: "clarifying" | "ready" | "executed";
  ambiguityScore: number;
  variants: Array<{ id: string; title: string; description: string }>;
  selectedVariantId?: string;
}

export interface ChatMessage {
  id: string;
  sender: "human" | "agent";
  text: string;
  timestamp: string;
  createdAtMs?: number;
  vaultReceipt?: VaultReceiptDto | null;
  sdiClarification?: SdiClarificationCardData;
  reactTrace?: ReactTraceStep[] | null;
  skillTrace?: SkillTraceSummary | null;
  durationMs?: number;
}

export const AVAILABLE_CHAT_MODELS: Array<{ id: string; label: string }> = [];

export const FORK_ICON_SIZE = 11;
export const DS_PILL_ICON_SIZE = 12;
export const TRACE_ICON_SIZE = 10;
export const ATTACHMENT_ICON_SIZE = 12;
export const WEIGHT_SEMIBOLD = 600;
export const COPY_TOAST_RESET_MS = 1500;
export const HUMAN_BUBBLE_MAX_HEIGHT_PX = 180;
export const HUMAN_BUBBLE_HEIGHT_SLACK_PX = 12;
export const HUMAN_BUBBLE_LONG_CHAR_LIMIT = 360;
export const HUMAN_BUBBLE_LONG_LINE_LIMIT = 7;

const DS_CTA_PATTERN =
  /design system|design-system|thư viện|phong cách|brand direction|cowok:\/\/design-craft\/catalogs\/design-systems/i;

export function shouldShowDesignSystemCta(msg: ChatMessage): boolean {
  if (msg.sender !== "agent" || msg.id === "msg-1") return false;
  return DS_CTA_PATTERN.test(msg.text);
}

export function buildMessageBookmarkStyle(
  isBookmarked: boolean,
  isHighlighted: boolean
): React.CSSProperties {
  if (isHighlighted) {
    return {
      backgroundColor: "var(--bg-selected)",
      borderRadius: "var(--radius-sm)",
      boxShadow: "inset 2px 0 0 var(--action-primary)",
      transition: "background-color 0.25s ease",
    };
  }
  if (isBookmarked) {
    return {
      borderRadius: "var(--radius-sm)",
      boxShadow: "inset 2px 0 0 var(--action-primary)",
    };
  }
  return {};
}
