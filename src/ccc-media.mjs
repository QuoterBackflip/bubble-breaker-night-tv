import { assessSafeStreamMetadata } from "./safe-stream-filter.mjs";

const API = "https://api.media.ccc.de/public/events/search";
const MEDIA_HOST = "cdn.media.ccc.de";
const MAX_RESULTS = 10;
const MAX_FILL_PAGES = 5;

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

function canonicalEventPage(event) {
  for (const candidate of [event?.frontend_link, event?.frontendLink]) {
    try {
      const url = new URL(candidate);
      if (url.protocol === "https:" && url.hostname === "media.ccc.de" && !url.username && !url.password && !url.port) return url.href;
    } catch {}
  }
  const slug = String(event?.slug || "").trim();
  if (/^[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/.test(slug)) return `https://media.ccc.de/v/${encodeURIComponent(slug)}`;
  return "";
}

function normalizeEvent(event, minDurationSeconds = 20 * 60) {
  const guid = String(event?.guid || "").trim();
  const recording = (Array.isArray(event.recordings) ? event.recordings : [])
    .filter(file => file?.mime_type === "video/mp4" && isSafeCccMediaUrl(file.recording_url))
    .sort((a, b) => Number(b.width || 0) - Number(a.width || 0))[0];
  if (!recording) return null;
  const durationSeconds = Number(recording.length ?? event.duration ?? event.length);
  if (!guid || !Number.isFinite(durationSeconds) || durationSeconds < minDurationSeconds || durationSeconds > 150 * 60) return null;
  const release = publishedAt(event.release_date);
  const title = plain(event.title || "CCC-Aufzeichnung", 180);
  const description = plain(event.description || "", 1400);
  const categories = [...new Set([...(Array.isArray(event.tags) ? event.tags : []), event.conference_title].map(tag => plain(tag, 100)).filter(Boolean))].slice(0, 30);
  return {
    provider: "ccc-media", cccGuid: guid, pageId: `ccc:${guid}`, title,
    pageUrl: canonicalEventPage(event),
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
  const startPage = Math.min(20, Math.max(1, Math.floor(Number(options.page) || 1)));
  const maxPages = options.fillQualified === true ? Math.min(MAX_FILL_PAGES, Math.max(1, Math.floor(Number(options.pages) || MAX_FILL_PAGES))) : 1;
  const minDurationSeconds = Math.max(5 * 60, Math.min(20 * 60, Math.floor(Number(options.minDurationSeconds) || 20 * 60)));
  const funnel = { pages: 0, raw: 0, durationFormatQualified: 0, missingLicenseSignal: 0 };
  const records = [];
  const seen = new Set();
  for (let offset = 0; offset < maxPages && records.length < limit; offset += 1) {
  const params = new URLSearchParams({ q: term, page: String(startPage + offset) });
  const result = await getJson(`${API}?${params}`, fetchImpl);
  const events = Array.isArray(result?.events) ? result.events : [];
  funnel.pages += 1; funnel.raw += events.length;
  if (!events.length) break;
  for (const event of events.slice(0, MAX_RESULTS)) {
    const guid = String(event?.guid || "").trim();
    if (!guid || !event?.url || seen.has(guid)) continue;
    seen.add(guid);
    if (records.length || event !== events[0]) await new Promise(resolve => setTimeout(resolve, 250));
    const detail = await getJson(String(event.url), fetchImpl);
    const record = normalizeEvent({ ...event, ...detail }, minDurationSeconds);
    if (record) { records.push(record); funnel.durationFormatQualified += 1; funnel.missingLicenseSignal += 1; }
    if (records.length >= limit) break;
  }
  if (events.length < MAX_RESULTS) break;
  }
  const unique = [...new Map(records.map(record => [record.pageId, record])).values()].slice(0, limit);
  Object.defineProperty(unique, "funnel", { value: funnel, enumerable: false });
  return unique;
}

export const cccMediaLimits = Object.freeze({ maxResults: MAX_RESULTS });
