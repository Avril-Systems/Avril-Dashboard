export function isCurrentDigitalOceanRefreshLease(
  stored: { refreshLockId?: string; refreshLockExpiresAt?: number },
  lockId: string,
  lockExpiresAt: number,
  now: number,
): boolean {
  return stored.refreshLockId === lockId &&
    stored.refreshLockExpiresAt === lockExpiresAt &&
    Number.isSafeInteger(lockExpiresAt) &&
    Number.isSafeInteger(now) &&
    lockExpiresAt > now;
}
