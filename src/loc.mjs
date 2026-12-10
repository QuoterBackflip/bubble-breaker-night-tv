import { assessSafeStreamMetadata } from "./safe-stream-filter.mjs";
import { isNoDerivativesLicense, isNonCommercialLicense } from "./license-policy.mjs";
import { isSafePublicHttpsVideoUrl } from "./url-safety.mjs";

const SEARCH_API = "https://www.loc.gov/film-and-videos/";
const MAX_RESULTS = 15;
const ALLOWED_LOC_MEDIA_HOSTS = ["loc.gov", "tile.loc.gov", "media.loc.gov", "cdn.loc.gov", "archive.org"];

function plain(value, max = 1000) {
  return String(value ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim().slice(0, max);
}

function firstText(value, max = 500) {
  if (Array.isArray(value)) return plain(value.find(Boolean) ?? "", max);
  return plain(value, max);
}

export function isSafeLocMediaUrl(value) {
  return isSafePublicHttpsVideoUrl(value, {
    allowedHosts: ALLOWED_LOC_MEDIA_HOSTS,
    requireVideoExtension: true
  });
}

function parseLocDurationSeconds(item) {
  const raw = item?.duration_seconds ?? item?.runtime_seconds;
  if (Number.isFinite(Number(raw)) && Number(raw) > 0) return Number(raw);
  const text = firstText(item?.item?.medium || item?.description || "", 300);
  const minMatch = text.match(/\b(\d{1,3})\s*(?:min\.?|minutes?)\b/i);
  if (minMatch) return Number(minMatch[1]) * 60;
  return null;
}

function collectResourceUrls(item) {
  const urls = [];
  if (Array.isArray(item?.resources)) {
    for (const res of item.resources) {
      if (typeof res?.video === "string") urls.push(res.video);
      if (typeof res?.url === "string") urls.push(res.url);
      if (Array.isArray(res?.files)) {
        for (const group of res.files) {
          const list = Array.isArray(group) ? group : [group];
          for (const file of list) {
            if (typeof file?.url === "string") urls.push(file.url);
          }
        }
      }
    }
  }
  return [...new Set(urls.map(u => String(u || "").trim()).filter(Boolean))];
}

function parseLocRights(item) {
  const rightsText = [
    ...(Array.isArray(item?.rights_advisory) ? item.rights_advisory : [item?.rights_advisory]),
    ...(Array.isArray(item?.rights) ? item.rights : [item?.rights])
  ].map(v => plain(v, 300)).filter(Boolean).join(" · ");
  const lower = rightsText.toLowerCase();
  const nonCommercial = isNonCommercialLicense({ licenseName: rightsText }) || /inc-nc|non-commercial only/i.test(lower);
  const noKnownRestrictions = /no known restrictions|public domain|free to use and reuse/i.test(lower);
  return {
    rightsText,
    nonCommercial,
    rightsSignalEligible: !nonCommercial && noKnownRestrictions,
    licenseName: noKnownRestrictions ? "No Known Copyright Restrictions (LoC-Hinweis)" : (rightsText || "LoC Rechtehinweis manuell prüfen")
  };
}

export function normalizeLocItem(item, minDurationSeconds = 20 * 60) {
  const rawId = String(item?.id || "").trim();
  if (!rawId) return null;
  const rights = parseLocRights(item);
  if (rights.nonCommercial) return null;

  const mediaCandidates = collectResourceUrls(item);
  const directMediaUrl = mediaCandidates.find(isSafeLocMediaUrl);
  if (!directMediaUrl) return null;

  const durationSeconds = parseLocDurationSeconds(item);
  if (durationSeconds != null && (durationSeconds < minDurationSeconds || durationSeconds > 150 * 60)) {
    return null;
  }

  const idSlug = rawId.replace(/^https?:\/\/(?:www\.)?loc\.gov/i, "").replace(/^\/+|\/+$/g, "");
  const title = firstText(item?.title, 180) || idSlug;
  const description = firstText(item?.description, 1200);
  const creator = firstText(item?.contributor, 240);
  const language = firstText(item?.language, 50);
  const pageUrl = /^https:\/\/www\.loc\.gov\//i.test(rawId) ? rawId : `https://www.loc.gov/item/${encodeURIComponent(idSlug)}/`;
  const contentSafety = assessSafeStreamMetadata({ title, description, categories: Array.isArray(item?.subject) ? item.subject : [] });

  return {
    provider: "loc",
    locId: idSlug,
    pageId: `loc:${idSlug}`,
    title,
    description,
    pageUrl,
    directMediaUrl,
    durationSeconds,
    mime: directMediaUrl.toLowerCase().endsWith(".webm") ? "video/webm" : "video/mp4",
    technicallyEligible: true,
    licenseName: rights.licenseName,
    licenseId: rights.rightsSignalEligible ? "LoC-NoKnownRestrictions" : "",
    licenseUrl: "https://www.loc.gov/legal/",
    rightsSignalEligible: rights.rightsSignalEligible,
    noDerivatives: isNoDerivativesLicense({ licenseName: rights.rightsText }),
    creator,
    attribution: creator ? `${creator} · ${title}` : title,
    country: firstText(item?.location, 120),
    language,
    publishedAt: firstText(item?.date, 60),
    publishedDateKind: "Library of Congress Datumsangabe",
    contentSafety,
    usageTerms: "Library-of-Congress-Hinweis ersetzt keine manuelle Rechte-, Musik-, Personen- und Twitch-/Kick-Prüfung."
  };
}

export async function searchLocVideos(query, fetchImpl = fetch, options = {}) {
  const term = plain(query, 320);
  if (!term) throw new Error("Gib einen Suchbegriff ein.");
  const limit = Math.min(MAX_RESULTS, Math.max(1, Math.floor(Number(options.limit) || 10)));
  const page = Math.max(1, Math.min(10, Math.floor(Number(options.page) || 1)));
  const minDurationSeconds = Math.max(5 * 60, Math.min(20 * 60, Math.floor(Number(options.minDurationSeconds) || 20 * 60)));

  const params = new URLSearchParams({
    fo: "json",
    q: term,
    c: String(limit),
    sp: String(page)
  });

  const response = await fetchImpl(`${SEARCH_API}?${params}`, {
    headers: {
      Accept: "application/json",
      "User-Agent": "EgoPlaceboBubbleBreaker/0.5 (local video discovery)"
    },
    signal: AbortSignal.timeout(15_000)
  });
  if (!response.ok) throw new Error(`Library of Congress antwortete mit HTTP ${response.status}.`);
  const data = await response.json();
  const items = Array.isArray(data?.results) ? data.results : [];
  const results = [];
  for (const item of items) {
    const normalized = normalizeLocItem(item, minDurationSeconds);
    if (normalized) results.push(normalized);
  }
  return results.slice(0, limit);
}

export const locLimits = Object.freeze({ maxResults: MAX_RESULTS });
