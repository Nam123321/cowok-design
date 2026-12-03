// @story 04.1, 04.2, 15.1
// @implements Wave 3B SQLite-backed Standalone & Pinned Session Persistence Helpers (V34)
import { apiWorkbenchPersistence } from "../../../api/workbench-persistence";
import type { StandaloneChatSessionDto } from "../../../lib/validations/workbench-persistence";
import type { ChatSession } from "../types";

export const PINNED_SESSION_IDS_KEY = "cowok.pinnedSessionIds";
export const STANDALONE_SESSIONS_KEY = "cowok.standaloneSessions.v1";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuidSessionId(id: string): boolean {
  return UUID_REGEX.test(id.trim());
}

export function mapStandaloneDtoToChatSession(
  dto: StandaloneChatSessionDto,
  formatTime: (ms: number) => string
): ChatSession {
  return {
    id: dto.id,
    title: dto.title,
    projectId: dto.sessionScope === "standalone" ? undefined : dto.projectId,
    entryKind: dto.entryKind === "presentation" ? "presentation" : "fe-dag",
    isPinned: dto.isPinned,
    updatedAt: formatTime(dto.updatedAt || Date.now()),
  };
}

export function clearLegacySessionLocalStorage(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STANDALONE_SESSIONS_KEY);
    window.localStorage.removeItem(PINNED_SESSION_IDS_KEY);
  } catch {
    // Ignore restricted storage sandbox errors
  }
}

export interface HydratedStandaloneResult {
  standaloneSessions: ChatSession[];
  pinnedById: Map<string, boolean>;
  daemonAvailable: boolean;
}

export async function loadStandaloneSessionsFromSqlite(
  formatTime: (ms: number) => string
): Promise<HydratedStandaloneResult> {
  try {
    const res = await apiWorkbenchPersistence.listStandaloneSessions();
    const pinnedById = new Map<string, boolean>();
    const standaloneSessions: ChatSession[] = [];
    for (const dto of res.sessions) {
      pinnedById.set(dto.id, dto.isPinned);
      if (dto.sessionScope === "standalone") {
        standaloneSessions.push(mapStandaloneDtoToChatSession(dto, formatTime));
      }
    }
    clearLegacySessionLocalStorage();
    return { standaloneSessions, pinnedById, daemonAvailable: true };
  } catch {
    // Gracefully degrade when daemon is offline or partially mocked in unit tests
    return { standaloneSessions: [], pinnedById: new Map(), daemonAvailable: false };
  }
}
