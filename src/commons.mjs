import { assessSafeStreamMetadata } from "./safe-stream-filter.mjs";
import { isNoDerivativesLicense, isNonCommercialLicense } from "./license-policy.mjs";
import { isKnownDiscoveryPage, rememberKnownDiscoveryPage } from "./discovery-state.mjs";

const API = "https://commons.wikimedia.org/w/api.php";
const MAX_RESULTS = 25;
const MAX_SEARCH_PASSES = 4;
const ALLOWED_EXTENSIONS = new Set([".mp4", ".webm", ".ogv", ".ogg", ".m4v"]);

function plain(value, max = 1000) {
  return String(value ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim().slice(0, max);
}

function prop(metadata, key, max = 1000) { return plain(metadata?.[key]?.value ?? metadata?.[key], max); }

function durationSeconds(info, metadata) {
  const raw = info?.duration ?? info?.metadata?.find?.(entry => /duration|playtime_seconds/i.test(entry.name || ""))?.value
    ?? metadata?.Duration?.value ?? metadata?.Duration;
  if (Number.isFinite(Number(raw)) && Number(raw) > 0) return Number(raw);
  const text = String(raw || "").trim();
  const seconds = text.match(/^(\d+(?:\.\d+)?)\s*(?:s|sec(?:onds?)?)$/i);
  if (seconds) return Number(seconds[1]);
  const iso = text.match(/^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/i);
  if (iso && iso.slice(1).some(Boolean)) return Number(iso[1] || 0) * 3600 + Number(iso[2] || 0) * 60 + Number(iso[3] || 0);
  const match = text.match(/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:\.(\d+))?$/);
  if (!match) return null;
  return Number(match[1] || 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(`0.${match[4] || 0}`);
}

export function durationFitsDiscovery(seconds, minSeconds = 20 * 60) {
  const floor = Math.max(5 * 60, Math.min(20 * 60, Math.floor(Number(minSeconds) || 20 * 60)));
  return Number.isFinite(Number(seconds)) && Number(seconds) >= floor && Number(seconds) <= 150 * 60;
}

export function normalizeCommonsPage(page) {
  const info = page?.imageinfo?.[0];
  const videoInfo = page?.videoinfo?.[0];
  const metadata = info?.extmetadata || {};
  const licenseName = prop(metadata, "LicenseShortName", 180);
  const licenseUrl = prop(metadata, "LicenseUrl", 500);
  const mime = String(info?.mime || "").toLowerCase();
  const title = plain(page?.title?.replace(/^File:/, "") || "Unbenanntes Video", 180);
  const description = prop(metadata, "ImageDescription", 1200);
  const categories = (Array.isArray(page?.categories) ? page.categories : []).map(category => plain(category?.title?.replace(/^Category:/, ""), 120)).filter(Boolean).slice(0, 50);
  const contentLabels = ["Restrictions", "ContentWarning", "ContentWarnings", "Rating", "Audience"].map(key => prop(metadata, key, 250)).filter(Boolean);
  const extension = title.includes(".") ? `.${title.split(".").pop().toLowerCase()}` : "";
  const bySa = licenseUrl.match(/creativecommons\.org\/licenses\/by-sa\/(3\.0|4\.0)/i);
  const byNd = licenseUrl.match(/creativecommons\.org\/licenses\/by-nd\/(3\.0|4\.0)/i);
  const by = licenseUrl.match(/creativecommons\.org\/licenses\/by\/(3\.0|4\.0)/i);
  const licenseId = bySa ? `CC BY-SA ${bySa[1]}`
    : byNd ? `CC BY-ND ${byNd[1]}`
    : by ? `CC BY ${by[1]}`
    : /creativecommons\.org\/publicdomain\/zero\/1\.0/i.test(licenseUrl) ? "CC0 1.0"
    : /creativecommons\.org\/publicdomain\/mark\/1\.0/i.test(licenseUrl) || /public domain/i.test(licenseName) ? "Public domain (Commons declaration)" : "";
  const fileUrl = info?.url || "";
  const pageUrl = `https://commons.wikimedia.org/wiki/${encodeURIComponent(page?.title || "").replace(/%3A/gi, ":").replace(/%20/g, "_")}`;
  return {
    title, pageId: Number.isInteger(page?.pageid) ? page.pageid : null,
    fileUrl, pageUrl, mime, extension, mediaType: info?.mediatype || videoInfo?.mediatype || "", size: Number(info?.size || videoInfo?.size) || null,
    width: Number(info?.width || videoInfo?.width) || null, height: Number(info?.height || videoInfo?.height) || null,
    durationSeconds: durationSeconds(videoInfo || info, metadata),
    licenseName, licenseUrl, licenseId, creator: prop(metadata, "Artist", 500),
    nonCommercialLicense: isNonCommercialLicense({ licenseName, licenseUrl, licenseId }), noDerivatives: isNoDerivativesLicense({ licenseName, licenseUrl, licenseId }),
    credit: prop(metadata, "Credit", 500), attribution: prop(metadata, "Attribution", 500),
    usageTerms: prop(metadata, "UsageTerms", 700), description,
    categories, contentLabels,
    contentSafety: assessSafeStreamMetadata({ title, description, categories, contentLabels }),
    country: prop(metadata, "Country", 160) || prop(metadata, "Location", 160),
    descriptionLanguage: String(metadata?.ImageDescription?.language || metadata?.ImageDescription?.lang || "").slice(0, 35),
    timestamp: info?.timestamp || "", sha1: info?.sha1 || "",
    publishedAt: info?.timestamp || "", publishedDateKind: "Upload-/Dateiversionszeitpunkt bei Wikimedia Commons",
    technicallyEligible: (mime.startsWith("video/") || (mime === "application/ogg" && extension === ".ogv")) && ALLOWED_EXTENSIONS.has(extension) && Boolean(fileUrl),
    rightsSignalEligible: Boolean(licenseId)
  };
}

export async function searchCommons(query, fetchImpl = fetch, options = {}) {
  const term = String(query || "").trim().slice(0, 320);
  if (!term) throw new Error("Gib einen Suchbegriff ein.");
  const limit = Math.min(MAX_RESULTS, Math.max(1, Math.floor(Number(options.limit) || 10)));
  const passes = Math.min(MAX_SEARCH_PASSES, Math.max(1, Math.floor(Number(options.passes) || 1)));
  const minDurationSeconds = Math.max(5 * 60, Math.min(20 * 60, Math.floor(Number(options.minDurationSeconds) || 20 * 60)));
  const records = new Map();
  const funnel = { pages: 0, raw: 0, runtimeAndFormatQualified: 0, missingLicenseSignal: 0, unknownDuration: 0 };
  let offset = (Math.min(20, Math.max(1, Math.floor(Number(options.page) || 1))) - 1) * limit;
  const qualifiedCount = () => [...records.values()].filter(record => record.technicallyEligible && durationFitsDiscovery(record.durationSeconds, minDurationSeconds)).length;
  const ccRestreamOnly = options.ccRestreamOnly === true;
  const searchQuery = ccRestreamOnly
    ? `filetype:video (incategory:"CC-BY-4.0" OR incategory:"CC-BY-SA-4.0" OR incategory:"CC-Zero" OR incategory:"CC-BY-3.0" OR incategory:"CC-BY-SA-3.0") ${term}`
    : `filetype:video ${term}`;
  for (let pass = 0; pass < passes && (options.fillQualified === true ? qualifiedCount() < limit : records.size < limit * passes); pass += 1) {
    const params = new URLSearchParams({ action: "query", format: "json", formatversion: "2", generator: "search",
      gsrnamespace: "6", gsrsearch: searchQuery, gsrlimit: String(limit), ...(offset ? { gsroffset: String(offset) } : {}),
      prop: "imageinfo|videoinfo|categories", viprop: "duration|size|mime", cllimit: "50", iiprop: "url|mime|size|width|height|metadata|extmetadata|sha1|timestamp|mediatype", iiextmetadatalanguage: "en", origin: "*" });
    let response;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        response = await fetchImpl(`${API}?${params}`, { headers: { "User-Agent": "EgoPlaceboBubbleBreaker/0.2 (local media discovery; contact: local user)", Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
        if (response.ok || (response.status !== 429 && response.status < 500)) break;
      } catch (error) {
        if (attempt === 2) throw error;
      }
      if (attempt < 2) await new Promise(resolve => setTimeout(resolve, Math.min(1500, 350 * (attempt + 1))));
    }
    if (!response?.ok) throw new Error(`Wikimedia Commons antwortete mit HTTP ${response?.status || "unbekannt"}.`);
    const data = await response.json();
    const pages = data?.query?.pages || [];
    funnel.pages += 1; funnel.raw += pages.length;
    for (const record of pages.map(normalizeCommonsPage)) {
      if (record.pageId && !record.nonCommercialLicense && (!ccRestreamOnly || record.rightsSignalEligible) && !records.has(String(record.pageId))) records.set(String(record.pageId), record);
    }
    funnel.runtimeAndFormatQualified = qualifiedCount();
    funnel.unknownDuration = [...records.values()].filter(record => record.durationSeconds == null).length;
    funnel.missingLicenseSignal = [...records.values()].filter(record => !record.rightsSignalEligible).length;
    const nextOffset = Number(data?.continue?.gsroffset);
    if (!Number.isFinite(nextOffset) || nextOffset <= offset) break;
    offset = nextOffset;
    if (pass + 1 < passes) await new Promise(resolve => setTimeout(resolve, 350));
  }
  const found = [...records.values()].sort((a, b) => Date.parse(b.timestamp || "") - Date.parse(a.timestamp || "")).slice(0, limit * passes);
  Object.defineProperty(found, "funnel", { value: funnel, enumerable: false });
  return found;
}

function sourceBitrate(source, durationSeconds, originalSize, isOriginal = false) {
  const fromKey = String(source?.transcodekey || source?.key || "").match(/(?:^|[_-])(\d{2,5})kbs(?:\.|$)/i);
  if (fromKey) return Number(fromKey[1]) * 1000;
  const fromMetadata = Number(source?.bitrate || source?.bandwidth || 0);
  if (fromMetadata > 0) return fromMetadata;
  if (isOriginal && Number.isFinite(durationSeconds) && durationSeconds > 0 && Number.isFinite(Number(originalSize)) && Number(originalSize) > 0) {
    return Number(originalSize) * 8 / durationSeconds;
  }
  return null;
}

export function normalizeCommonsSources(page, record) {
  const video = page?.videoinfo?.[0] || page?.imageinfo?.[0] || {};
  const variants = Array.isArray(video.derivatives) ? video.derivatives : Array.isArray(video.sources) ? video.sources : [];
  const sources = variants.map(source => ({
    url: source.src || source.url || source.url_original || "",
    type: String(source.type || source.mime || "").toLowerCase(),
    label: source.transcodekey || source.name || source.label || "Commons-Transcode",
    width: Number(source.width) || null,
    height: Number(source.height) || null,
    bitrate: sourceBitrate(source, record.durationSeconds, record.size),
    isOriginal: false
  })).filter(source => isSafeDirectMediaUrl(source.url));
  sources.push({ url: record.fileUrl, type: record.mime, label: "Original", width: record.width, height: record.height,
    bitrate: sourceBitrate({}, record.durationSeconds, record.size, true), isOriginal: true });
  const unique = [...new Map(sources.map(source => [source.url, source])).values()];
  return unique.sort((a, b) => {
    if (a.isOriginal !== b.isOriginal) return a.isOriginal ? 1 : -1;
    if (a.bitrate != null && b.bitrate != null) return a.bitrate - b.bitrate;
    if (a.bitrate != null) return -1;
    if (b.bitrate != null) return 1;
    return (a.width || 10_000) * (a.height || 10_000) - (b.width || 10_000) * (b.height || 10_000);
  });
}

export function isSafeDirectMediaUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "upload.wikimedia.org" && !url.username && !url.password && !url.port &&
      /\.(?:mp4|webm|ogv|ogg|m4v)$/i.test(url.pathname);
  } catch { return false; }
}

export async function fetchCommonsSources(record, fetchImpl = fetch) {
  if (!record?.pageId || !record.technicallyEligible || !isSafeDirectMediaUrl(record.fileUrl)) return [];
  const params = new URLSearchParams({ action: "query", format: "json", formatversion: "2", pageids: String(record.pageId), prop: "videoinfo", viprop: "derivatives|size|mime" });
  const response = await fetchImpl(`${API}?${params}`, { headers: { "User-Agent": "EgoPlaceboBubbleBreaker/0.3 (local direct video playback)", Accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`Commons-Qualitätsvarianten antworteten mit HTTP ${response.status}.`);
  const data = await response.json();
  const page = data?.query?.pages?.find?.(entry => Number(entry.pageid) === Number(record.pageId));
  return normalizeCommonsSources(page, record);
}

export async function crawlCommonsCategory(categoryTitle, fetchImpl = fetch, options = {}) {
  const cleanTitle = String(categoryTitle || "").trim().replace(/^Category:/i, "").slice(0, 180);
  if (!cleanTitle) throw new Error("Gib eine Commons-Kategorie an.");
  const maxDepth = Math.min(2, Math.max(0, Math.floor(Number(options.maxDepth ?? 2))));
  const limit = Math.min(MAX_RESULTS, Math.max(1, Math.floor(Number(options.limit) || 15)));
  const minDurationSeconds = Math.max(5 * 60, Math.min(20 * 60, Math.floor(Number(options.minDurationSeconds) || 20 * 60)));
  const ccRestreamOnly = options.ccRestreamOnly === true;
  const knownPages = options.knownPages instanceof Set ? options.knownPages : new Set();

  const queue = [{ category: `Category:${cleanTitle}`, depth: 0 }];
  const visitedCategories = new Set();
  const records = new Map();
  const funnel = { categoriesVisited: 0, filesSeen: 0, qualified: 0, maxDepthReached: 0 };

  while (queue.length > 0 && records.size < limit) {
    const { category, depth } = queue.shift();
    const catKey = category.toLowerCase();
    if (visitedCategories.has(catKey)) continue;
    visitedCategories.add(catKey);
    funnel.categoriesVisited += 1;
    funnel.maxDepthReached = Math.max(funnel.maxDepthReached, depth);

    const cmParams = new URLSearchParams({
      action: "query",
      format: "json",
      formatversion: "2",
      list: "categorymembers",
      cmtitle: category,
      cmtype: depth < maxDepth ? "file|subcat" : "file",
      cmlimit: String(Math.min(50, Math.max(limit * 2, 20))),
      origin: "*"
    });

    const cmRes = await fetchImpl(`${API}?${cmParams}`, {
      headers: { "User-Agent": "EgoPlaceboBubbleBreaker/0.5 (local media discovery)", Accept: "application/json" },
      signal: AbortSignal.timeout(15_000)
    });
    if (!cmRes.ok) throw new Error(`Wikimedia Commons Kategorie-Crawl antwortete mit HTTP ${cmRes.status}.`);
    const cmData = await cmRes.json();
    const members = Array.isArray(cmData?.query?.categorymembers) ? cmData.query.categorymembers : [];

    const fileIds = [];
    for (const member of members) {
      if (member?.ns === 14 && depth < maxDepth && typeof member?.title === "string") {
        if (!visitedCategories.has(member.title.toLowerCase())) {
          queue.push({ category: member.title, depth: depth + 1 });
        }
      } else if (member?.ns === 6 && Number.isInteger(member?.pageid)) {
        const pageId = String(member.pageid);
        if (!isKnownDiscoveryPage(knownPages, pageId)) {
          fileIds.push(pageId);
        }
      }
    }

    if (fileIds.length > 0) {
      const infoParams = new URLSearchParams({
        action: "query",
        format: "json",
        formatversion: "2",
        pageids: fileIds.slice(0, 25).join("|"),
        prop: "imageinfo|videoinfo|categories",
        viprop: "duration|size|mime",
        cllimit: "50",
        iiprop: "url|mime|size|width|height|metadata|extmetadata|sha1|timestamp|mediatype",
        iiextmetadatalanguage: "en",
        origin: "*"
      });
      const infoRes = await fetchImpl(`${API}?${infoParams}`, {
        headers: { "User-Agent": "EgoPlaceboBubbleBreaker/0.5 (local media discovery)", Accept: "application/json" },
        signal: AbortSignal.timeout(15_000)
      });
      if (infoRes.ok) {
        const infoData = await infoRes.json();
        const pages = Array.isArray(infoData?.query?.pages) ? infoData.query.pages : [];
        funnel.filesSeen += pages.length;
        for (const record of pages.map(normalizeCommonsPage)) {
          if (!record.pageId || !record.technicallyEligible || record.nonCommercialLicense) continue;
          if (ccRestreamOnly && !record.rightsSignalEligible) continue;
          if (!durationFitsDiscovery(record.durationSeconds, minDurationSeconds)) continue;
          if (isKnownDiscoveryPage(knownPages, String(record.pageId), record.sha1)) continue;
          rememberKnownDiscoveryPage(knownPages, String(record.pageId), record.sha1);
          if (!records.has(String(record.pageId))) {
            records.set(String(record.pageId), record);
            funnel.qualified += 1;
            if (records.size >= limit) break;
          }
        }
      }
    }
  }

  const found = [...records.values()].slice(0, limit);
  Object.defineProperty(found, "funnel", { value: funnel, enumerable: false });
  return found;
}

export const commonsLimits = Object.freeze({ maxResults: MAX_RESULTS, maxSearchPasses: MAX_SEARCH_PASSES, maxStagedResults: 25 });
