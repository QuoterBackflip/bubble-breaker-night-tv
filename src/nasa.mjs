import { assessSafeStreamMetadata } from "./safe-stream-filter.mjs";

const SEARCH_API = "https://images-api.nasa.gov/search";
const ASSET_API = "https://images-api.nasa.gov/asset/";
const MEDIA_HOST = "images-assets.nasa.gov";
const MAX_RESULTS = 10;

function plain(value, max = 1200) {
  return String(value ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

export function isSafeNasaMediaUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === MEDIA_HOST && !url.username && !url.password && !url.port &&
      /\.mp4$/i.test(url.pathname) && !url.search && !url.hash;
  } catch { return false; }
}

function httpsAssetUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" || url.hostname !== MEDIA_HOST || url.username || url.password || url.port || !/\.mp4$/i.test(url.pathname)) return "";
    url.protocol = "https:";
    return isSafeNasaMediaUrl(url.href) ? url.href : "";
  } catch { return ""; }
}

function selectMp4(files) {
  const urls = [...new Set((Array.isArray(files) ? files : []).map(httpsAssetUrl).filter(Boolean))];
  return urls.find(url => /~large\.mp4$/i.test(url)) || urls.find(url => /~medium\.mp4$/i.test(url)) || urls.find(url => /~mobile\.mp4$/i.test(url)) || urls[0] || "";
}

function normalizeSearchItem(item, assetFiles) {
  const data = item?.data?.[0];
  const nasaId = String(data?.nasa_id || "").trim();
  if (!nasaId || data?.media_type !== "video") return null;
  const directMediaUrl = selectMp4(assetFiles);
  const title = plain(data.title || nasaId, 180);
  const description = plain(data.description || data.description_508, 1400);
  const keywords = Array.isArray(data.keywords) ? data.keywords.map(value => plain(value, 100)).filter(Boolean).slice(0, 30) : [];
  const dateCreated = /^\d{4}-\d\d-\d\d(?:T[^ ]*)?$/.test(String(data.date_created || "")) ? String(data.date_created) : "";
  const durationCandidate = Number(data.duration_seconds ?? data.durationSeconds ?? data.duration);
  const durationSeconds = Number.isFinite(durationCandidate) && durationCandidate > 0 ? durationCandidate : null;
  const creator = plain(data.photographer || "", 300);
  return {
    provider: "nasa", pageId: `nasa:${nasaId}`, nasaId, title,
    pageUrl: `https://images.nasa.gov/details/${encodeURIComponent(nasaId)}`,
    directMediaUrl, mime: directMediaUrl ? "video/mp4" : "", mediaType: "video", durationSeconds, size: null,
    creator, description, categories: keywords, country: "", language: "",
    publishedAt: "", publishedDateKind: "Upload-Datum unbekannt; NASA date_created ist kein belegtes Upload-Datum",
    workDate: dateCreated, licenseName: "NASA-Material: Rechteprüfung je Asset erforderlich", licenseUrl: "https://www.nasa.gov/nasa-brand-center/images-and-media/",
    attribution: creator, rightsSignalEligible: false, technicallyEligible: Boolean(directMediaUrl), discoveryOnly: !directMediaUrl,
    mediaSourceState: directMediaUrl ? "direct-mp4-found-preview-required" : "no-direct-media-source",
    contentSafety: assessSafeStreamMetadata({ title, description, categories: keywords })
  };
}

async function fetchJson(url, fetchImpl) {
  const response = await fetchImpl(url, {
    headers: { Accept: "application/json", "User-Agent": "EgoPlaceboBubbleBreaker/0.3 (local media discovery)" },
    signal: AbortSignal.timeout(15_000)
  });
  if (!response.ok) throw new Error(`NASA API antwortete mit HTTP ${response.status}.`);
  return response.json();
}

export async function searchNasaVideos(query, fetchImpl = fetch, options = {}) {
  const term = String(query || "").trim().slice(0, 320);
  if (!term) throw new Error("Gib einen Suchbegriff ein.");
  const limit = Math.min(MAX_RESULTS, Math.max(1, Math.floor(Number(options.limit) || 10)));
  const page = Math.min(20, Math.max(1, Math.floor(Number(options.page) || 1)));
  const params = new URLSearchParams({ q: term, media_type: "video", page_size: String(limit), page: String(page) });
  const result = await fetchJson(`${SEARCH_API}?${params}`, fetchImpl);
  const items = Array.isArray(result?.collection?.items) ? result.collection.items : [];
  const records = [];
  for (const [index, item] of items.slice(0, limit).entries()) {
    if (index > 0) await new Promise(resolve => setTimeout(resolve, 350));
    const nasaId = String(item?.data?.[0]?.nasa_id || "").trim();
    if (!nasaId || item?.data?.[0]?.media_type !== "video") continue;
    const href = String(item?.href || "").replace(/^http:/, "https:");
    let assets = [];
    if (/^https:\/\/images-assets\.nasa\.gov\/video\//.test(href)) {
      try {
        const assetData = await fetchJson(`${ASSET_API}${encodeURIComponent(nasaId)}`, fetchImpl);
        assets = Array.isArray(assetData?.collection?.items) ? assetData.collection.items.map(asset => asset?.href) : assetData;
      } catch { assets = []; }
    }
    const record = normalizeSearchItem(item, assets);
    if (record) records.push(record);
    if (records.length >= limit) break;
  }
  return [...new Map(records.map(record => [record.pageId, record])).values()];
}

export const nasaLimits = Object.freeze({ maxResults: MAX_RESULTS });
