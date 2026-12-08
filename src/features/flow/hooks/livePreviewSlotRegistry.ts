// @story 17.8
// @implements AC-05, AC-06 (Single Active Live 3D Preview Slot Coordinator)
interface ActiveLiveSlot {
  id: string;
  ownerToken?: symbol;
  onDemote: () => void;
}

let activeLiveSlot: ActiveLiveSlot | null = null;

export function claimLivePreviewSlot(slotId: string, onDemote: () => void, ownerToken?: symbol): void {
  const isDifferentOwner =
    activeLiveSlot &&
    (activeLiveSlot.id !== slotId || (ownerToken && activeLiveSlot.ownerToken && activeLiveSlot.ownerToken !== ownerToken));
  if (isDifferentOwner && activeLiveSlot) {
    const prevDemote = activeLiveSlot.onDemote;
    activeLiveSlot = { id: slotId, ownerToken, onDemote };
    try {
      prevDemote();
    } catch {
      // Ignore demotion errors from unmounting screens
    }
    return;
  }
  activeLiveSlot = { id: slotId, ownerToken: ownerToken ?? activeLiveSlot?.ownerToken, onDemote };
}

export function releaseLivePreviewSlot(slotId: string, ownerToken?: symbol): void {
  if (!activeLiveSlot || activeLiveSlot.id !== slotId) return;
  if (ownerToken && activeLiveSlot.ownerToken && activeLiveSlot.ownerToken !== ownerToken) return;
  activeLiveSlot = null;
}

export function getActiveLivePreviewSlotId(): string | null {
  return activeLiveSlot?.id ?? null;
}
