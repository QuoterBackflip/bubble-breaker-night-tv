import { assessSafeStreamMetadata } from "./safe-stream-filter.mjs";

const API = "https://video.blender.org/api/v1";
const HOST = "https://video.blender.org";
const FILMS = Object.freeze({
  "bf1f3fb5-b119-4f9f-9930-8e20e892b898": { title: "Big Buck Bunny", pageUrl: "https://peach.blender.org/about/", usageTerms: "CC BY 3.0; bei Vorführung oder Weiterverbreitung den vollständigen Abspann beibehalten. Blender-Logos/Marken sind nicht mitlizenziert." },
  "0eb052d0-fd51-43e6-aa33-ecdbf77a5d40": { title: "Sintel", pageUrl: "https://durian.blender.org/sharing/", usageTerms: "CC BY 3.0; bei Vorführung oder Weiterverbreitung den vollständigen Abspann beibehalten. Musik-/Drittrechte sind zusätzlich zu prüfen." },
  "8533ea43-4271-4a57-9694-e9d0b35e1aa1": { title: "Tears of Steel", pageUrl: "https://mango.blender.org/about/", usageTerms: "CC BY 3.0; bei Vorführung oder Weiterverbreitung den vollständigen Abspann beibehalten. Musik-/Drittrechte sind zusätzlich zu prüfen." }
});
const MIN_DURATION = 5 * 60;
const MAX_DURATION = 150 * 60;
function plain(value, max = 1200) { return String(value ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, max); }
export function isSafeBlenderMediaUrl(value, uuid) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === HOST && !url.username && !url.password && !url.port && !url.search && !url.hash &&
      url.pathname.startsWith(`/object-storage/web_videos/${uuid}-`) && /\/object-storage\/web_videos\/[0-9a-f-]{36}-(?:[0-9]{3,4})\.mp4$/i.test(url.pathname);
  } catch { return false; }
}
async function getJson(url, fetchImpl) {
  const response = await fetchImpl(url, { headers: { Accept: "application/json", "User-Agent": "EgoPlaceboBubbleBreaker/0.6 (official Blender open-movie discovery)" }, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Blender-Video API antwortete mit HTTP ${response.status}.`);
  return response.json();
}
function normalize(video, detail) {
  const uuid = String(video?.uuid || detail?.uuid || "").toLowerCase();
  const film = FILMS[uuid];
  if (!film) return null;
  const channel = plain(detail?.channel?.name || video?.channel?.name, 100).toLowerCase();
  const account = plain(detail?.account?.name || video?.account?.name, 100).toLowerCase();
  if (channel !== "blender_open_movies" || account !== "blender") return null;
  const durationSeconds = Number(detail?.duration || video?.duration);
  if (!Number.isFinite(durationSeconds) || durationSeconds < MIN_DURATION || durationSeconds > MAX_DURATION || video?.isLive) return null;
  const files = Array.isArray(detail?.files) ? detail.files : [];
  const directMediaUrl = files.map(file => file?.fileUrl || file?.fileDownloadUrl || "").find(url => isSafeBlenderMediaUrl(url, uuid));
  if (!directMediaUrl) return null;
  const title = plain(detail?.name || video?.name || film.title, 180);
  const description = plain(detail?.description || video?.description, 1400);
  const creator = plain(detail?.account?.displayName || detail?.account?.name || "Blender Foundation", 240);
  const contentSafety = assessSafeStreamMetadata({ title, description, categories: ["Animation", "Blender Open Movie"] });
  const pageUrl = `${HOST}/videos/watch/${uuid}`;
  return {
    provider: "blender-open-movies", pageId: `blender:${uuid}`, blenderMovieId: uuid, peerTubeUuid: uuid, peerTubeInstance: HOST,
    title, description, pageUrl, originalPageUrl: pageUrl, directMediaUrl, mime: "video/mp4", durationSeconds,
    creator, attribution: `${creator} · ${title} · CC BY 3.0`, categories: ["Animation", "Blender Open Movie"],
    licenseName: "CC BY 3.0 (offizielle filmbezogene Rechteangabe)", licenseId: "CC BY 3.0", licenseUrl: film.pageUrl,
    sourceLicenseLabel: plain(detail?.licence?.label || video?.licence?.label || "Unknown", 120),
    rightsEvidenceUrl: film.pageUrl, rightsSignalEligible: true, technicallyEligible: true, noDerivatives: false,
    thirdPartyRightsReviewed: false, musicRightsReviewed: false, twitchRightsReviewed: false, kickRightsReviewed: false,
    usageTerms: film.usageTerms,
    blockedReason: `Filmbezogene CC-BY-Angabe gefunden; nicht automatisch freigegeben. Abspann, Musik-/Drittrechte und Twitch-/Kick-Weiterübertragung vor Freigabe einzeln prüfen. API-Lizenzfeld: ${plain(detail?.licence?.label || video?.licence?.label || "Unknown", 80)}.`,
    publishedAt: String(detail?.publishedAt || video?.publishedAt || ""), publishedDateKind: "PeerTube-Veröffentlichungsdatum",
    contentSafety
  };
}
export async function searchBlenderOpenMovies(query, fetchImpl = fetch, options = {}) {
  const term = plain(query, 320);
  if (!term) throw new Error("Gib einen Suchbegriff ein.");
  const limit = Math.max(1, Math.min(10, Math.floor(Number(options.limit) || 10)));
  const records = new Map();
  const errors = [];
  for (const film of Object.values(FILMS)) {
    try {
      const search = new URL(`${API}/search/videos`); search.searchParams.set("search", film.title); search.searchParams.set("count", "10");
      const result = await getJson(search, fetchImpl);
      const video = (result.data || []).find(item => FILMS[String(item?.uuid || "").toLowerCase()] && String(item?.uuid).toLowerCase() &&
        (String(item?.name || "").toLowerCase() === film.title.toLowerCase() || String(item?.uuid).toLowerCase() === Object.keys(FILMS).find(id => FILMS[id] === film)));
      if (!video) continue;
      const detail = await getJson(`${API}/videos/${encodeURIComponent(video.uuid)}`, fetchImpl);
      const record = normalize(video, detail);
      if (record) records.set(record.pageId, record);
    } catch (error) { errors.push(error.message); }
  }
  const list = [...records.values()].slice(0, limit);
  Object.defineProperty(list, "sourceErrors", { value: [...new Set(errors)], enumerable: false });
  return list;
}
export const blenderOpenMovieLimits = Object.freeze({ maxResults: 10, films: Object.freeze(Object.keys(FILMS)) });
