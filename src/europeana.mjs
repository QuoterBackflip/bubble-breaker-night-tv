import { assessSafeStreamMetadata } from "./safe-stream-filter.mjs";
import { isNoDerivativesLicense, isNonCommercialLicense } from "./license-policy.mjs";
import { isSafePublicHttpsVideoUrl } from "./url-safety.mjs";

const SEARCH_API = "https://api.europeana.eu/record/v2/search.json";
const MAX_RESULTS = 15;

function plain(value, max = 1000) {
  return String(value ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim().slice(0, max);
}

function firstText(value, max = 500) {
  if (Array.isArray(value)) return plain(value.find(v => typeof v === "string" && v.trim()) ?? value[0] ?? "", max);
  if (value && typeof value === "object") {
    const firstLang = Object.values(value).flat().find(v => typeof v === "string" && v.trim());
    return plain(firstLang || "", max);
  }
  return plain(value, max);
}

function parseLicense(rightsUrlValue) {
  const url = firstText(rightsUrlValue, 500);
  const lower = url.toLowerCase();
  if (!url) return { id: "", name: "", url: "", eligible: false, nonCommercial: false, noDerivatives: false };
  if (/\/by-nc|noncommercial|\/inc(?:$|\/)|\/ic-/i.test(lower)) {
    return { id: "", name: "Nicht-kommerziell / Eingeschränkt", url, eligible: false, nonCommercial: true, noDerivatives: false };
  }
  if (/creativecommons\.org\/publicdomain\/zero\/1\.0/i.test(lower)) {
    return { id: "CC0 1.0", name: "CC0 1.0", url, eligible: true, nonCommercial: false, noDerivatives: false };
  }
  if (/creativecommons\.org\/publicdomain\/mark\/1\.0|rightsstatements\.org\/vocab\/noc-/i.test(lower)) {
    return { id: "Public Domain / NoC", name: "Public Domain / No Known Copyright", url, eligible: true, nonCommercial: false, noDerivatives: false };
  }
  const ccMatch = lower.match(/creativecommons\.org\/licenses\/(by|by-sa|by-nd)\/(3\.0|4\.0)/i);
  if (ccMatch) {
    const kind = ccMatch[1].toUpperCase();
    return {
      id: `CC ${kind} ${ccMatch[2]}`,
      name: `CC ${kind} ${ccMatch[2]}`,
      url,
      eligible: true,
      nonCommercial: false,
      noDerivatives: kind === "BY-ND"
    };
  }
  return { id: "", name: url, url, eligible: false, nonCommercial: false, noDerivatives: false };
}

export function isSafeEuropeanaMediaUrl(value) {
  return isSafePublicHttpsVideoUrl(value, { requireVideoExtension: true });
}

function parseIsoDurationSeconds(raw) {
  if (Number.isFinite(Number(raw)) && Number(raw) > 0) return Number(raw);
  const text = String(raw || "").trim();
  const iso = text.match(/^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/i);
  if (iso && iso.slice(1).some(Boolean)) {
    return Number(iso[1] || 0) * 3600 + Number(iso[2] || 0) * 60 + Number(iso[3] || 0);
  }
  return null;
}

export function normalizeEuropeanaItem(item, minDurationSeconds = 20 * 60) {
  const id = String(item?.id || "").trim();
  if (!id || id.length > 180) return null;
  const license = parseLicense(item?.rights);
  if (license.nonCommercial || isNonCommercialLicense({ licenseUrl: license.url, licenseName: license.name, licenseId: license.id })) {
    return null;
  }

  const candidateUrls = [
    ...(Array.isArray(item?.edmIsShownBy) ? item.edmIsShownBy : [item?.edmIsShownBy]),
    ...(Array.isArray(item?.edmObject) ? item.edmObject : [item?.edmObject])
  ].map(v => String(v || "").trim()).filter(Boolean);

  const directMediaUrl = candidateUrls.find(isSafeEuropeanaMediaUrl);
  if (!directMediaUrl) return null;

  const durationSeconds = parseIsoDurationSeconds(
    item?.edmTimespan?.[0]?.end || item?.duration || item?.dcFormatDuration
  );
  if (durationSeconds != null && (durationSeconds < minDurationSeconds || durationSeconds > 150 * 60)) {
    return null;
  }

  const title = firstText(item?.title, 180) || id;
  const description = firstText(item?.dcDescription, 1200);
  const creator = firstText(item?.dcCreator, 240);
  const language = firstText(item?.language || item?.dcLanguage, 40);
  const country = firstText(item?.country, 120);
  const pageUrl = firstText(item?.guid || item?.edmIsShownAt, 500) || `https://www.europeana.eu/item${id.startsWith("/") ? id : `/${id}`}`;
  const contentSafety = assessSafeStreamMetadata({ title, description, categories: [firstText(item?.dataProvider, 80)].filter(Boolean) });
  const noDerivatives = license.noDerivatives || isNoDerivativesLicense({ licenseUrl: license.url, licenseName: license.name, licenseId: license.id });

  return {
    provider: "europeana",
    europeanaId: id,
    pageId: `eu:${id.replace(/^\/+/, "")}`,
    title,
    description,
    pageUrl,
    directMediaUrl,
    durationSeconds,
    mime: directMediaUrl.toLowerCase().endsWith(".webm") ? "video/webm" : "video/mp4",
    technicallyEligible: true,
    licenseName: license.name || "Europeana Lizenzhinweis prüfen",
    licenseId: license.id,
    licenseUrl: license.url,
    rightsSignalEligible: license.eligible,
    noDerivatives,
    creator,
    attribution: creator ? `${creator} · ${title}` : title,
    country,
    language,
    publishedAt: firstText(item?.timestamp_created || item?.year, 60),
    publishedDateKind: "Europeana-Metadaten",
    dataProvider: firstText(item?.dataProvider, 160),
    contentSafety,
    usageTerms: "Europeana-Suchtreffer bleibt bis zur manuellen Rechte-, Musik-, Personen- und Twitch-/Kick-Prüfung gesperrt."
  };
}

export async function searchEuropeanaVideos(query, fetchImpl = fetch, options = {}) {
  const term = plain(query, 320);
  if (!term) throw new Error("Gib einen Suchbegriff ein.");
  const apiKey = String(options.apiKey ?? process.env.EUROPEANA_API_KEY ?? "").trim();
  if (!apiKey) {
    throw new Error("Europeana benötigt EUROPEANA_API_KEY in der Server-Konfiguration.");
  }

  const limit = Math.min(MAX_RESULTS, Math.max(1, Math.floor(Number(options.limit) || 10)));
  const page = Math.max(1, Math.min(10, Math.floor(Number(options.page) || 1)));
  const start = (page - 1) * limit + 1;
  const minDurationSeconds = Math.max(5 * 60, Math.min(20 * 60, Math.floor(Number(options.minDurationSeconds) || 20 * 60)));

  const params = new URLSearchParams({
    wskey: apiKey,
    query: term,
    qf: "TYPE:VIDEO",
    reusability: "open",
    media: "true",
    profile: "rich",
    rows: String(limit),
    start: String(start)
  });

  const response = await fetchImpl(`${SEARCH_API}?${params}`, {
    headers: {
      Accept: "application/json",
      "User-Agent": "EgoPlaceboBubbleBreaker/0.5 (local video discovery)"
    },
    signal: AbortSignal.timeout(15_000)
  });
  if (!response.ok) throw new Error(`Europeana antwortete mit HTTP ${response.status}.`);
  const data = await response.json();
  const items = Array.isArray(data?.items) ? data.items : [];
  const results = [];
  for (const item of items) {
    const normalized = normalizeEuropeanaItem(item, minDurationSeconds);
    if (normalized) results.push(normalized);
  }
  return results.slice(0, limit);
}

export const europeanaLimits = Object.freeze({ maxResults: MAX_RESULTS });
