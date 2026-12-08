export const BROADCAST_SYNC_THRESHOLD_SECONDS = 8;

export function resolvePlaybackPosition({ status, itemId, previousStatus, previousItemId, previousTime, requestedTime }) {
  const requested = Number.isFinite(Number(requestedTime)) && Number(requestedTime) >= 0
    ? Math.min(Number(requestedTime), 86_400)
    : (itemId === previousItemId ? Number(previousTime) || 0 : 0);
  if (status === "playing" && previousStatus === "playing" && itemId === previousItemId) {
    return Math.max(Number(previousTime) || 0, requested);
  }
  return requested;
}

export function getBroadcastSeekTarget(localTime, sharedTime, threshold = BROADCAST_SYNC_THRESHOLD_SECONDS) {
  const local = Number(localTime);
  const shared = Number(sharedTime);
  if (!Number.isFinite(local) || !Number.isFinite(shared) || shared - local <= threshold) return null;
  return shared;
}
