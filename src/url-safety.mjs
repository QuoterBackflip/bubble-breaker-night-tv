const VIDEO_EXT_PATTERN = /\.(?:mp4|webm|ogv|ogg|m4v|mov)$/i;

export function isPrivateOrReservedHostname(hostname) {
  const host = String(hostname || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host === "ip6-localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "0.0.0.0" ||
    host === "::" ||
    host === "::1"
  ) {
    return true;
  }

  // IPv6 private / link-local ranges
  if (host.includes(":")) {
    const normalized = host.split("%")[0];
    if (
      normalized === "::1" ||
      normalized.startsWith("fe80:") ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      normalized.startsWith("::ffff:127.") ||
      normalized.startsWith("::ffff:10.") ||
      normalized.startsWith("::ffff:192.168.") ||
      normalized.startsWith("::ffff:169.254.")
    ) {
      return true;
    }
    return false;
  }

  // IPv4 literal check
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

export function isSafePublicHttpsVideoUrl(value, options = {}) {
  try {
    const url = new URL(String(value || "").trim());
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
    if (isPrivateOrReservedHostname(url.hostname)) return false;

    const { allowedHosts, requireVideoExtension = true } = options;
    if (typeof allowedHosts === "function") {
      if (!allowedHosts(url.hostname.toLowerCase(), url)) return false;
    } else if (Array.isArray(allowedHosts) && allowedHosts.length > 0) {
      const lower = url.hostname.toLowerCase();
      const matched = allowedHosts.some(entry => {
        const domain = String(entry || "").toLowerCase();
        return domain && (lower === domain || lower.endsWith(`.${domain}`));
      });
      if (!matched) return false;
    }

    if (requireVideoExtension && !VIDEO_EXT_PATTERN.test(url.pathname)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function isSafeHttpsOrigin(value) {
  try {
    const url = new URL(String(value || "").trim());
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
    if (isPrivateOrReservedHostname(url.hostname)) return false;
    if (!url.hostname.includes(".")) return false;
    return url.origin;
  } catch {
    return "";
  }
}

export function parsePeerTubeExtraInstances(raw = process.env.PEERTUBE_EXTRA_INSTANCES) {
  if (!raw) return [];
  const entries = Array.isArray(raw) ? raw : String(raw).split(/[\s,;]+/);
  return [...new Set(entries.map(isSafeHttpsOrigin).filter(Boolean))];
}
