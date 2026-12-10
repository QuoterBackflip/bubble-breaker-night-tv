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
    if (!["http:", "https:"].includes(url.protocol) || url.hostname !== MEDIA_HOST || url.username || url.password || url.port || !/\.mp4$/i.test(url.pathname)) return "";
    url.protocol = "https:";
    return isSafeNasaMediaUrl(url.href) ? url.href : "";
  } catch { return ""; }
}

function safeMetadataUrl(value) {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.hostname !== MEDIA_HOST || url.username || url.password || url.port || !/\/metadata\.json$/i.test(url.pathname) || url.search || url.hash) return "";
    url.protocol = "https:";
    return url.href;
  } catch { return ""; }
}

function safeThumbnailUrl(links) {
  if (!Array.isArray(links)) return "";
  const candidates = [
    ...links.filter(link => link?.rel === "preview" && link?.href),
    ...links.filter(link => String(link?.render || "").toLowerCase() === "image" && link?.href)
  ];
  for (const link of candidates) {
    try {
      const url = new URL(link.href);
      if (!["http:", "https:"].includes(url.protocol) || url.hostname !== MEDIA_HOST || url.username || url.password || url.port || url.search || url.hash) continue;
      if (!/\.(?:jpg|jpeg|png|webp)$/i.test(url.pathname)) continue;
      url.protocol = "https:";
      return url.href;
    } catch {}
  }
  return "";
}

function parseNasaDurationValue(raw) {
  if (raw == null) return null;
  if (typeof raw === "number") return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : null;
  if (typeof raw === "object") {
    const value = Number(raw.Value ?? raw.value);
    const scale = Number(raw.Scale ?? raw.scale ?? 1);
    if (Number.isFinite(value) && value > 0 && Number.isFinite(scale) && scale > 0) {
      return Math.round(value * scale);
    }
    return null;
  }
  const text = String(raw).trim();
  if (!text) return null;
  const hmsMatch = /^(\d{1,3}):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(text);
  if (hmsMatch) {
    const seconds = Number(hmsMatch[1]) * 3600 + Number(hmsMatch[2]) * 60 + Number(hmsMatch[3]);
    return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : null;
  }
  const msMatch = /^(\d{1,3}):(\d{1,2}(?:\.\d+)?)$/.exec(text);
  if (msMatch) {
    const seconds = Number(msMatch[1]) * 60 + Number(msMatch[2]);
    return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : null;
  }
  const secMatch = /^(\d+(?:\.\d+)?)\s*s(?:ec(?:onds?)?)?$/i.exec(text);
  if (secMatch) {
    const seconds = Number(secMatch[1]);
    return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : null;
  }
  const num = Number(text);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : null;
}

function normalizeNasaLanguage(raw) {
  const value = plain(raw, 40).toLowerCase();
  if (!value || value === "und" || value === "unknown") return "";
  if (value === "eng" || value === "en" || value === "english") return "Englisch";
  if (value === "deu" || value === "ger" || value === "de" || value === "german") return "Deutsch";
  if (value === "spa" || value === "es" || value === "spanish") return "Spanisch";
  if (value === "fra" || value === "fre" || value === "fr" || value === "french") return "Französisch";
  return plain(raw, 40);
}

function parseAssetMetadata(meta) {
  if (!meta || typeof meta !== "object") return { durationSeconds: null, language: "", width: null, height: null };
  const durationCandidates = [
    meta["QuickTime:Duration"],
    meta["Composite:Duration"],
    meta["Media:Duration"],
    meta["XMP:Duration"],
    meta["Duration"],
    meta.duration_seconds,
    meta.durationSeconds,
    meta.duration
  ];
  let durationSeconds = null;
  for (const candidate of durationCandidates) {
    const parsed = parseNasaDurationValue(candidate);
    if (parsed && parsed > 0) { durationSeconds = parsed; break; }
  }
  const language = normalizeNasaLanguage(
    meta["QuickTime:MediaLanguageCode"] || meta["XMP:Language"] || meta["Language"] || meta.language || ""
  );
  const widthCandidate = Number(meta["QuickTime:ImageWidth"] || meta["File:ImageWidth"] || meta["Composite:ImageWidth"] || meta.width);
  const heightCandidate = Number(meta["QuickTime:ImageHeight"] || meta["File:ImageHeight"] || meta["Composite:ImageHeight"] || meta.height);
  return {
    durationSeconds,
    language,
    width: Number.isFinite(widthCandidate) && widthCandidate > 0 ? Math.floor(widthCandidate) : null,
    height: Number.isFinite(heightCandidate) && heightCandidate > 0 ? Math.floor(heightCandidate) : null
  };
}

function selectMp4(files) {
  const urls = [...new Set((Array.isArray(files) ? files : []).map(httpsAssetUrl).filter(Boolean))];
  return urls.find(url => /~large\.mp4$/i.test(url)) || urls.find(url => /~medium\.mp4$/i.test(url)) || urls.find(url => /~mobile\.mp4$/i.test(url)) || urls[0] || "";
}

function normalizeSearchItem(item, assetFiles, extraMeta = {}) {
  const data = item?.data?.[0];
  const nasaId = String(data?.nasa_id || "").trim();
  if (!nasaId || data?.media_type !== "video") return null;
  const directMediaUrl = selectMp4(assetFiles);
  const title = plain(data.title || nasaId, 180);
  const description = plain(data.description || data.description_508, 1400);
  const keywords = Array.isArray(data.keywords) ? data.keywords.map(value => plain(value, 100)).filter(Boolean).slice(0, 30) : [];
  const dateCreated = /^\d{4}-\d\d-\d\d(?:T[^ ]*)?$/.test(String(data.date_created || "")) ? String(data.date_created) : "";
  const durationCandidate = Number(data.duration_seconds ?? data.durationSeconds ?? data.duration);
  const durationSeconds = (Number.isFinite(durationCandidate) && durationCandidate > 0 ? durationCandidate : null) ?? extraMeta.durationSeconds ?? null;
  const center = plain(data.center || "", 60);
  const creator = plain(data.photographer || data.secondary_creator || (center ? (center === "NASA" ? "NASA" : `NASA (${center})`) : "NASA"), 300);
  const thumbnailUrl = safeThumbnailUrl(item?.links);
  const language = extraMeta.language || "";
  return {
    provider: "nasa", pageId: `nasa:${nasaId}`, nasaId, title,
    pageUrl: `https://images.nasa.gov/details/${encodeURIComponent(nasaId)}`,
    directMediaUrl, thumbnailUrl, mime: directMediaUrl ? "video/mp4" : "", mediaType: "video",
    durationSeconds, width: extraMeta.width ?? null, height: extraMeta.height ?? null, size: null,
    creator, description, categories: keywords, country: center ? "USA" : "", language,
    publishedAt: "", publishedDateKind: "Upload-Datum unbekannt; NASA date_created ist kein belegtes Upload-Datum",
    workDate: dateCreated, licenseName: "NASA-Material: Rechteprüfung je Asset erforderlich", licenseUrl: "https://www.nasa.gov/nasa-brand-center/images-and-media/",
    attribution: creator, rightsSignalEligible: false, technicallyEligible: Boolean(directMediaUrl), discoveryOnly: !directMediaUrl,
    mediaSourceState: directMediaUrl ? "direct-mp4-found-ready-for-review" : "no-direct-media-source",
    contentSafety: assessSafeStreamMetadata({ title, description, categories: keywords })
  };
}

async function fetchJson(url, fetchImpl, timeoutMs = 15_000) {
  const response = await fetchImpl(url, {
    headers: { Accept: "application/json", "User-Agent": "EgoPlaceboBubbleBreaker/2.0 (local media discovery)" },
    signal: AbortSignal.timeout(timeoutMs)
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
    if (index > 0) await new Promise(resolve => setTimeout(resolve, 250));
    const nasaId = String(item?.data?.[0]?.nasa_id || "").trim();
    if (!nasaId || item?.data?.[0]?.media_type !== "video") continue;
    const href = String(item?.href || "").replace(/^http:/, "https:");
    let assets = [];
    if (/^https:\/\/images-assets\.nasa\.gov\/video\//.test(href)) {
      try {
        const assetData = await fetchJson(`${ASSET_API}${encodeURIComponent(nasaId)}`, fetchImpl);
        assets = Array.isArray(assetData?.collection?.items) ? assetData.collection.items.map(asset => asset?.href) : Array.isArray(assetData) ? assetData : [];
      } catch { assets = []; }
    }
    let extraMeta = {};
    const metadataUrl = assets.map(safeMetadataUrl).find(Boolean);
    if (metadataUrl) {
      try {
        const rawMeta = await fetchJson(metadataUrl, fetchImpl, 6_000);
        extraMeta = parseAssetMetadata(rawMeta);
      } catch { extraMeta = {}; }
    }
    const record = normalizeSearchItem(item, assets, extraMeta);
    if (record) records.push(record);
    if (records.length >= limit) break;
  }
  return [...new Map(records.map(record => [record.pageId, record])).values()];
}

export const nasaLimits = Object.freeze({ maxResults: MAX_RESULTS });
