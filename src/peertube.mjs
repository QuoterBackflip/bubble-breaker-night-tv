import { assessSafeStreamMetadata } from "./safe-stream-filter.mjs";
import { isNonCommercialLicense } from "./license-policy.mjs";
import { parsePeerTubeExtraInstances } from "./url-safety.mjs";

// Verified CC-friendly PeerTube instances checked live against their REST search API.
// All hosts serve direct MP4 streams under their own HTTPS origin and support licenceOneOf filtering.
export const PEERTUBE_INSTANCES = Object.freeze([
  "https://framatube.org",
  "https://tilvids.com",
  "https://peertube.tv",
  "https://diode.zone",
  "https://peertube.debian.social",
  "https://peertube.linuxrocks.online",
  "https://videos.trom.tf",
  "https://video.liberta.vip"
]);
const MIN_DURATION = 20 * 60;
const MAX_DURATION = 150 * 60;
const MAX_PAGES_PER_INSTANCE = 3;
const PAGE_SIZE = 10;
const MAX_DETAILS = 30;
const CC_LICENSES = new Map([[1, "CC BY"], [2, "CC BY-SA"], [3, "CC BY-ND"], [7, "CC0"], [8, "Free of known copyright restrictions (Uploaderangabe)"]]);

function plain(value, max = 1200) {
  return String(value ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

export function getPeerTubeInstances(options = {}) {
  const extra = parsePeerTubeExtraInstances(options.extraInstances ?? process.env.PEERTUBE_EXTRA_INSTANCES);
  return [...new Set([...PEERTUBE_INSTANCES, ...extra])];
}

function safeInstance(value, allowedInstances = getPeerTubeInstances()) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && allowedInstances.includes(url.origin) && !url.username && !url.password && !url.port
      ? url.origin : "";
  } catch { return ""; }
}

export function isSafePeerTubeMediaUrl(value, instance, options = {}) {
  try {
    const allowed = options.allowedInstances || getPeerTubeInstances(options);
    const base = safeInstance(instance, allowed);
    const url = new URL(value);
    const documentedWebVideo = /^\/static\/web-videos\/[A-Za-z0-9._-]+\.mp4$/i.test(url.pathname);
    const playlistVideo = /^\/static\/streaming-playlists\/(?:hls|web-videos)\/[0-9a-f-]{36}\/[A-Za-z0-9._-]+\.mp4$/i.test(url.pathname);
    return Boolean(base) && url.origin === base && url.protocol === "https:" && !url.username && !url.password && !url.port &&
      (documentedWebVideo || playlistVideo) && !url.search && !url.hash;
  } catch { return false; }
}

function licenseInfo(license) {
  const id = Number(license?.id);
  const name = plain(license?.label, 120) || (id === 9 ? "All Rights Reserved" : "Lizenz unbekannt");
  return { id: Number.isInteger(id) ? id : null, name: CC_LICENSES.get(id) || name, eligibleSignal: CC_LICENSES.has(id) };
}

function normalizeDetail(instance, video, detail, minDuration = MIN_DURATION, allowedInstances = getPeerTubeInstances()) {
  const durationSeconds = Number(video?.duration ?? detail?.duration);
  if (!Number.isFinite(durationSeconds) || durationSeconds < minDuration || durationSeconds > MAX_DURATION || video?.isLive) return null;
  const uuid = String(video?.uuid || detail?.uuid || "");
  if (!/^[0-9a-f-]{36}$/i.test(uuid)) return null;
  const files = (Array.isArray(detail?.files) ? detail.files : [])
    .filter(file => file?.hasVideo !== false)
    .map(file => file?.fileUrl || file?.fileDownloadUrl || "");
  const playlistFiles = (Array.isArray(detail?.streamingPlaylists) ? detail.streamingPlaylists : []).flatMap(playlist =>
    Array.isArray(playlist?.files) ? playlist.files.filter(file => file?.hasVideo !== false).map(file => file?.fileUrl || file?.fileDownloadUrl || "") : []);
  // Prefer standalone browser-compatible Web Video files. PeerTube's playlist
  // files are fragmented for its own streaming player, so they are a fallback.
  const directMediaUrl = [...files, ...playlistFiles].find(url => isSafePeerTubeMediaUrl(url, instance, { allowedInstances }));
  if (!directMediaUrl) return null;
  const title = plain(detail?.name || video?.name || "PeerTube-Video", 180);
  const description = plain(detail?.description || video?.description, 1400);
  const category = plain(detail?.category?.label || video?.category?.label, 100);
  const tags = [...new Set([...(Array.isArray(detail?.tags) ? detail.tags : []), ...(Array.isArray(video?.tags) ? video.tags : [])].map(tag => plain(tag, 80)).filter(Boolean))].slice(0, 20);
  const categories = [...new Set([category, ...tags].filter(Boolean))];
  const contentLabels = [video?.nsfw || detail?.nsfw ? "PeerTube als sensibel markiert" : ""].filter(Boolean);
  const license = licenseInfo(detail?.licence || video?.licence);
  if (isNonCommercialLicense({ licenseName: license.name, licenseId: `PeerTube:${license.id}` })) return null;
  const publishedAt = String(detail?.publishedAt || video?.publishedAt || "");
  const origin = safeInstance(instance, allowedInstances);
  const pageUrl = `${origin}/videos/watch/${encodeURIComponent(uuid)}`;
  const creator = plain(detail?.account?.displayName || detail?.account?.name || detail?.channel?.displayName || "", 240);
  const contentSafety = assessSafeStreamMetadata({ title, description, categories, contentLabels });
  return {
    provider: "peertube", pageId: `pt:${new URL(origin).hostname}:${uuid}`, peerTubeUuid: uuid, peerTubeInstance: origin,
    title, description, pageUrl, directMediaUrl, durationSeconds, mime: "video/mp4", technicallyEligible: true,
    licenseName: license.name, licenseId: license.id == null ? "" : `PeerTube:${license.id}`, noDerivatives: license.id === 3,
    licenseUrl: "", rightsSignalEligible: license.eligibleSignal, creator, attribution: creator ? `${creator} · ${title}` : title,
    categories, contentLabels, country: plain(detail?.channel?.host || new URL(origin).hostname, 100),
    language: plain(detail?.language?.label || video?.language?.label, 50), publishedAt,
    publishedDateKind: "Öffentliches Veröffentlichungsdatum laut PeerTube-API", contentSafety,
    blockedReason: license.eligibleSignal
      ? license.id === 3
        ? "PeerTube-Lizenzfeld ist eine Uploaderangabe. CC BY-ND: nur unverändert, mit Attribution und Lizenzlink weitergeben. Zusätzlich Urheberkette, Musik-/Drittrechte sowie Twitch- und Kick-Rechte prüfen."
        : "PeerTube-Lizenzfeld ist eine Uploaderangabe. Vor Freigabe konkrete Lizenz, Urheberkette, Musik-/Drittrechte sowie Twitch- und Kick-Rechte prüfen."
      : "Lizenz unbekannt oder nicht für die Suche geeignet. Kandidat bleibt gesperrt; konkrete Rechte müssen unabhängig belegt werden."
  };
}

async function getJson(url, fetchImpl) {
  const response = await fetchImpl(url, { headers: { Accept: "application/json", "User-Agent": "EgoPlaceboBubbleBreaker/0.5 (local media discovery)" }, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`PeerTube antwortete mit HTTP ${response.status}.`);
  return response.json();
}

export async function searchPeerTubeVideos(query, fetchImpl = fetch, options = {}) {
  const term = plain(query, 320);
  if (!term) throw new Error("Gib einen Suchbegriff ein.");
  const target = Math.max(1, Math.min(25, Math.floor(Number(options.limit) || 10)));
  const startPage = Math.max(1, Math.min(5, Math.floor(Number(options.page) || 1)));
  const maxPages = Math.max(1, Math.min(5, Math.floor(Number(options.pages) || MAX_PAGES_PER_INSTANCE)));
  const minDuration = Math.max(5 * 60, Math.min(MIN_DURATION, Math.floor(Number(options.minDurationSeconds) || MIN_DURATION)));
  const perInstanceTarget = Math.max(2, Math.ceil(target / 3));
  const records = new Map();
  const errors = [];
  const licensePasses = options.ccOnly === true ? [1, 2, 7, 8] : [1, 2, 7, 8, 3, null];
  const instances = getPeerTubeInstances(options);
  for (const instance of instances) {
    const discovered = new Map();
    // Query commercial-restream-friendly CC licences first (1=CC BY, 2=CC BY-SA,
    // 7=CC0, 8=PD) using both legacy `licence` and PeerTube v5+ `licenceOneOf`,
    // restricted to local videos so direct media URLs match the instance host.
    for (const licence of licensePasses) {
      let start = (startPage - 1) * PAGE_SIZE;
      for (let page = 0; page < maxPages; page += 1) {
        const url = new URL(`${instance}/api/v1/search/videos`);
        for (const [key, value] of Object.entries({ search: term, count: PAGE_SIZE, start, durationMin: minDuration, durationMax: MAX_DURATION, nsfw: "false", isLocal: "true", sort: "-publishedAt" })) url.searchParams.set(key, String(value));
        if (licence != null) {
          url.searchParams.set("licence", String(licence));
          url.searchParams.set("licenceOneOf", String(licence));
        }
        try {
          const result = await getJson(url, fetchImpl);
          const videos = Array.isArray(result?.data) ? result.data : [];
          for (const video of videos) if (video?.uuid && !video?.isLive) discovered.set(String(video.uuid), video);
          if (videos.length < PAGE_SIZE || start + videos.length >= Number(result?.total || 0)) break;
          start += videos.length;
        } catch (error) { errors.push(`${new URL(instance).hostname}: ${error.message}`); break; }
      }
      if (discovered.size >= perInstanceTarget) break;
    }
    let checked = 0;
    let instanceAdded = 0;
    for (const video of discovered.values()) {
      if (checked >= MAX_DETAILS || instanceAdded >= perInstanceTarget || records.size >= target) break;
      const duration = Number(video.duration);
      if (duration < minDuration || duration > MAX_DURATION) continue;
      checked += 1;
      try {
        const detail = await getJson(`${instance}/api/v1/videos/${encodeURIComponent(video.uuid)}`, fetchImpl);
        const record = normalizeDetail(instance, video, detail, minDuration, instances);
        if (record && !records.has(record.pageId)) {
          records.set(record.pageId, record);
          instanceAdded += 1;
        }
      } catch (error) { errors.push(`${new URL(instance).hostname}: ${error.message}`); }
    }
    if (records.size >= target) break;
  }
  const result = [...records.values()].slice(0, target);
  Object.defineProperty(result, "sourceErrors", { value: [...new Set(errors)], enumerable: false });
  return result;
}

export const peerTubeLimits = Object.freeze({ maxResults: 25, maxPagesPerInstance: MAX_PAGES_PER_INSTANCE, instances: PEERTUBE_INSTANCES });
