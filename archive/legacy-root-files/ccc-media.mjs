import { assessSafeStreamMetadata } from "./safe-stream-filter.mjs";

const API = "https://api.media.ccc.de/public/events/search";
const MEDIA_HOST = "cdn.media.ccc.de";
const MAX_RESULTS = 10;

function plain(value, max = 1200) {
  return String(value ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

export function isSafeCccMediaUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === MEDIA_HOST && !url.username && !url.password && !url.port &&
      /\.mp4$/i.test(url.pathname) && !url.search && !url.hash;
  } catch { return false; }
}

function publishedAt(value) {
  const timestamp = Date.parse(value || "");
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : "";
}

function normalizeEvent(event) {
  const guid = String(event?.guid || "").trim();
  const recording = (Array.isArray(event.recordings) ? event.recordings : [])
    .filter(file => file?.mime_type === "video/mp4" && isSafeCccMediaUrl(file.recording_url))
    .sort((a, b) => Number(b.width || 0) - Number(a.width || 0))[0];
  if (!recording) return null;
  const durationSeconds = Number(recording.length ?? event.duration ?? event.length);
  if (!guid || !Number.isFinite(durationSeconds) || durationSeconds < 20 * 60 || durationSeconds > 150 * 60) return null;
  const release = publishedAt(event.release_date);
  const title = plain(event.title || "CCC-Aufzeichnung", 180);
  const description = plain(event.description || "", 1400);
  const categories = [...new Set([...(Array.isArray(event.tags) ? event.tags : []), event.conference_title].map(tag => plain(tag, 100)).filter(Boolean))].slice(0, 30);
  return {
    provider: "ccc-media", cccGuid: guid, pageId: `ccc:${guid}`, title,
    pageUrl: String(event.frontend_link || `https://media.ccc.de/v/${encodeURIComponent(event.slug || guid)}`),
    directMediaUrl: recording.recording_url, mime: "video/mp4", mediaType: "video", durationSeconds,
    size: null,
    creator: Array.isArray(event.persons) ? event.persons.map(name => plain(name, 100)).filter(Boolean).join(", ").slice(0, 300) : "",
    description, categories, country: "", language: plain(recording.language || event.original_language || "", 35),
    publishedAt: release, publishedDateKind: "Öffentliches Veröffentlichungsdatum laut CCC-API (nicht Veranstaltungsdatum)",
    workDate: "", licenseName: "Lizenz im Video oder beim Veranstalter einzeln prüfen", licenseId: "", licenseUrl: "",
    attribution: "", rightsSignalEligible: false, technicallyEligible: true, discoveryOnly: false,
    contentSafety: assessSafeStreamMetadata({ title, description, categories })
  };
}

async function getJson(url, fetchImpl) {
  const response = await fetchImpl(url, { headers: { Accept: "application/json", "User-Agent": "EgoPlaceboBubbleBreaker/0.4 (local media discovery)" }, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`CCC media.ccc.de antwortete mit HTTP ${response.status}.`);
  return response.json();
}

export async function searchCccVideos(query, fetchImpl = fetch, options = {}) {
  const term = String(query || "").trim().slice(0, 320);
  if (!term) throw new Error("Gib einen Suchbegriff ein.");
  const limit = Math.min(MAX_RESULTS, Math.max(1, Math.floor(Number(options.limit) || MAX_RESULTS)));
  const page = Math.min(20, Math.max(1, Math.floor(Number(options.page) || 1)));
  const params = new URLSearchParams({ q: term, page: String(page) });
  const result = await getJson(`${API}?${params}`, fetchImpl);
  const events = Array.isArray(result?.events) ? result.events : [];
  const records = [];
  for (const event of events.slice(0, limit)) {
    const guid = String(event?.guid || "").trim();
    if (!guid || !event?.url) continue;
    if (records.length || event !== events[0]) await new Promise(resolve => setTimeout(resolve, 250));
    const detail = await getJson(String(event.url), fetchImpl);
    const record = normalizeEvent({ ...event, ...detail });
    if (record) records.push(record);
  }
  return [...new Map(records.map(record => [record.pageId, record])).values()].slice(0, limit);
}

export const cccMediaLimits = Object.freeze({ maxResults: MAX_RESULTS });
