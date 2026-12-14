import { assessSafeStreamMetadata } from "./safe-stream-filter.mjs";
import { isNoDerivativesLicense, isNonCommercialLicense } from "./license-policy.mjs";
import { isKnownDiscoveryPage, rememberKnownDiscoveryPage } from "./discovery-state.mjs";

const SEARCH_API = "https://archive.org/advancedsearch.php";
const SCRAPE_API = "https://archive.org/services/search/v1/scrape";
const METADATA_API = "https://archive.org/metadata/";
const MAX_RESULTS = 10;
const MAX_FILL_PAGES = 5;
const VIDEO_EXTENSIONS = new Set([".mp4", ".webm", ".ogv", ".m4v"]);

function plain(value, max = 1200) {
  return String(value ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim().slice(0, max);
}

function licenseFromUrl(value) {
  let url;
  try { url = new URL(value); } catch { return { name: "", id: "", eligible: false }; }
  const path = url.pathname.toLowerCase().replace(/\/$/, "");
  if (url.hostname === "creativecommons.org" && path === "/publicdomain/zero/1.0") return { name: "CC0 1.0", id: "CC0 1.0", eligible: true };
  if (url.hostname === "creativecommons.org" && path === "/publicdomain/mark/1.0") return { name: "Public Domain Mark 1.0", id: "PDM 1.0", eligible: true };
  if (url.hostname === "creativecommons.org" && path === "/licenses/publicdomain") return { name: "Public Domain (Internet Archive declaration)", id: "Public Domain (IA declaration)", eligible: true };
  const match = url.hostname === "creativecommons.org" && path.match(/^\/licenses\/(by|by-sa|by-nd)\/(3\.0|4\.0)(?:\/deed(?:\.[a-z-]+)?)?$/);
  if (match) {
    const license = match[1] === "by-sa" ? "BY-SA" : match[1] === "by-nd" ? "BY-ND" : "BY";
    return { name: `CC ${license} ${match[2]}`, id: `CC ${license} ${match[2]}`, eligible: true };
  }
  return { name: "", id: "", eligible: false };
}

export function isSafeInternetArchiveMediaUrl(value) {
  try {
    const url = new URL(value);
    const parts = url.pathname.split("/").filter(Boolean);
    return url.protocol === "https:" && url.hostname === "archive.org" && !url.username && !url.password && !url.port &&
      parts.length === 3 && parts[0] === "download" && /^[A-Za-z0-9._-]{1,120}$/.test(parts[1]) &&
      VIDEO_EXTENSIONS.has((parts[2].match(/\.[^.]+$/)?.[0] || "").toLowerCase());
  } catch { return false; }
}

export function isSafeInternetArchiveCaptionUrl(value, identifier) {
  try {
    const url = new URL(value);
    const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    return url.protocol === "https:" && url.hostname === "archive.org" && !url.username && !url.password && !url.port &&
      parts.length === 3 && parts[0] === "download" && parts[1] === identifier &&
      /^[A-Za-z0-9._-]{1,120}$/.test(parts[1]) && /\.(?:srt|vtt)$/i.test(parts[2]) &&
      !/[\\/]/.test(parts[2]) && !url.search && !url.hash;
  } catch { return false; }
}

// archive.org liefert "length" als Sekunden ("1234.5") oder als "HH:MM:SS" / "MM:SS".
export function parseArchiveLength(value) {
  const text = String(value ?? "").trim();
  if (/^\d+(?:\.\d+)?$/.test(text)) return Number(text);
  const parts = text.split(":");
  if (parts.length < 2 || parts.length > 3 || !parts.every(part => /^\d+(?:\.\d+)?$/.test(part))) return NaN;
  return parts.reduce((total, part) => total * 60 + Number(part), 0);
}

// Kleinere Zahl = in Browsern und auf Android zuverlässiger abspielbar.
// Theora (.ogv) unterstützen Chrome (seit Version 123), Safari und ExoPlayer nicht mehr.
export function archivePlaybackRank(source) {
  const name = String(source?.name || "").toLowerCase();
  const type = String(source?.type || "").toLowerCase();
  if (/\.(?:mp4|m4v)$/.test(name) && (type.includes("h.264") || type.includes("512kb"))) return 0;
  if (/\.(?:mp4|m4v)$/.test(name)) return 1;
  if (name.endsWith(".webm")) return 2;
  return 3;
}

function estimateBitrate(file, durationSeconds) {
  const size = Number(file?.size);
  return size > 0 && durationSeconds > 0 ? size * 8 / durationSeconds : null;
}

function normalizeArchiveItem(searchDoc, metadata, source = "internet-archive", minDurationSeconds = 1200) {
  const identifier = String(searchDoc?.identifier || "");
  if (!/^[A-Za-z0-9._-]{1,120}$/.test(identifier)) return null;
  const itemCollections = (Array.isArray(metadata?.metadata?.collection) ? metadata.metadata.collection : [metadata?.metadata?.collection]).map(value => plain(value, 100).toLowerCase());
  if (source === "prelinger" && !itemCollections.includes("prelinger")) return null;
  if (source === "opensource-movies" && !itemCollections.includes("opensource_movies")) return null;
  if (source === "fedflix" && !itemCollections.includes("fedflix")) return null;
  const files = (Array.isArray(metadata?.files) ? metadata.files : []).filter(file => {
    const name = String(file?.name || "");
    const ext = (name.match(/\.[^.]+$/)?.[0] || "").toLowerCase();
    const length = parseArchiveLength(file?.length);
    return VIDEO_EXTENSIONS.has(ext) && length >= minDurationSeconds && length <= 9000 &&
      !/thumb|sample|preview|low\s*res/i.test(name);
  }).map(file => {
    const durationSeconds = parseArchiveLength(file.length);
    const url = `https://archive.org/download/${encodeURIComponent(identifier)}/${String(file.name).split("/").map(encodeURIComponent).join("/")}`;
    return { url, name: plain(file.name, 180), type: String(file.format || "").toLowerCase(), durationSeconds,
      bitrate: estimateBitrate(file, durationSeconds), size: Number(file.size) || null, sha1: String(file.sha1 || "") };
  }).filter(source => isSafeInternetArchiveMediaUrl(source.url));
  if (!files.length) return null;
  files.sort((a, b) => archivePlaybackRank(a) - archivePlaybackRank(b) || (a.bitrate ?? Infinity) - (b.bitrate ?? Infinity));
  const primary = files[0];
  const captions = (Array.isArray(metadata?.files) ? metadata.files : []).map(file => {
    const name = String(file?.name || "");
    const languageMatch = name.match(/(?:^|[._-])(en|eng|english|de|deu|ger|german|deutsch|fr|fra|fre|french|es|spa|spanish|it|ita|italian|pt|por|portuguese|ja|jpn|japanese|ko|kor|korean|zh|zho|chi|chinese)(?=$|[._-])/i);
    const format = (name.match(/\.[^.]+$/)?.[0] || "").toLowerCase();
    if (!languageMatch || ![".srt", ".vtt"].includes(format) || !/(?:sub|caption|subtitle|\.(?:en|eng|english|de|deu|ger|german|deutsch|fr|fra|fre|french|es|spa|spanish|it|ita|italian|pt|por|portuguese|ja|jpn|japanese|ko|kor|korean|zh|zho|chi|chinese)\.)/i.test(name)) return null;
    const url = `https://archive.org/download/${encodeURIComponent(identifier)}/${name.split("/").map(encodeURIComponent).join("/")}`;
    const languageAliases = { en: "en", eng: "en", english: "en", de: "de", deu: "de", ger: "de", german: "de", deutsch: "de", fr: "fr", fra: "fr", fre: "fr", french: "fr", es: "es", spa: "es", spanish: "es", it: "it", ita: "it", italian: "it", pt: "pt", por: "pt", portuguese: "pt", ja: "ja", jpn: "ja", japanese: "ja", ko: "ko", kor: "ko", korean: "ko", zh: "zh", zho: "zh", chi: "zh", chinese: "zh" };
    const alias = languageMatch[1].toLowerCase();
    return isSafeInternetArchiveCaptionUrl(url, identifier) ? { url, name: plain(name, 180), format, language: languageAliases[alias] || "unknown" } : null;
  }).filter(Boolean).sort((a, b) => Number(b.language === "en") - Number(a.language === "en")).slice(0, 8);
  const licenseUrl = plain(metadata?.metadata?.licenseurl || searchDoc?.licenseurl, 500);
  const license = licenseFromUrl(licenseUrl);
  if (isNonCommercialLicense({ licenseUrl, licenseName: license.name, licenseId: license.id })) return null;
  const noDerivatives = isNoDerivativesLicense({ licenseUrl, licenseName: license.name, licenseId: license.id });
  const title = plain(metadata?.metadata?.title || searchDoc?.title || identifier, 180);
  const description = plain(metadata?.metadata?.description, 1200);
  const creator = plain(metadata?.metadata?.creator, 300);
  const publicationDate = plain(metadata?.metadata?.date || searchDoc?.date, 80);
  const archivePublishedAt = plain(searchDoc?.publicdate, 80);
  const collection = (Array.isArray(metadata?.metadata?.collection) ? metadata.metadata.collection : [metadata?.metadata?.collection]).map(value => plain(value, 100)).filter(Boolean).slice(0, 12);
  const subjects = (Array.isArray(metadata?.metadata?.subject) ? metadata.metadata.subject : [metadata?.metadata?.subject]).map(value => plain(value, 100)).filter(Boolean).slice(0, 24);
  const contentSafety = assessSafeStreamMetadata({ title, description, categories: [...collection, ...subjects] });
  const directSources = files.map(file => ({ url: file.url, name: file.name, label: file.name, type: file.type, bitrate: file.bitrate, size: file.size, durationSeconds: file.durationSeconds, sha1: file.sha1 }));
  const selected = directSources.filter(source => source.bitrate > 0 && source.bitrate <= 5_000_000)
    .sort((a, b) => archivePlaybackRank(a) - archivePlaybackRank(b) || a.bitrate - b.bitrate)[0] || directSources[0];
  const prefix = source === "prelinger" ? "prelinger" : source === "opensource-movies" ? "osm" : source === "fedflix" ? "fedflix" : "ia";
  const collectionLabel = source === "prelinger" ? "Prelinger Archives" : source === "opensource-movies" ? "Open Source Movies" : source === "fedflix" ? "FedFlix / NARA" : "";
  return {
    provider: source, pageId: `${prefix}:${identifier}`, archiveIdentifier: identifier, sourceCollection: collectionLabel, title,
    pageUrl: `https://archive.org/details/${encodeURIComponent(identifier)}`, fileUrl: primary.url,
    directSources, selectedDirectSourceUrl: selected.url, durationSeconds: primary.durationSeconds,
    captions, englishCaptions: captions.filter(caption => caption.language === "en"), germanCaptions: captions.filter(caption => caption.language === "de"),
    size: primary.size, sha1: primary.sha1, mime: primary.name.toLowerCase().endsWith(".webm") ? "video/webm" : primary.name.toLowerCase().endsWith(".ogv") ? "video/ogg" : "video/mp4",
    creator, description, categories: [...collection, ...subjects], country: plain(metadata?.metadata?.location || metadata?.metadata?.coverage, 160),
    language: plain(metadata?.metadata?.language, 80), licenseName: license.name || plain(metadata?.metadata?.licenseurl, 180) || "Keine maschinenlesbare Freigabe",
    publishedAt: archivePublishedAt, publishedDateKind: archivePublishedAt ? "Upload auf archive.org" : "Datum unbekannt",
    archivePublishedAt, workDate: publicationDate,
    licenseId: license.id, licenseUrl, rightsSignalEligible: license.eligible, noDerivatives, technicallyEligible: true,
    attribution: creator ? `${creator} · ${title}` : title, contentSafety,
    usageTerms: "Die Internet-Archive-Angabe ist nur ein Suchsignal. Drittmaterial, Rechtekette und Twitch-/Kick-Weiterübertragung separat prüfen.",
    sources: directSources
  };
}

export async function searchInternetArchive(query, fetchImpl = fetch, options = {}) {
  const term = plain(query, 320);
  if (!term) throw new Error("Gib einen Suchbegriff ein.");
  const limit = Math.min(MAX_RESULTS, Math.max(1, Math.floor(Number(options.limit) || 10)));
  const startPage = Math.min(20, Math.max(1, Math.floor(Number(options.page) || 1)));
  const maxPages = options.fillQualified === true ? Math.min(MAX_FILL_PAGES, Math.max(1, Math.floor(Number(options.pages) || MAX_FILL_PAGES))) : 1;
  const minDurationSeconds = Math.max(5 * 60, Math.min(20 * 60, Math.floor(Number(options.minDurationSeconds) || 1200)));
  const records = [];
  const seenChecksums = new Set();
  const seenIds = new Set();
  const funnel = { pages: 0, raw: 0, durationFormatQualified: 0, missingLicenseSignal: 0, duplicates: 0 };
  for (let pageOffset = 0; pageOffset < maxPages && records.length < limit; pageOffset += 1) {
    const source = ["prelinger", "opensource-movies", "fedflix"].includes(options.source) ? options.source : "internet-archive";
    const scopedTerm = source === "prelinger" ? `collection:prelinger AND mediatype:movies AND ${term}`
      : source === "opensource-movies" ? `collection:opensource_movies AND mediatype:movies AND ${term}`
        : source === "fedflix" ? `collection:FedFlix AND mediatype:movies AND ${term}`
          : `mediatype:movies AND ${term}`;
    const params = new URLSearchParams({ q: scopedTerm, output: "json", rows: String(limit), page: String(startPage + pageOffset), "sort[]": "publicdate desc" });
    for (const field of ["identifier", "title", "creator", "licenseurl", "collection", "date", "publicdate"]) params.append("fl[]", field);
    const response = await fetchImpl(`${SEARCH_API}?${params}`, { headers: { "User-Agent": "EgoPlaceboBubbleBreaker/0.3 (local video discovery)", Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`Internet Archive antwortete mit HTTP ${response.status}.`);
    const data = await response.json();
    const docs = Array.isArray(data?.response?.docs) ? data.response.docs : [];
    funnel.pages += 1; funnel.raw += docs.length;
    if (!docs.length) break;
    for (const doc of docs) {
    const identifier = String(doc?.identifier || "");
    if (!/^[A-Za-z0-9._-]{1,120}$/.test(identifier) || seenIds.has(identifier)) continue;
    seenIds.add(identifier);
    const metadataResponse = await fetchImpl(`${METADATA_API}${encodeURIComponent(identifier)}`, { headers: { "User-Agent": "EgoPlaceboBubbleBreaker/0.3 (local video discovery)", Accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
    if (!metadataResponse.ok) continue;
    const record = normalizeArchiveItem(doc, await metadataResponse.json(), source, minDurationSeconds);
    if (record) {
      funnel.durationFormatQualified += 1;
      if (!record.rightsSignalEligible) funnel.missingLicenseSignal += 1;
      if (record.sha1 && seenChecksums.has(record.sha1.toLowerCase())) funnel.duplicates += 1;
      else {
        records.push(record);
        if (record.sha1) seenChecksums.add(record.sha1.toLowerCase());
      }
    }
    if (records.length >= limit) break;
    await new Promise(resolve => setTimeout(resolve, 250));
    }
    if (docs.length < limit) break;
  }
  Object.defineProperty(records, "funnel", { value: funnel, enumerable: false });
  return records;
}

export async function scrapeInternetArchiveCollection(query, fetchImpl = fetch, options = {}) {
  const term = plain(query, 320);
  if (!term) throw new Error("Gib einen Suchbegriff ein.");
  const source = ["prelinger", "opensource-movies", "fedflix"].includes(options.source) ? options.source : "internet-archive";
  const count = Math.min(100, Math.max(10, Math.floor(Number(options.batchSize) || 50)));
  const maxItems = Math.min(200, Math.max(1, Math.floor(Number(options.limit) || 25)));
  const minDurationSeconds = Math.max(5 * 60, Math.min(20 * 60, Math.floor(Number(options.minDurationSeconds) || 1200)));
  const knownPages = options.knownPages instanceof Set ? options.knownPages : new Set();

  const scopedTerm = source === "prelinger" ? `collection:prelinger AND mediatype:movies AND ${term}`
    : source === "opensource-movies" ? `collection:opensource_movies AND mediatype:movies AND ${term}`
      : source === "fedflix" ? `collection:FedFlix AND mediatype:movies AND ${term}`
        : `mediatype:movies AND ${term}`;

  const records = [];
  const cursorsVisited = [];
  const funnel = { batches: 0, raw: 0, skippedKnown: 0, durationFormatQualified: 0, missingLicenseSignal: 0, duplicates: 0 };
  let cursor = typeof options.startCursor === "string" && options.startCursor.trim() ? options.startCursor.trim() : "";

  // Cursor loop without fixed 1-5 page limit; exits on cursor exhaustion, loop, or maxItems cap.
  while (records.length < maxItems) {
    const cursorKey = cursor ? `ia-cursor:${cursor.slice(0, 120)}` : `ia-cursor:start:${source}:${term.toLowerCase().slice(0, 60)}`;
    if (cursor && isKnownDiscoveryPage(knownPages, cursorKey)) {
      funnel.skippedKnown += 1;
      break;
    }

    const params = new URLSearchParams({
      q: scopedTerm,
      fields: "identifier,title,creator,licenseurl,collection,date,publicdate",
      count: String(count)
    });
    if (cursor) params.set("cursor", cursor);

    const response = await fetchImpl(`${SCRAPE_API}?${params}`, {
      headers: { "User-Agent": "EgoPlaceboBubbleBreaker/0.5 (local video discovery)", Accept: "application/json" },
      signal: AbortSignal.timeout(20_000)
    });
    if (!response.ok) throw new Error(`Internet Archive Scrape-API antwortete mit HTTP ${response.status}.`);
    const data = await response.json();
    const docs = Array.isArray(data?.items) ? data.items : [];
    funnel.batches += 1;
    funnel.raw += docs.length;
    rememberKnownDiscoveryPage(knownPages, cursorKey);
    if (cursor) cursorsVisited.push(cursor);

    if (!docs.length) break;

    for (const doc of docs) {
      if (records.length >= maxItems) break;
      const identifier = String(doc?.identifier || "");
      if (!/^[A-Za-z0-9._-]{1,120}$/.test(identifier)) continue;
      const prefix = source === "prelinger" ? "prelinger" : source === "opensource-movies" ? "osm" : source === "fedflix" ? "fedflix" : "ia";
      const pageKey = `${prefix}:${identifier}`;
      if (isKnownDiscoveryPage(knownPages, pageKey)) {
        funnel.skippedKnown += 1;
        continue;
      }

      const metadataResponse = await fetchImpl(`${METADATA_API}${encodeURIComponent(identifier)}`, {
        headers: { "User-Agent": "EgoPlaceboBubbleBreaker/0.5 (local video discovery)", Accept: "application/json" },
        signal: AbortSignal.timeout(15_000)
      });
      if (!metadataResponse.ok) {
        rememberKnownDiscoveryPage(knownPages, pageKey);
        continue;
      }
      const record = normalizeArchiveItem(doc, await metadataResponse.json(), source, minDurationSeconds);
      if (!record) {
        rememberKnownDiscoveryPage(knownPages, pageKey);
        continue;
      }
      funnel.durationFormatQualified += 1;
      if (!record.rightsSignalEligible) funnel.missingLicenseSignal += 1;
      if (isKnownDiscoveryPage(knownPages, record.pageId, record.sha1)) {
        funnel.duplicates += 1;
        rememberKnownDiscoveryPage(knownPages, record.pageId, record.sha1);
        continue;
      }
      rememberKnownDiscoveryPage(knownPages, record.pageId, record.sha1);
      records.push(record);
    }

    const nextCursor = typeof data?.cursor === "string" ? data.cursor.trim() : "";
    if (!nextCursor || nextCursor === cursor) break;
    cursor = nextCursor;
  }

  Object.defineProperty(records, "funnel", { value: funnel, enumerable: false });
  Object.defineProperty(records, "cursorsVisited", { value: cursorsVisited, enumerable: false });
  return records;
}

export const internetArchiveLimits = Object.freeze({ maxResults: MAX_RESULTS });
export const prelingerRightsPolicyUrl = "https://archivesupport.zendesk.com/hc/en-us/articles/360004715031-Prelinger-Archive";
