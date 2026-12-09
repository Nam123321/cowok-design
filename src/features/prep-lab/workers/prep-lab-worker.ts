// @story 17.5
// @implements AC-01, AC-04 (Dedicated Web Worker entrypoint — never attaches global listeners on window)
import { processPrepLabPixels, type PrepWorkerRequest, type PrepWorkerResponse } from "./prep-lab-processor";

export type { PrepWorkerRequest, PrepWorkerResponse };
export { processPrepLabPixels };

export const PREP_LAB_WORKER_READY_KIND = "prep_lab_worker_ready";

const workerScopeCtor = (globalThis as { WorkerGlobalScope?: new (...args: never[]) => unknown }).WorkerGlobalScope;
const isDedicatedWorkerScope =
  typeof window === "undefined" &&
  typeof workerScopeCtor === "function" &&
  typeof self !== "undefined" &&
  self instanceof workerScopeCtor;

if (isDedicatedWorkerScope && typeof self.addEventListener === "function") {
  const postToHost = (msg: PrepWorkerResponse | { kind: string }, transfer?: Transferable[]) => {
    (self as unknown as { postMessage: (m: unknown, t?: Transferable[]) => void }).postMessage(msg, transfer);
  };

  self.addEventListener("message", (event: MessageEvent<PrepWorkerRequest>) => {
    try {
      const result = processPrepLabPixels(event.data);
      postToHost(result, [result.pixels.buffer]);
    } catch (err) {
      const fallbackPixels = new Uint8ClampedArray(event.data?.pixels ?? []);
      postToHost(
        {
          requestId: event.data?.requestId ?? "error",
          mode: event.data?.mode ?? "media_focal_crop",
          width: event.data?.width ?? 0,
          height: event.data?.height ?? 0,
          pixels: fallbackPixels,
          error: err instanceof Error ? err.message : "Prep Lab worker processing failed",
        },
        [fallbackPixels.buffer]
      );
    }
  });

  postToHost({ kind: PREP_LAB_WORKER_READY_KIND });
}
