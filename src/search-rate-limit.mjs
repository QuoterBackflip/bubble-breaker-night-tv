export function createSearchRateLimiter({ maxStarts = 6, windowMs = 60_000, minIntervalMs = 2_000 } = {}) {
  let starts = [];
  return {
    allow(now = Date.now()) {
      starts = starts.filter(time => now - time < windowMs);
      if (starts.length >= maxStarts) return false;
      if (starts.length && now - starts.at(-1) < minIntervalMs) return false;
      starts.push(now);
      return true;
    }
  };
}
