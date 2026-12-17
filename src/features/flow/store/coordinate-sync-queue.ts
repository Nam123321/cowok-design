// @story 04.1
// @implements AC-06, AC-08
import { apiFlowWorkbench, FlowApiError } from "../../../api/flow-workbench";
import type { WorkbenchNode } from "./flow-workbench-types";

const DEFAULT_DEBOUNCE_MS = 120;
const HTTP_CONFLICT_STATUS = 409;

export interface CoordinateSyncTarget {
  projectId: string;
  sessionId?: string;
  activePortalKey?: string;
  isDeploying: () => boolean;
  isPersistedNode: (nodeId: string) => boolean;
  getNodeLayoutVersion: (nodeId: string) => number;
  onLayoutSynced: (updates: Array<{ nodeId: string; layoutVersion: number }>, graphLayoutVersion?: number) => void;
  onStaleLayoutResync: () => Promise<void>;
}

interface CoordEntry {
  nodeId: string;
  posX: number;
  posY: number;
}

async function handleCoordSyncError(opts: {
  err: unknown;
  isCurrent: () => boolean;
  target: CoordinateSyncTarget;
  entries: CoordEntry[];
  onTransientError?: () => void;
}): Promise<"resynced" | "noop"> {
  if (!opts.isCurrent()) return "noop";
  if (opts.err instanceof FlowApiError && opts.err.status === HTTP_CONFLICT_STATUS) {
    try {
      await opts.target.onStaleLayoutResync();
      return "resynced";
    } catch {
      return "noop";
    }
  }
  opts.onTransientError?.();
  return "noop";
}

async function dispatchBatchCoords(opts: {
  target: CoordinateSyncTarget;
  entries: CoordEntry[];
  writePortalKey: string | undefined;
  isCurrent: () => boolean;
}): Promise<"synced"> {
  const { target, entries, writePortalKey, isCurrent } = opts;
  const cleanSid = target.sessionId?.trim();
  const res = await apiFlowWorkbench.batchUpdateNodePositions(target.projectId, {
    ...(writePortalKey ? { portalKey: writePortalKey } : {}),
    ...(cleanSid ? { sessionId: cleanSid } : {}),
    positions: entries.map((e) => ({
      nodeId: e.nodeId,
      posX: e.posX,
      posY: e.posY,
      expectedLayoutVersion: target.getNodeLayoutVersion(e.nodeId),
    })),
  });
  if (isCurrent()) {
    target.onLayoutSynced(res.nodes.map((n) => ({ nodeId: n.id, layoutVersion: n.layoutVersion })), res.layoutVersion);
  }
  return "synced";
}

async function dispatchSingleOrBatchCoords(opts: {
  target: CoordinateSyncTarget;
  entries: CoordEntry[];
  writePortalKey: string | undefined;
  isCurrent: () => boolean;
}): Promise<void> {
  if (opts.entries.length === 1) {
    const first = opts.entries[0];
    const updated = await apiFlowWorkbench.updateNode(opts.target.projectId, first.nodeId, {
      posX: first.posX,
      posY: first.posY,
      expectedLayoutVersion: opts.target.getNodeLayoutVersion(first.nodeId),
    });
    if (opts.isCurrent()) {
      opts.target.onLayoutSynced([{ nodeId: first.nodeId, layoutVersion: updated.layoutVersion }]);
    }
    return;
  }
  await dispatchBatchCoords(opts);
}

export class CoordinateSyncQueue {
  private pending = new Map<string, { posX: number; posY: number }>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inflight = false;
  private inflightPromise: Promise<void> | null = null;
  private generation = 0;
  private readonly debounceMs: number;

  constructor(debounceMs = DEFAULT_DEBOUNCE_MS) {
    this.debounceMs = debounceMs;
  }

  public cancelPending(): void {
    this.generation += 1;
    this.pending.clear();
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  public enqueueMove(
    target: CoordinateSyncTarget,
    nodeId: string,
    posX: number,
    posY: number
  ): "ephemeral_local_only" | "queued_persisted" {
    if (target.activePortalKey === "all" || !target.isPersistedNode(nodeId)) {
      return "ephemeral_local_only";
    }
    this.pending.set(nodeId, { posX, posY });
    this.scheduleFlush(target);
    return "queued_persisted";
  }

  private isScopeCurrent(capturedGen: number, capturedPortal: string | undefined, target: CoordinateSyncTarget): boolean {
    return capturedGen === this.generation && target.activePortalKey === capturedPortal;
  }

  private requeueEntries(entries: CoordEntry[]): void {
    for (const item of entries) {
      if (!this.pending.has(item.nodeId)) this.pending.set(item.nodeId, { posX: item.posX, posY: item.posY });
    }
  }

  public async flushBatchNow(
    target: CoordinateSyncTarget,
    nodes: WorkbenchNode[]
  ): Promise<"noop" | "synced" | "resynced"> {
    if (target.activePortalKey === "all") return "noop";
    const capturedGen = this.generation;
    const capturedPortal = target.activePortalKey;
    while (this.inflightPromise) await this.inflightPromise.catch(() => undefined);
    if (!this.isScopeCurrent(capturedGen, capturedPortal, target)) return "noop";
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const entries = nodes.filter((n) => target.isPersistedNode(n.id)).map((n) => ({ nodeId: n.id, posX: n.posX, posY: n.posY }));
    if (entries.length === 0 || !target.projectId) return "noop";
    const writePortalKey = capturedPortal && capturedPortal !== "all" ? capturedPortal : undefined;
    for (const e of entries) this.pending.delete(e.nodeId);
    const isCurrent = () => this.isScopeCurrent(capturedGen, capturedPortal, target);
    let outcome: "noop" | "synced" | "resynced" = "noop";
    this.inflight = true;
    const p = dispatchBatchCoords({ target, entries, writePortalKey, isCurrent })
      .then(() => { if (isCurrent()) outcome = "synced"; })
      .catch(async (err) => {
        outcome = await handleCoordSyncError({ err, isCurrent, target, entries, onTransientError: () => this.requeueEntries(entries) });
      })
      .finally(() => {
        this.inflight = false;
        if (this.inflightPromise === p) this.inflightPromise = null;
      });
    this.inflightPromise = p;
    await p;
    return outcome;
  }

  private scheduleFlush(target: CoordinateSyncTarget): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.drainQueue(target); }, this.debounceMs);
  }

  public async drainQueue(target: CoordinateSyncTarget): Promise<void> {
    if (this.inflight || this.pending.size === 0 || !target.projectId || target.activePortalKey === "all") return;
    if (target.isDeploying()) { this.scheduleFlush(target); return; }
    this.inflight = true;
    const capturedGen = this.generation;
    const capturedPortal = target.activePortalKey;
    const writePortalKey = capturedPortal && capturedPortal !== "all" ? capturedPortal : undefined;
    const entries: CoordEntry[] = Array.from(this.pending.entries()).map(([nodeId, c]) => ({ nodeId, posX: c.posX, posY: c.posY }));
    this.pending.clear();
    const isCurrent = () => this.isScopeCurrent(capturedGen, capturedPortal, target);
    const p = dispatchSingleOrBatchCoords({ target, entries, writePortalKey, isCurrent })
      .catch(async (err) => { await handleCoordSyncError({ err, isCurrent, target, entries }); })
      .finally(() => {
        this.inflight = false;
        if (this.inflightPromise === p) this.inflightPromise = null;
        if (this.pending.size > 0 && isCurrent()) this.scheduleFlush(target);
      });
    this.inflightPromise = p;
    await p;
  }
}
