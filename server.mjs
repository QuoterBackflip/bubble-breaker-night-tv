import http from "node:http";
import fs from "node:fs/promises";
import { createReadStream, readFileSync, writeFileSync, chmodSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { canPlay, chooseDirectSource, DIRECT_STREAM_MAX_BITRATE, isSafeCccMediaUrl, isSafeCommonsMediaUrl, isSafeInternetArchiveMediaUrl } from "./src/stream-logic.mjs";
import { commonsLimits, crawlCommonsCategory, fetchCommonsSources, durationFitsDiscovery, searchCommons } from "./src/commons.mjs";
import { internetArchiveLimits, isSafeInternetArchiveCaptionUrl, scrapeInternetArchiveCollection, searchInternetArchive } from "./src/internet-archive.mjs";
import { isSafeNasaMediaUrl, nasaLimits, searchNasaVideos } from "./src/nasa.mjs";
import { cccMediaLimits, searchCccVideos } from "./src/ccc-media.mjs";
import { getPeerTubeInstances, isSafePeerTubeMediaUrl, peerTubeLimits, searchPeerTubeVideos } from "./src/peertube.mjs";
import { blenderOpenMovieLimits, isSafeBlenderMediaUrl, searchBlenderOpenMovies } from "./src/blender-open-movies.mjs";
import { europeanaLimits, isSafeEuropeanaMediaUrl, searchEuropeanaVideos } from "./src/europeana.mjs";
import { isSafeLocMediaUrl, locLimits, searchLocVideos } from "./src/loc.mjs";
import { openImagesAdapterStatus } from "./src/open-images.mjs";
import { scoreCandidateForReview } from "./src/candidate-ranking.mjs";
import { createNightlyScheduler, normalizeScheduleConfig } from "./src/night-scheduler.mjs";
import { createChatPollManager, sanitizeChannelName } from "./src/chat-poll.mjs";
import { toWebVtt } from "./src/subtitles.mjs";
import { createSearchRateLimiter } from "./src/search-rate-limit.mjs";
import { assessSafeStreamMetadata } from "./src/safe-stream-filter.mjs";
import { isNonCommercialLicense } from "./src/license-policy.mjs";
import { getAutoRightsEvidence } from "./src/rights-evidence.mjs";
import { canStageDiscoveryDuration, classifyDiscoveryDuration, isKnownDiscoveryPage, isWithinDiscoveryDurationWindow, rememberKnownDiscoveryPage, resolveDurationWindow } from "./src/discovery-state.mjs";
import { classifyVideoType, VIDEO_TYPES, videoTypeLabel } from "./src/video-taxonomy.mjs";
import { evaluateVideoQuality } from "./src/quality-gate.mjs";
import { buildNightProgram } from "./src/night-program.mjs";
import { defaultTuvReport, runAllSourceTuvChecks, runSourceTuvCheck, TUV_SOURCES } from "./src/source-tuv.mjs";
import { filterHistoryEntries, HISTORY_KINDS, normalizeHistory, normalizeWatchlist, recordHistoryEntry, resolveItemKey, toggleWatchlistItem } from "./src/user-collections.mjs";
import { resolvePlaybackPosition } from "./public/playback-sync.mjs";
import { createLiveStreamManager, defaultLiveSettings, normalizeLiveSettings, publicLiveSettings } from "./src/live-stream.mjs";
import { createTwitchAuthManager } from "./src/twitch-auth.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.DATA_DIR || path.join(root, "data");
const mediaDir = path.join(dataDir, "media");
const catalogPath = path.join(dataDir, "catalog.json");
const playbackPath = path.join(dataDir, "playback.json");
const watchlistPath = path.join(dataDir, "watchlist.json");
const historyPath = path.join(dataDir, "history.json");
const sourceTuvPath = path.join(dataDir, "source-tuv.json");
const nightProgramPath = path.join(dataDir, "night-program.json");
const nightSchedulePath = path.join(dataDir, "night-schedule.json");
const broadcastSettingsPath = path.join(dataDir, "broadcast-settings.json");
const discoveryCursorsPath = path.join(dataDir, "discovery-cursors.json");
const liveSettingsPath = path.join(dataDir, "live-settings.json");
const twitchAuthPath = path.join(dataDir, "twitch-auth.json");
const port = Number(process.env.PORT || 3000);
const mimeTypes = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml",
  ".mp4": "video/mp4", ".webm": "video/webm", ".ogv": "video/ogg", ".ogg": "video/ogg",
  ".mov": "video/quicktime", ".m4v": "video/x-m4v"
};

await fs.mkdir(mediaDir, { recursive: true });

async function loadCatalog() {
  try {
    const value = JSON.parse(await fs.readFile(catalogPath, "utf8"));
    return Array.isArray(value) ? value : [];
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function saveCatalog(items) {
  await fs.writeFile(catalogPath, `${JSON.stringify(items, null, 2)}\n`, "utf8");
}

async function migrateLegacyCatalog() {
  const items = await loadCatalog();
  let changed = false;
  const now = new Date().toISOString();
  for (const item of items) {
    if (isNonCommercialLicense(item) && (item.workflowArea !== "archive" || item.archiveReason !== "non-commercial-license" || item.discoveryDisposition !== "license-excluded" || item.status !== "blocked")) {
      item.workflowArea = "archive"; item.archiveReason = "non-commercial-license"; item.discoveryDisposition = "license-excluded";
      item.status = "blocked"; item.redistribution = false; item.archivedAt = now;
      item.blockedReason = "Nichtkommerzielle Lizenz (NC): aus dem Night-TV-Workflow ausgeschlossen.";
      changed = true;
    }
    const rejected = item.discoveryDisposition === "rejected" || item.archiveReason === "rejected";
    const licenseExcluded = item.discoveryDisposition === "license-excluded" || item.archiveReason === "non-commercial-license";
    if (rejected || licenseExcluded) {
      if (item.workflowArea !== "archive") { item.workflowArea = "archive"; changed = true; }
      continue;
    }
    if (item.workflowArea === "archive" || !item.workflowArea) {
      item.workflowArea = item.status === "approved" ? "library" : "review";
      delete item.workflowAreaBeforeArchive;
      delete item.archivedAt;
      delete item.archiveReason;
      changed = true;
    }
  }
  if (changed) {
    const backupDir = path.join(dataDir, "backups");
    await fs.mkdir(backupDir, { recursive: true });
    const backupPath = path.join(backupDir, `catalog.pre-no-archive-ui-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    try { await fs.access(backupPath); }
    catch { await fs.copyFile(catalogPath, backupPath); }
    await saveCatalog(items);
  }
}

await migrateLegacyCatalog();


let discoveryRunning = false;
let tuvRunning = false;
let discoveryRecords = new Map();
const discoverySearchLimiter = createSearchRateLimiter();

async function readJsonOrDefault(filePath, fallback) {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}

let collectionsMutation = Promise.resolve();
function serializeCollections(action) {
  const result = collectionsMutation.then(action, action);
  collectionsMutation = result.catch(() => {});
  return result;
}

async function loadWatchlist() {
  return normalizeWatchlist(await readJsonOrDefault(watchlistPath, []));
}
async function saveWatchlist(items) {
  const normalized = normalizeWatchlist(items);
  await fs.writeFile(watchlistPath, `${JSON.stringify(normalized, null, 2)}\n`, "utf8");
  return normalized;
}
async function loadHistory() {
  return normalizeHistory(await readJsonOrDefault(historyPath, []));
}
async function saveHistory(entries) {
  const normalized = normalizeHistory(entries);
  await fs.writeFile(historyPath, `${JSON.stringify(normalized, null, 2)}\n`, "utf8");
  return normalized;
}
async function appendHistory(entry) {
  return serializeCollections(async () => {
    const entries = await loadHistory();
    return saveHistory(recordHistoryEntry(entries, entry));
  });
}
async function loadSourceTuv() {
  const saved = await readJsonOrDefault(sourceTuvPath, null);
  const base = defaultTuvReport();
  if (!saved || !Array.isArray(saved.sources)) return base;
  const byId = new Map(saved.sources.map(src => [src.id, src]));
  return {
    updatedAt: saved.updatedAt || null,
    sources: base.sources.map(src => byId.get(src.id) || src)
  };
}
async function saveSourceTuv(report) {
  await fs.writeFile(sourceTuvPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return report;
}
async function loadNightProgramState() {
  const saved = await readJsonOrDefault(nightProgramPath, { skippedIds: [] });
  return { skippedIds: Array.isArray(saved?.skippedIds) ? saved.skippedIds.filter(id => typeof id === "string") : [] };
}
async function saveNightProgramState(state) {
  await fs.writeFile(nightProgramPath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  return state;
}

let scheduleConfig = normalizeScheduleConfig(await readJsonOrDefault(nightSchedulePath, {}));
async function saveScheduleConfig(nextConfig) {
  scheduleConfig = normalizeScheduleConfig(nextConfig);
  await fs.writeFile(nightSchedulePath, `${JSON.stringify(scheduleConfig, null, 2)}\n`, "utf8");
  return scheduleConfig;
}

const rawBroadcastSettings = await readJsonOrDefault(broadcastSettingsPath, { lowerThirdEnabled: true, bumperEnabled: true });
let broadcastSettings = {
  lowerThirdEnabled: rawBroadcastSettings?.lowerThirdEnabled !== false,
  bumperEnabled: rawBroadcastSettings?.bumperEnabled !== false
};
async function saveBroadcastSettings(nextSettings) {
  broadcastSettings = {
    lowerThirdEnabled: nextSettings?.lowerThirdEnabled !== false,
    bumperEnabled: nextSettings?.bumperEnabled !== false
  };
  await fs.writeFile(broadcastSettingsPath, `${JSON.stringify(broadcastSettings, null, 2)}\n`, "utf8");
  return broadcastSettings;
}

const savedKnownCursorList = await readJsonOrDefault(discoveryCursorsPath, []);
const knownDiscoveryCursors = new Set(Array.isArray(savedKnownCursorList) ? savedKnownCursorList.filter(v => typeof v === "string").slice(-5000) : []);
async function saveDiscoveryCursors() {
  await fs.writeFile(discoveryCursorsPath, `${JSON.stringify([...knownDiscoveryCursors].slice(-5000), null, 2)}\n`, "utf8");
}

function buildKnownCatalogSet(items) {
  const archivePrefix = entry => entry.provider === "prelinger" ? "prelinger" : entry.provider === "opensource-movies" ? "osm" : entry.provider === "fedflix" ? "fedflix" : "ia";
  return new Set(items.flatMap(item => [
    item.archiveIdentifier ? `${archivePrefix(item)}:${item.archiveIdentifier}` : String(item.commonsPageId || ""),
    item.cccGuid ? `ccc:${item.cccGuid}` : "",
    item.nasaId ? `nasa:${item.nasaId}` : "",
    item.europeanaId ? `eu:${String(item.europeanaId).replace(/^\/+/, "")}` : "",
    item.locId ? `loc:${item.locId}` : "",
    item.peerTubePageId || (item.peerTubeInstance && item.peerTubeUuid ? `pt:${new URL(item.peerTubeInstance).hostname}:${item.peerTubeUuid}` : ""),
    item.sourceSha1 ? `sha1:${String(item.sourceSha1).toLowerCase()}` : ""
  ].filter(Boolean)));
}

async function stageDiscoveryRecord(record, items, known, { shortAcceptedOverride = false, queryFallback = "", searchSessionId = "" } = {}) {
  const pageId = String(record?.pageId || "");
  if (!pageId || !record) return { pageId, outcome: "missing" };
  if (isNonCommercialLicense(record)) {
    return { pageId, title: record.title, outcome: "non-commercial-excluded", blockedReason: "Nichtkommerzielle Lizenzen (NC) sind von diesem Night-TV-Workflow ausgeschlossen." };
  }
  if (record.provider === "nasa" && !isSafeNasaMediaUrl(record.directMediaUrl)) {
    return { pageId, title: record.title, outcome: "discovery-only", blockedReason: "Keine direkte Videovorschau verfügbar." };
  }
  if (record.contentSafety?.state === "exclude") {
    return { pageId, title: record.title, outcome: "excluded", blockedReason: (record.contentSafety.reasons || []).join(" · ") };
  }
  if (known.has(pageId) || (record.sha1 && known.has(`sha1:${String(record.sha1).toLowerCase()}`))) {
    return { pageId, outcome: "duplicate" };
  }
  if (record.provider !== "nasa" && !canStageDiscoveryDuration(record.durationSeconds, shortAcceptedOverride)) {
    return {
      pageId,
      title: record.title,
      outcome: "duration-blocked",
      blockedReason: record.durationSeconds == null
        ? "Laufzeit unbekannt; nicht übernommen."
        : record.durationSeconds > 9_000 ? "Länger als 150 Minuten; nicht übernommen."
          : "Kürzer als 20 Minuten; nur mit ausdrücklicher Kurzvideo-Ausnahme übernehmbar."
    };
  }

  const id = randomUUID();
  const genre = boundedText(record.discoveryQuery || queryFallback, 80) || "International";
  const nowIso = new Date().toISOString();

  if (record.provider === "nasa") {
    const shortAccepted = Number.isFinite(Number(record.durationSeconds)) && Number(record.durationSeconds) > 0 && Number(record.durationSeconds) < 1_200 && shortAcceptedOverride;
    const item = {
      id, provider: "nasa", nasaId: record.nasaId, title: record.title, genre,
      source: "NASA Image and Video Library · individuelle Rechteprüfung erforderlich", workflowArea: "review",
      searchSessionId, status: "candidate", redistribution: false, file: "",
      originalPageUrl: record.pageUrl, directMediaUrl: record.directMediaUrl, thumbnailUrl: record.thumbnailUrl || "",
      width: record.width ?? null, height: record.height ?? null, mime: "video/mp4", creator: record.creator,
      attribution: record.attribution, licenseName: "NASA-Herkunft ist keine Rechtefreigabe; Rechte pro Asset prüfen", licenseUrl: record.licenseUrl || "",
      description: record.description, categories: record.categories, contentLabels: [], contentSafety: record.contentSafety,
      country: record.country || "", descriptionLanguage: record.language || "",
      videoType: record.videoType || classifyVideoType(record.categories),
      videoTypeEvidence: record.videoType && record.videoType !== "unknown" ? "NASA-Keywords" : "unbekannt",
      durationSeconds: record.durationSeconds, publishedAt: "", publishedDateKind: record.publishedDateKind, workDate: record.workDate,
      shortDurationException: shortAccepted,
      shortDurationExceptionReviewedAt: shortAccepted ? nowIso : "",
      durationState: record.durationSeconds ? "verified-by-source-metadata" : "unverified", directStreamState: "metadata-ready", rightsEvidenceUrl: "", rightsHolder: "", rightsNote: "",
      blockedReason: "Vor der Nutzerbestätigung Drittmaterial, Musik, Marken-, Persönlichkeits- und konkrete Twitch-/Kick-Rechte für dieses Asset prüfen. Ein Rechtebeleg-Link ist optional.",
      rightsEvidence: "", rightsReview: null, addedAt: nowIso
    };
    items.push(item); rememberKnownDiscoveryPage(known, pageId, "");
    return { pageId, id, title: item.title, outcome: "metadata-ready", blockedReason: item.blockedReason };
  }

  if (record.provider === "ccc-media") {
    const shortAccepted = record.durationSeconds < 1_200 && shortAcceptedOverride;
    const item = {
      id, provider: "ccc-media", cccGuid: record.cccGuid, title: record.title,
      genre, source: "CCC media.ccc.de · Lizenz individuell prüfen",
      workflowArea: "review", searchSessionId, status: "candidate", redistribution: false, file: "",
      originalPageUrl: record.pageUrl, directMediaUrl: record.directMediaUrl, mime: record.mime, creator: record.creator,
      attribution: record.attribution, licenseName: record.licenseName, licenseId: "", licenseUrl: "", description: record.description,
      categories: record.categories, contentLabels: [], contentSafety: record.contentSafety, country: record.country,
      descriptionLanguage: record.language, durationSeconds: record.durationSeconds, publishedAt: record.publishedAt,
      publishedDateKind: record.publishedDateKind, videoType: record.videoType || classifyVideoType(record.categories),
      shortDurationException: shortAccepted,
      shortDurationExceptionReviewedAt: shortAccepted ? nowIso : "",
      videoTypeEvidence: "CCC-API-Metadaten", durationState: "verified-by-source-metadata", directStreamState: "metadata-ready",
      blockedReason: "Vor der Nutzerbestätigung Bild-, Musik- und Drittrechte für dieses Video sowie Twitch-/Kick-Nutzung prüfen. Ein Lizenz-Link ist optional.",
      rightsEvidence: "", rightsEvidenceUrl: "", rightsHolder: "", rightsNote: "",
      rightsReview: null, addedAt: nowIso
    };
    items.push(item); rememberKnownDiscoveryPage(known, pageId, "");
    return { pageId, id, title: item.title, outcome: "metadata-ready", blockedReason: item.blockedReason };
  }

  if (["internet-archive", "prelinger", "opensource-movies", "fedflix"].includes(record.provider)) {
    const sourceText = record.provider === "prelinger"
      ? "Prelinger Archives · Internet Archive · noch ungeprüft"
      : record.provider === "opensource-movies"
        ? "Open Source Movies · Internet Archive · noch ungeprüft"
        : record.provider === "fedflix"
          ? "FedFlix / NARA · Internet Archive · noch ungeprüft"
          : "Internet Archive · noch ungeprüft";
    const item = {
      id, provider: record.provider, archiveIdentifier: record.archiveIdentifier, sourceCollection: record.sourceCollection || "", title: record.title,
      workflowArea: "review", searchSessionId,
      genre, source: sourceText,
      status: "candidate", redistribution: false, file: "", originalPageUrl: record.pageUrl, archivePageUrl: record.pageUrl,
      directMediaUrl: record.fileUrl, directSources: record.directSources,
      selectedDirectSourceUrl: chooseDirectSource({ ...record, archiveIdentifier: record.archiveIdentifier })?.url || "",
      captions: record.captions || record.germanCaptions || [], germanCaptions: record.germanCaptions || [],
      videoType: record.videoType || classifyVideoType(record.categories),
      videoTypeEvidence: record.videoType && record.videoType !== "unknown" ? "explizite Quellenkategorie" : "unbekannt",
      mime: record.mime, creator: record.creator, attribution: record.attribution, licenseName: record.licenseName,
      licenseId: record.licenseId, licenseUrl: record.licenseUrl, rightsSignalEligible: record.rightsSignalEligible === true, noDerivatives: record.noDerivatives === true, usageTerms: record.usageTerms, description: record.description,
      originalSize: record.size, sourceSha1: record.sha1, categories: record.categories, contentLabels: [], contentSafety: record.contentSafety,
      country: record.country, descriptionLanguage: record.language, durationSeconds: record.durationSeconds,
      publishedAt: record.publishedAt, publishedDateKind: record.publishedDateKind, archivePublishedAt: record.archivePublishedAt, workDate: record.workDate,
      shortDurationException: record.durationSeconds < 1_200 && shortAcceptedOverride,
      shortDurationExceptionReviewedAt: record.durationSeconds < 1_200 && shortAcceptedOverride ? nowIso : "",
      durationState: "verified-by-file-metadata", directStreamState: "metadata-ready",
      blockedReason: record.noDerivatives ? "CC BY-ND: nur unverändert und mit Attribution/Lizenzlink weitergeben; Lizenzbedingungen vor Freigabe bestätigen. Weitere Inhalts-, Musik-, Drittrechte- und Twitch-/Kick-Prüfung fehlt." : record.rightsSignalEligible ? "Direktstream bereit zur Prüfung. Inhalts- und Twitch-/Kick-Rechtefreigabe fehlen." : "Keine verlässliche maschinenlesbare Freigabe; Kandidat bleibt gesperrt.",
      licenseEvidenceUrl: record.licenseUrl || "", rightsEvidence: record.licenseUrl || record.pageUrl, rightsReview: null, addedAt: nowIso
    };
    items.push(item); rememberKnownDiscoveryPage(known, pageId, record.sha1);
    return { pageId, id, title: item.title, outcome: "metadata-ready", blockedReason: item.blockedReason };
  }

  if (["peertube", "blender-open-movies"].includes(record.provider)) {
    const shortAccepted = record.durationSeconds < 1_200 && shortAcceptedOverride;
    const item = {
      id, provider: record.provider, blenderMovieId: record.blenderMovieId || "", peerTubeUuid: record.peerTubeUuid, peerTubeInstance: record.peerTubeInstance,
      peerTubePageId: record.pageId, title: record.title, genre,
      source: record.provider === "blender-open-movies" ? "Blender Open Movies · offizieller PeerTube-Kanal · noch ungeprüft" : `PeerTube · ${new URL(record.peerTubeInstance).hostname} · noch ungeprüft`,
      workflowArea: "review", searchSessionId, status: "candidate", redistribution: false, file: "",
      originalPageUrl: record.originalPageUrl || record.pageUrl, archivePageUrl: record.pageUrl, directMediaUrl: record.directMediaUrl, mime: record.mime, creator: record.creator,
      attribution: record.attribution, licenseName: record.licenseName, licenseId: record.licenseId, licenseUrl: record.licenseUrl || "", rightsSignalEligible: record.rightsSignalEligible === true, licenseEvidenceUrl: record.rightsEvidenceUrl || record.licenseUrl || "", sourceLicenseLabel: record.sourceLicenseLabel || "", usageTerms: record.usageTerms || "", noDerivatives: record.noDerivatives === true,
      description: record.description, categories: record.categories, contentLabels: record.contentLabels, contentSafety: record.contentSafety,
      country: record.country, descriptionLanguage: record.language, durationSeconds: record.durationSeconds, publishedAt: record.publishedAt,
      publishedDateKind: record.publishedDateKind, videoType: record.videoType || classifyVideoType(record.categories),
      shortDurationException: shortAccepted,
      shortDurationExceptionReviewedAt: shortAccepted ? nowIso : "",
      videoTypeEvidence: "PeerTube-API-Metadaten", durationState: "verified-by-source-metadata", directStreamState: "metadata-ready",
      blockedReason: record.blockedReason, rightsEvidence: record.rightsEvidenceUrl || record.pageUrl, rightsReview: null, addedAt: nowIso
    };
    items.push(item); rememberKnownDiscoveryPage(known, pageId, "");
    return { pageId, id, title: item.title, outcome: "metadata-ready", blockedReason: item.blockedReason };
  }

  if (record.provider === "europeana" || record.provider === "loc") {
    const isEu = record.provider === "europeana";
    const shortAccepted = record.durationSeconds != null && record.durationSeconds < 1_200 && shortAcceptedOverride;
    const item = {
      id,
      provider: record.provider,
      ...(isEu ? { europeanaId: record.europeanaId } : { locId: record.locId }),
      title: record.title,
      genre,
      source: isEu ? `Europeana (${record.dataProvider || "EU-Archiv"}) · noch ungeprüft` : "Library of Congress · noch ungeprüft",
      workflowArea: "review",
      searchSessionId,
      status: "candidate",
      redistribution: false,
      file: "",
      originalPageUrl: record.pageUrl,
      directMediaUrl: record.directMediaUrl,
      mime: record.mime || "video/mp4",
      creator: record.creator || "",
      attribution: record.attribution || record.title,
      licenseName: record.licenseName || "",
      licenseId: record.licenseId || "",
      licenseUrl: record.licenseUrl || "",
      licenseEvidenceUrl: record.licenseUrl || "",
      rightsSignalEligible: record.rightsSignalEligible === true,
      noDerivatives: record.noDerivatives === true,
      usageTerms: record.usageTerms || "",
      description: record.description || "",
      categories: record.categories || [],
      contentLabels: [],
      contentSafety: record.contentSafety || { state: "review", label: "Prüfung erforderlich", reasons: [] },
      country: record.country || "",
      descriptionLanguage: record.language || "",
      videoType: record.videoType || classifyVideoType(record.categories),
      videoTypeEvidence: "Archiv-Metadaten",
      durationSeconds: record.durationSeconds ?? null,
      publishedAt: record.publishedAt || "",
      publishedDateKind: record.publishedDateKind || "",
      shortDurationException: shortAccepted,
      shortDurationExceptionReviewedAt: shortAccepted ? nowIso : "",
      durationState: record.durationSeconds ? "verified-by-source-metadata" : "unverified",
      directStreamState: "metadata-ready",
      blockedReason: record.usageTerms || "Direktstream bereit zur Prüfung. Inhalts-, Musik-, Dritt- und Twitch-/Kick-Rechte müssen einzeln bestätigt werden.",
      rightsEvidence: record.licenseUrl || record.pageUrl,
      rightsEvidenceUrl: "",
      rightsHolder: "",
      rightsNote: "",
      rightsReview: null,
      addedAt: nowIso
    };
    items.push(item); rememberKnownDiscoveryPage(known, pageId, "");
    return { pageId, id, title: item.title, outcome: "metadata-ready", blockedReason: item.blockedReason };
  }

  const item = {
    id, title: record.title, genre, source: "Wikimedia Commons · noch ungeprüft",
    workflowArea: "review", searchSessionId,
    status: "candidate", redistribution: false, file: "", commonsPageId: record.pageId,
    commonsPageUrl: record.pageUrl, directMediaUrl: record.fileUrl, mime: record.mime,
    creator: record.creator, credit: record.credit, attribution: record.attribution,
    licenseName: record.licenseName, licenseId: record.licenseId, licenseUrl: record.licenseUrl, rightsSignalEligible: record.rightsSignalEligible === true, noDerivatives: record.noDerivatives === true,
    usageTerms: record.usageTerms, description: record.description, originalSize: record.size,
    categories: record.categories, contentLabels: record.contentLabels, contentSafety: record.contentSafety,
    videoType: record.videoType || classifyVideoType(record.categories),
    videoTypeEvidence: record.videoType && record.videoType !== "unknown" ? "explizite Quellenkategorie" : "unbekannt",
    country: record.country, descriptionLanguage: record.descriptionLanguage,
    publishedAt: record.publishedAt, publishedDateKind: record.publishedDateKind,
    sourceTimestamp: record.timestamp, sourceSha1: record.sha1,
    shortDurationException: record.durationSeconds < 1_200 && shortAcceptedOverride,
    shortDurationExceptionReviewedAt: record.durationSeconds < 1_200 && shortAcceptedOverride ? nowIso : "",
    technicalMetadata: null, directStreamState: "not-checked", blockedReason: record.noDerivatives ? "CC BY-ND: nur unverändert und mit Attribution/Lizenzlink weitergeben; Lizenzbedingungen vor Freigabe bestätigen." : "Noch nicht einzeln geprüft.",
    rightsEvidence: record.licenseUrl || record.pageUrl, rightsReview: null, addedAt: nowIso
  };
  if (!record.technicallyEligible) item.blockedReason = "Kein unterstütztes, direkt abspielbares Videoformat oder kein direkter Dateilink.";
  else if (!record.rightsSignalEligible) item.blockedReason = "Kein unterstützter maschinenlesbarer Lizenzhinweis; bleibt gesperrt.";
  else {
    try {
      const sources = await fetchCommonsSources(record, fetch);
      if (!sources.length) throw new Error("Commons hat keine unterstützte HTTPS-Videoquelle geliefert.");
      item.directSources = sources;
      item.selectedDirectSourceUrl = chooseDirectSource({ ...item, directSources: sources })?.url || "";
      item.width = record.width; item.height = record.height; item.durationSeconds = record.durationSeconds;
      item.directStreamState = "metadata-ready";
      item.blockedReason = record.noDerivatives
        ? "CC BY-ND: nur unverändert und mit Attribution/Lizenzlink weitergeben; Lizenzbedingungen vor Freigabe bestätigen. Inhalts-, Musik-, Drittrechte- und Twitch-/Kick-Prüfung fehlen."
        : "Direktstream bereit zur Prüfung. Es wurde keine Videodatei heruntergeladen; Inhalts- und Rechtefreigabe fehlen.";
    } catch (error) {
      item.directStreamState = "blocked"; item.blockedReason = boundedText(error.message, 240) || "Commons-Varianten konnten nicht geladen werden.";
    }
  }
  items.push(item); rememberKnownDiscoveryPage(known, pageId, record.sha1);
  return { pageId, id, title: item.title, outcome: item.directStreamState, blockedReason: item.blockedReason };
}

const chatPoll = createChatPollManager();
const nightScheduler = createNightlyScheduler({
  getConfig: () => scheduleConfig,
  saveConfig: saveScheduleConfig,
  executeDiscoveryRun: async (config) => {
    const items = await loadCatalog();
    const known = buildKnownCatalogSet(items);
    const minSeconds = config.includeShort5To20 ? 300 : 1200;
    const stats = { staged: 0, duplicate: 0, outside: 0, unknown: 0, noRightsSignal: 0, excluded: 0, unsupported: 0, failures: 0 };
    const sourceErrors = [];
    const candidates = [];

    for (const src of config.sources) {
      try {
        let found = [];
        if (["internet-archive", "opensource-movies", "fedflix", "prelinger"].includes(src)) {
          found = await searchInternetArchive(config.query, fetch, { limit: 10, page: 1, source: src, fillQualified: true, pages: 5, minDurationSeconds: minSeconds });
        } else if (src === "ccc-media") {
          found = await searchCccVideos(config.query, fetch, { limit: 10, page: 1, fillQualified: true, pages: 5, minDurationSeconds: minSeconds });
        } else if (src === "peertube") {
          found = await searchPeerTubeVideos(config.query, fetch, { limit: 10, page: 1, pages: 3, minDurationSeconds: minSeconds });
        } else if (src === "blender-open-movies") {
          found = await searchBlenderOpenMovies(config.query, fetch, { limit: 5 });
        } else if (src === "europeana") {
          found = await searchEuropeanaVideos(config.query, fetch, { limit: 10, page: 1, minDurationSeconds: minSeconds });
        } else if (src === "loc") {
          found = await searchLocVideos(config.query, fetch, { limit: 10, page: 1, minDurationSeconds: minSeconds });
        } else {
          found = await searchCommons(config.query, fetch, { limit: 10, passes: 2, page: 1, fillQualified: true, ccRestreamOnly: src === "commons-cc", minDurationSeconds: minSeconds });
        }
        for (const rec of found) candidates.push({ ...rec, provider: src, discoveryQuery: config.query });
      } catch (err) {
        stats.failures += 1;
        sourceErrors.push(`${src}: ${err?.message || "Fehler"}`);
      }
    }

    let stagedCount = 0;
    let skippedDuplicates = 0;
    const stagedIds = [];
    for (const rec of candidates) {
      if (stagedCount >= 25) break;
      const outcome = await stageDiscoveryRecord(rec, items, known, {
        shortAcceptedOverride: false,
        queryFallback: config.query,
        searchSessionId: `nightly-${Date.now()}`
      });
      if (outcome.id) {
        stagedCount += 1;
        stats.staged += 1;
        stagedIds.push(outcome.id);
      } else if (outcome.outcome === "duplicate") {
        skippedDuplicates += 1;
        stats.duplicate += 1;
      } else if (outcome.outcome === "excluded") {
        stats.excluded += 1;
      } else if (outcome.outcome === "duration-blocked") {
        stats.outside += 1;
      } else {
        stats.unsupported += 1;
      }
    }
    if (stagedCount > 0) {
      await saveCatalog(items);
      for (const sid of stagedIds) {
        const stagedItem = items.find(entry => entry.id === sid);
        if (stagedItem) await appendHistory({ ...stagedItem, kind: "discovered", pageUrl: stagedItem.originalPageUrl || stagedItem.commonsPageUrl || stagedItem.archivePageUrl });
      }
    }
    return { stagedCount, skippedDuplicates, filterStats: stats, sourceErrors };
  }
});
nightScheduler.start();

let playbackState = { status: "stopped", updatedAt: new Date().toISOString(), error: "", itemId: null, currentTime: 0 };
let playbackOrder = [];
let playbackShuffle = false;
let playbackPlayed = [];
let playbackSessionId = randomUUID();
let playbackMutation = Promise.resolve();
const playbackEvents = new Map();
function serializePlayback(action) {
  const result = playbackMutation.then(action, action);
  playbackMutation = result.catch(() => {});
  return result;
}
function rememberPlaybackEvent(eventId, result) {
  if (!eventId) return;
  playbackEvents.set(eventId, result);
  if (playbackEvents.size > 1000) playbackEvents.delete(playbackEvents.keys().next().value);
}
try {
  const saved = JSON.parse(await fs.readFile(playbackPath, "utf8"));
  if (Array.isArray(saved.order)) playbackOrder = saved.order.filter(id => typeof id === "string");
  if (Array.isArray(saved.played)) playbackPlayed = saved.played.filter(id => typeof id === "string");
  playbackShuffle = saved.shuffle === true;
  if (saved.playback && ["playing", "paused", "stopped", "waiting", "error"].includes(saved.playback.status)) playbackState = saved.playback;
  if (typeof saved.sessionId === "string") playbackSessionId = saved.sessionId;
} catch (error) { if (error.code !== "ENOENT") throw error; }
let playbackWrite = Promise.resolve();
function savePlayback() {
  const snapshot = JSON.stringify({ playback: playbackState, order: playbackOrder, played: playbackPlayed, shuffle: playbackShuffle, sessionId: playbackSessionId }, null, 2) + "\n";
  playbackWrite = playbackWrite.then(() => fs.writeFile(playbackPath, snapshot, "utf8"));
  return playbackWrite;
}

function sendJson(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

async function readJsonBody(req, maxBytes = 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw Object.assign(new Error("JSON-Datei ist zu groß."), { statusCode: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw Object.assign(new Error("Ungültige JSON-Datei."), { statusCode: 400 }); }
}

function boundedText(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function sameHttpsUrl(first, second) {
  try { const a = new URL(first); const b = new URL(second); return a.protocol === "https:" && b.protocol === "https:" && a.href === b.href; }
  catch { return false; }
}

function isUnresolvedRightsEvidence(value) {
  const normalized = String(value || "").trim().toLocaleLowerCase("de-DE").replace(/[.!?]+$/g, "");
  return /^(unbekannt|unknown|unklar|ungekl[aä]rt|tbd|todo|sp[aä]ter pr[uü]fen|check later|not sure|wei[ßs] nicht|keine ahnung|offen)$/i.test(normalized);
}


function safeName(value) {
  return path.basename(value || "video").replace(/[\u0000-\u001f]/g, "").slice(0, 180) || "video";
}


async function serveMedia(req, res, name) {
  const filePath = path.join(mediaDir, name);
  let stat;
  try { stat = await fs.stat(filePath); } catch { res.writeHead(404).end("Media not found"); return; }
  const type = mimeTypes[path.extname(name).toLowerCase()] || "application/octet-stream";
  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) { res.writeHead(416).end(); return; }
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
    if (start > end || start >= stat.size) { res.writeHead(416).end(); return; }
    res.writeHead(206, { "Content-Type": type, "Content-Length": end - start + 1, "Accept-Ranges": "bytes", "Content-Range": `bytes ${start}-${end}/${stat.size}` });
    createReadStream(filePath, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { "Content-Type": type, "Content-Length": stat.size, "Accept-Ranges": "bytes" });
  createReadStream(filePath).pipe(res);
}

function describeBroadcastItem(item) {
  const direct = !item.file && Boolean((item.commonsPageId && isSafeCommonsMediaUrl(item.directMediaUrl)) || (item.archiveIdentifier && isSafeInternetArchiveMediaUrl(item.directMediaUrl)) || (item.cccGuid && isSafeCccMediaUrl(item.directMediaUrl)) || (item.nasaId && isSafeNasaMediaUrl(item.directMediaUrl)) || (item.europeanaId && isSafeEuropeanaMediaUrl(item.directMediaUrl)) || (item.locId && isSafeLocMediaUrl(item.directMediaUrl)) || (item.peerTubeUuid && (item.provider === "blender-open-movies" ? isSafeBlenderMediaUrl(item.directMediaUrl, item.peerTubeUuid) : isSafePeerTubeMediaUrl(item.directMediaUrl, item.peerTubeInstance))));
  const chosen = direct && !item.cccGuid && !item.peerTubeUuid && !item.nasaId && !item.europeanaId && !item.locId ? chooseDirectSource(item) : null;
  const mediaUrl = direct ? (item.cccGuid || item.peerTubeUuid || item.nasaId || item.europeanaId || item.locId ? item.directMediaUrl : chosen.url) : `/media/${encodeURIComponent(item.file)}`;
  const playbackAlternatives = direct && !item.cccGuid && !item.peerTubeUuid && !item.nasaId && !item.europeanaId && !item.locId ? (item.directSources || [])
    .filter(source => source.url !== chosen.url && Number.isFinite(Number(source.bitrate)) && Number(source.bitrate) > 0 && Number(source.bitrate) < Number(chosen.bitrate) && Number(source.bitrate) <= DIRECT_STREAM_MAX_BITRATE &&
      (item.commonsPageId ? isSafeCommonsMediaUrl(source.url) : isSafeInternetArchiveMediaUrl(source.url)))
    .sort((a, b) => Number(a.bitrate) - Number(b.bitrate))
    .map(source => ({ url: source.url, label: source.label || "niedrigere Qualität", bitrate: Number(source.bitrate) })) : [];
  const creatorText = item.attribution || item.credit || item.creator || "";
  const licenseText = [item.licenseId || item.licenseName || "", item.licenseUrl || ""].filter(Boolean).join(" · ") || item.source || "";
  const meta = {
    source: item.source || item.provider || "",
    creator: creatorText,
    license: licenseText,
    attribution: item.attribution || creatorText || ""
  };
  return { meta, entry: { id: item.id, title: item.title, genre: item.genre || "", mediaUrl,
    playbackAlternatives,
    captionsUrl: direct && item.archiveIdentifier && Array.isArray(item.captions) && item.captions.some(caption => caption.language === "en" && isSafeInternetArchiveCaptionUrl(caption.url, item.archiveIdentifier)) ? `/api/captions/${encodeURIComponent(item.id)}/en` : "",
    videoType: item.videoType || "unknown", videoTypeLabel: videoTypeLabel(item.videoType),
    streamMode: direct ? "direct-https" : "local", sourceLabel: chosen?.label || (item.cccGuid ? "CCC MP4" : item.peerTubeUuid ? "PeerTube MP4" : item.nasaId ? "NASA MP4" : item.europeanaId ? "Europeana MP4" : item.locId ? "Library of Congress MP4" : direct ? "Original" : "Lokale Datei"),
    estimatedBitrate: chosen?.bitrate ?? null, width: chosen?.width || item.width || null, height: chosen?.height || item.height || null,
    creator: creatorText, license: licenseText } };
}

// --- Live-Sendung an Twitch/Kick --------------------------------------------
// Streamschlüssel liegen nur lokal (Dateirechte 600) und verlassen den Server
// nie im Klartext. Gesendet wird ausschließlich die freigegebene Sendeliste.
let liveSettings = defaultLiveSettings();
try { liveSettings = normalizeLiveSettings(await readJsonOrDefault(liveSettingsPath, {}), defaultLiveSettings()); }
catch (error) { console.warn(`Live-Einstellungen ignoriert: ${error.message}`); }
async function saveLiveSettings(next) {
  liveSettings = next;
  await fs.writeFile(liveSettingsPath, `${JSON.stringify(liveSettings, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  await fs.chmod(liveSettingsPath, 0o600).catch(() => {});
}
let liveOrder = [];
async function nextLiveEntry(previousId) {
  const approved = (await loadCatalog()).filter(item => item.workflowArea === "send-list" && canPlay(item));
  if (!approved.length) return null;
  const ids = new Set(approved.map(item => item.id));
  liveOrder = liveOrder.filter(id => ids.has(id) && id !== previousId);
  if (!liveOrder.length) {
    liveOrder = approved.map(item => item.id).filter(id => id !== previousId || approved.length === 1);
    if (playbackShuffle) for (let i = liveOrder.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [liveOrder[i], liveOrder[j]] = [liveOrder[j], liveOrder[i]]; }
  }
  const item = approved.find(entry => entry.id === liveOrder.shift());
  if (!item) return null;
  const { meta, entry } = describeBroadcastItem(item);
  const local = entry.streamMode === "local";
  const input = local ? path.join(mediaDir, safeName(item.file)) : entry.mediaUrl;
  if (!local && !/^https:\/\//.test(input)) return null;
  return { id: item.id, title: item.title, topic: entry.genre || entry.videoTypeLabel || "Freigegebenes Programm", input, isRemote: !local,
    source: meta.source, creator: meta.creator, license: meta.license, attribution: meta.attribution };
}
const liveStream = createLiveStreamManager({
  nextEntry: nextLiveEntry,
  overlays: () => broadcastSettings,
  settings: () => liveSettings
});
// Twitch-Konto (OAuth Device Code Flow). Tokens nur lokal, Dateirechte 600.
const twitchAuth = createTwitchAuthManager({
  store: {
    load() {
      try { return JSON.parse(readFileSync(twitchAuthPath, "utf8")); } catch { return process.env.TWITCH_CLIENT_ID ? { clientId: process.env.TWITCH_CLIENT_ID.trim() } : null; }
    },
    save(account) {
      writeFileSync(twitchAuthPath, `${JSON.stringify(account || {}, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
      try { chmodSync(twitchAuthPath, 0o600); } catch {}
    }
  },
  async onStreamKey(key) {
    const twitch = liveSettings.destinations.twitch;
    if (twitch.streamKey === key && twitch.enabled) return;
    await saveLiveSettings(normalizeLiveSettings({ destinations: { twitch: { enabled: true, streamKey: key, ingestUrl: twitch.ingestUrl || "rtmp://live.twitch.tv/app" } } }, liveSettings));
  },
  async onDisconnect() {
    await saveLiveSettings(normalizeLiveSettings({ destinations: { twitch: { enabled: false, clearStreamKey: true } } }, liveSettings));
  }
});

for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => { liveStream.shutdown(); setTimeout(() => process.exit(0), 300); });

/** Schutz vor fremden Webseiten: Live-Aktionen nur mit JSON und vom eigenen Ursprung. */
function isSameOriginJsonRequest(req) {
  if (!String(req.headers["content-type"] || "").toLowerCase().startsWith("application/json")) return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

async function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  if (url.pathname === "/broadcast" || url.pathname === "/broadcast/") {
    const body = await fs.readFile(path.join(root, "public", "broadcast.html"));
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    res.end(body);
    return;
  }
  if (url.pathname === "/api/catalog" && req.method === "GET") {
    const items = await loadCatalog();
    return sendJson(res, 200, items.map(({ file, ...item }) => {
      const hasLocalFile = Boolean(file);
      const playable = canPlay({ ...item, file });
      return {
        ...item,
        hasLocalFile,
        playable,
        quality: evaluateVideoQuality({ ...item, hasLocalFile }),
        ranking: scoreCandidateForReview(item, items)
      };
    }));
  }
  if (url.pathname === "/api/watchlist" && req.method === "GET") {
    const items = await loadWatchlist();
    return sendJson(res, 200, { items });
  }
  if (url.pathname === "/api/watchlist/toggle" && req.method === "POST") {
    const body = await readJsonBody(req, 32 * 1024);
    let candidate = body?.item && typeof body.item === "object" ? body.item : null;
    if (!candidate && typeof body?.id === "string") {
      const catalog = await loadCatalog();
      const found = catalog.find(entry => entry.id === body.id);
      if (found) candidate = { ...found, pageUrl: found.originalPageUrl || found.commonsPageUrl || found.archivePageUrl };
    }
    if (!candidate) return sendJson(res, 400, { error: "Ungültiger Eintrag für die Merkliste." });
    return serializeCollections(async () => {
      const current = await loadWatchlist();
      const result = toggleWatchlistItem(current, candidate);
      await saveWatchlist(result.items);
      if (result.saved) {
        const currentHistory = await loadHistory();
        await saveHistory(recordHistoryEntry(currentHistory, { ...result.item, kind: "saved" }));
      }
      return sendJson(res, 200, { ok: true, saved: result.saved, item: result.item, items: result.items });
    });
  }
  if (url.pathname === "/api/history" && req.method === "GET") {
    const kind = String(url.searchParams.get("kind") || "all");
    if (kind !== "all" && !HISTORY_KINDS.includes(kind)) return sendJson(res, 400, { error: "Unbekannter Verlaufsfilter." });
    const all = await loadHistory();
    const counts = {
      all: all.length,
      played: all.filter(entry => entry.kind === "played").length,
      discovered: all.filter(entry => entry.kind === "discovered").length,
      saved: all.filter(entry => entry.kind === "saved").length,
      skipped: all.filter(entry => entry.kind === "skipped").length
    };
    return sendJson(res, 200, { kind, entries: filterHistoryEntries(all, kind), counts });
  }
  if (url.pathname === "/api/history" && req.method === "POST") {
    const body = await readJsonBody(req, 16 * 1024);
    if (!HISTORY_KINDS.includes(body?.kind)) return sendJson(res, 400, { error: "Ungültiger Verlaufstyp." });
    const entries = await appendHistory(body);
    return sendJson(res, 200, { ok: true, entries });
  }
  if (url.pathname === "/api/night-program" && req.method === "GET") {
    const [catalog, history, npState] = await Promise.all([loadCatalog(), loadHistory(), loadNightProgramState()]);
    const playedIds = new Set(history.filter(entry => entry.kind === "played" && entry.catalogId).map(entry => entry.catalogId));
    const program = buildNightProgram(catalog, { playedIds, skippedIds: npState.skippedIds });
    return sendJson(res, 200, { program, skippedIds: npState.skippedIds });
  }
  if (url.pathname === "/api/night-program/skip" && req.method === "POST") {
    const body = await readJsonBody(req, 8 * 1024);
    const id = boundedText(body?.id, 80);
    if (!id) return sendJson(res, 400, { error: "Video-ID erforderlich." });
    const reset = body?.reset === true;
    return serializeCollections(async () => {
      const npState = await loadNightProgramState();
      const catalog = await loadCatalog();
      const target = catalog.find(entry => entry.id === id);
      if (reset) {
        npState.skippedIds = [];
      } else {
        if (!npState.skippedIds.includes(id)) npState.skippedIds.push(id);
        if (target) {
          const hist = await loadHistory();
          await saveHistory(recordHistoryEntry(hist, { ...target, kind: "skipped", pageUrl: target.originalPageUrl || target.commonsPageUrl || target.archivePageUrl }));
        }
      }
      await saveNightProgramState(npState);
      const history = await loadHistory();
      const playedIds = new Set(history.filter(entry => entry.kind === "played" && entry.catalogId).map(entry => entry.catalogId));
      const program = buildNightProgram(catalog, { playedIds, skippedIds: npState.skippedIds });
      return sendJson(res, 200, { ok: true, program, skippedIds: npState.skippedIds });
    });
  }
  if (url.pathname === "/api/night-program/prepare-next" && req.method === "POST") {
    return serializePlayback(async () => {
      const [catalog, history, npState] = await Promise.all([loadCatalog(), loadHistory(), loadNightProgramState()]);
      const playedIds = new Set(history.filter(entry => entry.kind === "played" && entry.catalogId).map(entry => entry.catalogId));
      const program = buildNightProgram(catalog, { playedIds, skippedIds: npState.skippedIds });
      if (!program.items.length) return sendJson(res, 409, { error: "Keine freigegebenen Videos für das Nachtprogramm verfügbar." });
      const catalogById = new Map(catalog.map(item => [item.id, item]));
      let changed = false;
      for (const entry of program.items) {
        const item = catalogById.get(entry.id);
        if (item && canPlay(item) && item.workflowArea === "library") {
          item.workflowArea = "send-list";
          item.sendListAddedAt = item.sendListAddedAt || new Date().toISOString();
          changed = true;
        }
      }
      if (changed) await saveCatalog(catalog);
      playbackOrder = program.items.map(entry => entry.id).filter(id => id !== playbackState.itemId);
      await savePlayback();
      return sendJson(res, 200, { ok: true, order: playbackOrder, program });
    });
  }
  if (url.pathname === "/api/source-tuv" && req.method === "GET") {
    return sendJson(res, 200, await loadSourceTuv());
  }
  if (url.pathname === "/api/source-tuv/check" && req.method === "POST") {
    if (tuvRunning) return sendJson(res, 409, { error: "Ein Quellen-TÜV-Lauf ist bereits aktiv." });
    const body = await readJsonBody(req, 8 * 1024).catch(() => ({}));
    const requestedSource = boundedText(body?.source || "all", 60);
    const probeMedia = body?.probeMedia !== false;
    if (requestedSource !== "all" && !TUV_SOURCES.some(src => src.id === requestedSource)) {
      return sendJson(res, 400, { error: "Unbekannte Videoquelle für den Quellen-TÜV." });
    }
    tuvRunning = true;
    try {
      const current = await loadSourceTuv();
      if (requestedSource === "all") {
        const report = await runAllSourceTuvChecks(fetch, { probeMedia, delayMs: 250 });
        await saveSourceTuv(report);
        return sendJson(res, 200, report);
      }
      const checked = await runSourceTuvCheck(requestedSource, fetch, { probeMedia });
      const nextReport = {
        updatedAt: new Date().toISOString(),
        sources: current.sources.map(src => src.id === requestedSource ? checked : src)
      };
      await saveSourceTuv(nextReport);
      return sendJson(res, 200, nextReport);
    } finally {
      tuvRunning = false;
    }
  }
  if (url.pathname === "/api/discovery-sources" && req.method === "GET") {
    const catalog = JSON.parse(await fs.readFile(path.join(root, "data", "source-catalog.json"), "utf8"));
    const providerById = { "SRC-001": "internet-archive", "SRC-002": "commons", "SRC-003": "nasa", "SRC-007": "prelinger", "SRC-101": "ccc-media", "SRC-102": "blender-open-movies" };
    const sources = catalog.sources.filter(source => source.review?.adapterStatus?.startsWith("active-") && providerById[source.id])
      .map(source => ({ id: source.id, provider: providerById[source.id], name: source.name, adapterStatus: source.review.adapterStatus,
        discoveryOnly: source.review.adapterStatus === "active-discovery-only" }));
    const peerTubeCount = getPeerTubeInstances().length;
    sources.push(
      { id: "COMMONS-CC", provider: "commons-cc", name: "Wikimedia Commons · CC BY / CC BY-SA / CC0", adapterStatus: "active-manual-rate-limited", discoveryOnly: false },
      { id: "IA-OPENSOURCE-MOVIES", provider: "opensource-movies", name: "Open Source Movies (IA · CC/PD)", adapterStatus: "active-manual-rate-limited", discoveryOnly: false },
      { id: "IA-FEDFLIX", provider: "fedflix", name: "FedFlix / NARA (IA · Public Domain)", adapterStatus: "active-manual-rate-limited", discoveryOnly: false },
      { id: "PEERTUBE-PILOT", provider: "peertube", name: `PeerTube CC-Netzwerk · ${peerTubeCount} Instanzen (ohne NC)`, adapterStatus: "active-review-only", discoveryOnly: false }
    );
    const hasEuropeanaKey = Boolean(String(process.env.EUROPEANA_API_KEY || "").trim());
    const additionalAdapters = [
      { id: "EUROPEANA-VIDEO", provider: "europeana", name: "Europeana · Video (CC/PD, ohne NC)", enabled: hasEuropeanaKey, adapterStatus: hasEuropeanaKey ? "active-review-only" : "requires-api-key", requiresApiKey: true, discoveryOnly: false },
      { id: "LOC-FILM-VIDEO", provider: "loc", name: "Library of Congress · Film & Videos", enabled: true, adapterStatus: "active-review-only", requiresApiKey: false, discoveryOnly: false },
      { ...openImagesAdapterStatus, provider: "open-images" }
    ];
    return sendJson(res, 200, { sources, additionalAdapters, cataloguedLeads: catalog.cataloguedCount - 6, verifiedSourceCount: sources.length,
      broadcastReadyAdapters: sources.filter(source => !source.discoveryOnly && source.provider !== "peertube").length });
  }
  if (url.pathname === "/api/discovery-schedule" && req.method === "GET") {
    return sendJson(res, 200, { config: scheduleConfig, running: nightScheduler.isRunning() });
  }
  if (url.pathname === "/api/discovery-schedule" && req.method === "POST") {
    const body = await readJsonBody(req, 16 * 1024);
    const updated = await saveScheduleConfig({ ...scheduleConfig, ...body, runs: scheduleConfig.runs, lastRunAt: scheduleConfig.lastRunAt, lastRunDayKey: scheduleConfig.lastRunDayKey });
    return sendJson(res, 200, { ok: true, config: updated, running: nightScheduler.isRunning() });
  }
  if (url.pathname === "/api/discovery-schedule/run-now" && req.method === "POST") {
    const result = await nightScheduler.runOnce("manual-trigger");
    return sendJson(res, result.started ? 200 : 409, result);
  }
  if (url.pathname === "/api/chat-poll" && req.method === "GET") {
    return sendJson(res, 200, chatPoll.getStatus());
  }
  if (url.pathname === "/api/chat-poll/start" && req.method === "POST") {
    const body = await readJsonBody(req, 16 * 1024).catch(() => ({}));
    const status = chatPoll.start({
      twitchChannel: typeof body?.twitchChannel === "string" ? sanitizeChannelName(body.twitchChannel) : undefined,
      kickChannel: typeof body?.kickChannel === "string" ? sanitizeChannelName(body.kickChannel) : undefined,
      topics: Array.isArray(body?.topics) ? body.topics : undefined,
      connectIrc: body?.connectIrc !== false
    });
    return sendJson(res, 200, status);
  }
  if (url.pathname === "/api/chat-poll/stop" && req.method === "POST") {
    return sendJson(res, 200, chatPoll.stop());
  }
  if (url.pathname === "/api/chat-poll/vote" && req.method === "POST") {
    const body = await readJsonBody(req, 8 * 1024);
    const recorded = chatPoll.recordVote(body?.user, body?.choice);
    return sendJson(res, recorded ? 200 : 400, { ok: recorded, status: chatPoll.getStatus() });
  }
  if (url.pathname === "/api/chat-poll/apply-queue" && req.method === "POST") {
    return serializePlayback(async () => {
      const catalog = await loadCatalog();
      const reordered = chatPoll.applyWinnerToApprovedQueue(catalog);
      playbackOrder = reordered.map(item => item.id).filter(id => id !== playbackState.itemId);
      await savePlayback();
      const status = chatPoll.getStatus();
      return sendJson(res, 200, { ok: true, order: playbackOrder, winnerTopic: status.winnerTopic, status });
    });
  }
  if (url.pathname === "/api/playback" && req.method === "GET") return sendJson(res, 200, { ...playbackState, order: playbackOrder, shuffle: playbackShuffle, played: playbackPlayed, sessionId: playbackSessionId });
  if (url.pathname === "/api/playback/shuffle" && req.method === "POST") {
    const body = await readJsonBody(req, 8 * 1024);
    return serializePlayback(async () => {
      playbackShuffle = body?.shuffle === true;
      const approvedOrder = (await loadCatalog()).filter(item => item.workflowArea === "send-list" && canPlay(item)).map(item => item.id);
      playbackOrder = playbackOrder.filter(id => approvedOrder.includes(id));
      if (playbackShuffle) {
        for (let i = playbackOrder.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [playbackOrder[i], playbackOrder[j]] = [playbackOrder[j], playbackOrder[i]]; }
      } else playbackOrder.sort((a, b) => approvedOrder.indexOf(a) - approvedOrder.indexOf(b));
      await savePlayback();
      return sendJson(res, 200, { shuffle: playbackShuffle, order: playbackOrder });
    });
  }
  if (url.pathname === "/api/playback/next" && req.method === "POST") {
    const body = await readJsonBody(req, 8 * 1024);
    if (body?.sessionId && body.sessionId !== playbackSessionId) return sendJson(res, 409, { error: "Wiedergabesitzung ist veraltet.", sessionId: playbackSessionId });
    if (body?.eventId && playbackEvents.has(body.eventId)) return sendJson(res, 200, playbackEvents.get(body.eventId));
    return serializePlayback(async () => {
    if (body?.eventId && playbackEvents.has(body.eventId)) return sendJson(res, 200, playbackEvents.get(body.eventId));
    const catalog = await loadCatalog();
    const approved = catalog.filter(item => item.workflowArea === "send-list" && canPlay(item));
    if (typeof body?.shuffle === "boolean") playbackShuffle = body.shuffle;
    const allowed = new Set(approved.map(item => item.id));
    playbackOrder = playbackOrder.filter(id => allowed.has(id) && id !== playbackState.itemId && !playbackPlayed.includes(id));
    if (!playbackOrder.length) {
      let batch = approved.filter(item => item.id !== playbackState.itemId && !playbackPlayed.includes(item.id));
      if (!batch.length) { playbackPlayed = []; batch = approved.filter(item => item.id !== playbackState.itemId); }
      if (playbackShuffle) {
        for (let i = batch.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [batch[i], batch[j]] = [batch[j], batch[i]]; }
      }
      playbackOrder = batch.map(item => item.id);
    }
    const itemId = playbackOrder.shift() || null;
    if (!itemId) {
      playbackState = { ...playbackState, status: "waiting", updatedAt: new Date().toISOString(), error: "", itemId: null, currentTime: 0 };
      const result = { item: null, order: [], shuffle: playbackShuffle, playback: playbackState, sessionId: playbackSessionId };
      rememberPlaybackEvent(body?.eventId, result); await savePlayback(); return sendJson(res, 200, result);
    }
    playbackState = { ...playbackState, status: "playing", updatedAt: new Date().toISOString(), error: "", itemId, currentTime: 0 };
    playbackPlayed.push(itemId);
    await savePlayback();
    const item = approved.find(entry => entry.id === itemId);
    const result = { item: { id: item.id, title: item.title, genre: item.genre || "" }, order: playbackOrder, shuffle: playbackShuffle, playback: playbackState, sessionId: playbackSessionId };
    rememberPlaybackEvent(body?.eventId, result);
    return sendJson(res, 200, result);
    });
  }
  if (url.pathname === "/api/playback" && req.method === "POST") {
    const body = await readJsonBody(req, 8 * 1024);
    if (!["playing", "paused", "stopped", "waiting", "error"].includes(body?.status)) return sendJson(res, 400, { error: "Ungültiger Wiedergabestatus." });
    const catalog = body.status === "playing" ? await loadCatalog() : null;
    const status = body.status === "playing" && !catalog.some(item => item.workflowArea === "send-list" && canPlay(item)) ? "waiting" : body.status;
    const itemId = typeof body.itemId === "string" && /^[0-9a-f-]{36}$/i.test(body.itemId) ? body.itemId : (body.status === "stopped" ? null : playbackState.itemId);
    if (itemId && body.status === "playing") {
      const approved = await loadCatalog();
      if (!approved.some(item => item.id === itemId && item.workflowArea === "send-list" && canPlay(item))) return sendJson(res, 409, { error: "Das aktuelle Video ist nicht mehr für die Sendeliste freigegeben." });
    }
    const currentTime = resolvePlaybackPosition({ status, itemId, previousStatus: playbackState.status, previousItemId: playbackState.itemId, previousTime: playbackState.currentTime, requestedTime: body.currentTime });
    playbackState = { status, updatedAt: new Date().toISOString(), error: boundedText(body.error, 240), itemId, currentTime };
    if (status === "stopped") { playbackOrder = []; playbackPlayed = []; playbackSessionId = randomUUID(); }
    await savePlayback();
    return sendJson(res, 200, playbackState);
  }
  if (url.pathname === "/api/broadcast/settings" && req.method === "POST") {
    const body = await readJsonBody(req, 8 * 1024);
    const updated = await saveBroadcastSettings({
      lowerThirdEnabled: body?.lowerThirdEnabled !== undefined ? Boolean(body.lowerThirdEnabled) : broadcastSettings.lowerThirdEnabled,
      bumperEnabled: body?.bumperEnabled !== undefined ? Boolean(body.bumperEnabled) : broadcastSettings.bumperEnabled
    });
    return sendJson(res, 200, { ok: true, ...updated });
  }
  if (url.pathname === "/api/live" && req.method === "GET") {
    return sendJson(res, 200, { settings: publicLiveSettings(liveSettings), status: liveStream.status(), ffmpeg: await liveStream.checkFfmpeg(), twitchAccount: twitchAuth.status() });
  }
  if (url.pathname.startsWith("/api/live/") && req.method === "POST") {
    if (!isSameOriginJsonRequest(req)) return sendJson(res, 403, { error: "Live-Aktionen sind nur aus der lokalen Oberfläche erlaubt." });
    const body = await readJsonBody(req, 8 * 1024);
    try {
      if (url.pathname === "/api/live/settings") {
        if (["live", "starting"].includes(liveStream.status().status)) return sendJson(res, 409, { error: "Beende zuerst die Live-Sendung, bevor du die Ziele änderst." });
        await saveLiveSettings(normalizeLiveSettings(body, liveSettings));
        return sendJson(res, 200, { settings: publicLiveSettings(liveSettings) });
      }
      if (url.pathname === "/api/live/twitch/client-id") return sendJson(res, 200, { twitchAccount: await twitchAuth.setClientId(body?.clientId), settings: publicLiveSettings(liveSettings) });
      if (url.pathname === "/api/live/twitch/connect") return sendJson(res, 200, { twitchAccount: await twitchAuth.connect() });
      if (url.pathname === "/api/live/twitch/cancel") return sendJson(res, 200, { twitchAccount: twitchAuth.cancel() });
      if (url.pathname === "/api/live/twitch/disconnect") {
        if (["live", "starting"].includes(liveStream.status().status)) return sendJson(res, 409, { error: "Beende zuerst die Live-Sendung." });
        return sendJson(res, 200, { twitchAccount: await twitchAuth.disconnect(), settings: publicLiveSettings(liveSettings) });
      }
      if (url.pathname === "/api/live/start") {
        if (body?.confirmRights !== true) return sendJson(res, 400, { error: "Bitte bestätige, dass alle Videos auf der Sendeliste für Twitch und Kick freigegeben sind." });
        // Verknüpftes Twitch-Konto: aktuellen Streamschlüssel holen (falls er auf Twitch neu erzeugt wurde).
        if (twitchAuth.status().linked && liveSettings.destinations.twitch.enabled) {
          await twitchAuth.refreshStreamKey().catch(error => console.warn(`Twitch-Streamschlüssel nicht aufgefrischt: ${error.message}`));
        }
        return sendJson(res, 200, { status: await liveStream.start() });
      }
      if (url.pathname === "/api/live/stop") return sendJson(res, 200, { status: await liveStream.stop() });
      if (url.pathname === "/api/live/skip") return sendJson(res, 200, { skipped: liveStream.skip(), status: liveStream.status() });
    } catch (error) {
      return sendJson(res, error.statusCode || 400, { error: error.message });
    }
    return sendJson(res, 404, { error: "Unbekannte Live-Aktion." });
  }
  if (url.pathname === "/api/broadcast" && req.method === "GET") {
    const items = await loadCatalog();
    const itemMeta = {};
    const approved = items.filter(item => item.workflowArea === "send-list" && canPlay(item)).map(item => {
      const { meta, entry } = describeBroadcastItem(item);
      itemMeta[item.id] = meta;
      return entry;
    });
    return sendJson(res, 200, {
      items: approved,
      itemMeta,
      lowerThirdEnabled: broadcastSettings.lowerThirdEnabled,
      bumperEnabled: broadcastSettings.bumperEnabled,
      playback: { ...playbackState, order: playbackOrder, shuffle: playbackShuffle, played: playbackPlayed, sessionId: playbackSessionId }
    });
  }
  const captionsMatch = /^\/api\/captions\/([0-9a-f-]{36})\/en$/.exec(url.pathname);
  if (captionsMatch && req.method === "GET") {
    const item = (await loadCatalog()).find(entry => entry.id === captionsMatch[1] && canPlay(entry));
    const caption = item?.captions?.find(entry => entry.language === "en" && isSafeInternetArchiveCaptionUrl(entry.url, item.archiveIdentifier));
    if (!item || !caption) return sendJson(res, 404, { error: "Keine englischen Originaluntertitel gefunden. Audio-Transkription oder Übersetzung ist nicht aktiviert." });
    const response = await fetch(caption.url, { headers: { Accept: "text/plain,text/vtt,*/*;q=0.1" }, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return sendJson(res, 502, { error: "Untertitelquelle ist momentan nicht erreichbar." });
    const length = Number(response.headers.get("content-length"));
    if (Number.isFinite(length) && length > 5 * 1024 * 1024) return sendJson(res, 413, { error: "Untertiteldatei überschreitet 5 MB." });
    const raw = await response.text();
    if (Buffer.byteLength(raw, "utf8") > 5 * 1024 * 1024) return sendJson(res, 413, { error: "Untertiteldatei überschreitet 5 MB." });
    const vtt = toWebVtt(raw, caption.format);
    res.writeHead(200, { "Content-Type": "text/vtt; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    return res.end(vtt);
  }
  if (url.pathname === "/api/discover" && req.method === "POST") {
    if (discoveryRunning) return sendJson(res, 409, { error: "Ein Discovery-Lauf ist bereits aktiv." });
    const body = await readJsonBody(req, 8 * 1024);
    const query = boundedText(body?.query, 320);
    if (!query) return sendJson(res, 400, { error: "Gib einen Suchbegriff ein." });
    const source = ["commons", "commons-cc", "internet-archive", "opensource-movies", "fedflix", "prelinger", "blender-open-movies", "nasa", "ccc-media", "peertube", "europeana", "loc"].includes(body?.source) ? body.source : "commons";
    const requestedVideoType = String(body?.videoType || "all");
    if (requestedVideoType !== "all" && !VIDEO_TYPES.some(type => type.id === requestedVideoType)) return sendJson(res, 400, { error: "Unbekannte Videoart." });
    const includeShort5To20 = body?.includeShort5To20 === true;
    const durationWindow = resolveDurationWindow(includeShort5To20);
    const limit = Number(body?.limit ?? 10);
    const passes = Number(body?.passes ?? 1);
    const page = Number(body?.page ?? 1);
    const archiveFamily = ["internet-archive", "opensource-movies", "fedflix", "prelinger"];
    const maxLimit = archiveFamily.includes(source) ? internetArchiveLimits.maxResults : source === "blender-open-movies" ? blenderOpenMovieLimits.maxResults : source === "nasa" ? nasaLimits.maxResults : source === "ccc-media" ? cccMediaLimits.maxResults : source === "peertube" ? peerTubeLimits.maxResults : source === "europeana" ? europeanaLimits.maxResults : source === "loc" ? locLimits.maxResults : commonsLimits.maxResults;
    if (!Number.isInteger(limit) || limit < 1 || limit > maxLimit || !Number.isInteger(passes) || passes < 1 || passes > ([...archiveFamily, "blender-open-movies", "nasa", "ccc-media", "peertube", "europeana", "loc"].includes(source) ? 1 : commonsLimits.maxSearchPasses) || !Number.isInteger(page) || page < 1 || page > 20) {
      return sendJson(res, 400, { error: `Treffer je Durchlauf: 1–${commonsLimits.maxResults}; Durchläufe: 1–${commonsLimits.maxSearchPasses}.` });
    }
    if (!discoverySearchLimiter.allow()) {
      return sendJson(res, 429, { error: "Suchpause: maximal 6 Starts pro Minute, mit mindestens 2 Sekunden Abstand." });
    }
    discoveryRunning = true;
    try {
      if (archiveFamily.includes(source)) {
        const useScrapeCursor = body?.useScrapeCursor === true;
        const found = useScrapeCursor
          ? await scrapeInternetArchiveCollection(query, fetch, { limit, source, minDurationSeconds: durationWindow.minSeconds, knownPages: knownDiscoveryCursors })
          : await searchInternetArchive(query, fetch, { limit, page, source, fillQualified: true, pages: 5, minDurationSeconds: durationWindow.minSeconds });
        if (useScrapeCursor) await saveDiscoveryCursors();
        for (const record of found) discoveryRecords.set(record.pageId, { ...record, discoveryQuery: query });
        while (discoveryRecords.size > 5_000) discoveryRecords.delete(discoveryRecords.keys().next().value);
        const items = await loadCatalog();
        const archivePrefix = entry => entry.provider === "prelinger" ? "prelinger" : entry.provider === "opensource-movies" ? "osm" : entry.provider === "fedflix" ? "fedflix" : "ia";
        const known = new Set();
        for (const item of items) {
          const pageKey = item.archiveIdentifier ? `${archivePrefix(item)}:${item.archiveIdentifier}` : item.commonsPageId ? String(item.commonsPageId) : "";
          rememberKnownDiscoveryPage(known, pageKey, item.sourceSha1 || "");
        }
        const records = found.map(record => ({ ...record, videoType: classifyVideoType(record.categories) })).filter(record => requestedVideoType === "all" || record.videoType === requestedVideoType);
        return sendJson(res, 200, { found: records.length, query, source, videoTypeFilter: requestedVideoType, durationWindow, requestedLimit: limit, passes: 1, resultCap: limit, funnel: found.funnel, results: records.map(record => {
          const dto = {
            pageId: record.pageId, provider: source, title: record.title, pageUrl: record.pageUrl, directMediaUrl: record.fileUrl, sha1: record.sha1, creator: record.creator, videoType: record.videoType,
            country: record.country || "Nicht angegeben", language: record.language || "Nicht angegeben", description: record.description,
            categories: record.categories, contentLabels: [], contentSafety: record.contentSafety, licenseName: record.licenseName,
            licenseUrl: record.licenseUrl, attribution: record.attribution, durationSeconds: record.durationSeconds,
            size: record.size, mime: record.mime, technicallyEligible: record.technicallyEligible, rightsSignalEligible: record.rightsSignalEligible,
            publishedAt: record.publishedAt, publishedDateKind: record.publishedDateKind, archivePublishedAt: record.archivePublishedAt, workDate: record.workDate,
            alreadyAdded: known.has(record.pageId) || Boolean(record.sha1 && known.has(`sha1:${record.sha1.toLowerCase()}`)), discoveryDisposition: "", durationState: classifyDiscoveryDuration(record.durationSeconds),
            shortDurationWindowEligible: Number.isFinite(Number(record.durationSeconds)) && Number(record.durationSeconds) >= 300 && Number(record.durationSeconds) < 1200,
            durationFits: isWithinDiscoveryDurationWindow(record.durationSeconds, includeShort5To20) && record.contentSafety.state !== "exclude"
          };
          return { ...dto, quality: evaluateVideoQuality(dto) };
        }), hiddenCount: found.filter(record => known.has(record.pageId)).length });
      }
      if (source === "blender-open-movies") {
        const found = await searchBlenderOpenMovies(query, fetch, { limit });
        for (const record of found) discoveryRecords.set(record.pageId, { ...record, discoveryQuery: query });
        while (discoveryRecords.size > 5_000) discoveryRecords.delete(discoveryRecords.keys().next().value);
        const items = await loadCatalog();
        const known = new Set(items.map(item => item.blenderMovieId ? `blender:${item.blenderMovieId}` : "").filter(Boolean));
        const records = found.map(record => ({ ...record, videoType: classifyVideoType(record.categories) })).filter(record => requestedVideoType === "all" || record.videoType === requestedVideoType);
        return sendJson(res, 200, { found: records.length, query, source, videoTypeFilter: requestedVideoType, durationWindow, requestedLimit: limit, passes: 1, resultCap: limit, sourceErrors: found.sourceErrors || [],
          results: records.map(record => {
            const dto = { pageId: record.pageId, provider: source, blenderMovieId: record.blenderMovieId, peerTubeUuid: record.peerTubeUuid, peerTubeInstance: record.peerTubeInstance, title: record.title, pageUrl: record.pageUrl, directMediaUrl: record.directMediaUrl, mime: record.mime, creator: record.creator, attribution: record.attribution, videoType: record.videoType, description: record.description, categories: record.categories, contentSafety: record.contentSafety, licenseName: record.licenseName, licenseId: record.licenseId, licenseUrl: record.licenseUrl, rightsEvidenceUrl: record.rightsEvidenceUrl, sourceLicenseLabel: record.sourceLicenseLabel, usageTerms: record.usageTerms, blockedReason: record.blockedReason, durationSeconds: record.durationSeconds, technicallyEligible: record.technicallyEligible, rightsSignalEligible: record.rightsSignalEligible, publishedAt: record.publishedAt, publishedDateKind: record.publishedDateKind, durationState: classifyDiscoveryDuration(record.durationSeconds), shortDurationWindowEligible: Number.isFinite(Number(record.durationSeconds)) && Number(record.durationSeconds) >= 300 && Number(record.durationSeconds) < 1200, durationFits: isWithinDiscoveryDurationWindow(record.durationSeconds, includeShort5To20) && record.contentSafety.state !== "exclude", alreadyAdded: known.has(record.pageId) };
            return { ...dto, quality: evaluateVideoQuality(dto) };
          }) });
      }
      if (source === "nasa") {
        const found = await searchNasaVideos(query, fetch, { limit, page });
        for (const record of found) discoveryRecords.set(record.pageId, { ...record, discoveryQuery: query });
        while (discoveryRecords.size > 5_000) discoveryRecords.delete(discoveryRecords.keys().next().value);
        const items = await loadCatalog();
        const known = new Set(items.map(item => item.nasaId ? `nasa:${item.nasaId}` : "").filter(Boolean));
        const records = found.map(record => ({ ...record, videoType: classifyVideoType(record.categories) })).filter(record => requestedVideoType === "all" || record.videoType === requestedVideoType);
        return sendJson(res, 200, { found: records.length, query, source, videoTypeFilter: requestedVideoType, durationWindow, requestedLimit: limit, passes: 1, resultCap: limit,
        results: records.map(record => {
            const dto = { pageId: record.pageId, provider: source, title: record.title, pageUrl: record.pageUrl, directMediaUrl: record.directMediaUrl,
              thumbnailUrl: record.thumbnailUrl || "", width: record.width ?? null, height: record.height ?? null,
              creator: record.creator, videoType: record.videoType, country: record.country, language: record.language || "Nicht angegeben", description: record.description,
              categories: record.categories, contentLabels: [], contentSafety: record.contentSafety, licenseName: record.licenseName, licenseUrl: record.licenseUrl,
              attribution: record.attribution, durationSeconds: record.durationSeconds, size: null, mime: record.mime, technicallyEligible: record.technicallyEligible, rightsSignalEligible: false,
              publishedAt: "", publishedDateKind: record.publishedDateKind, workDate: record.workDate, discoveryOnly: record.discoveryOnly,
              mediaSourceState: record.mediaSourceState, discoveryDisposition: "", durationState: classifyDiscoveryDuration(record.durationSeconds),
              shortDurationWindowEligible: Number.isFinite(Number(record.durationSeconds)) && Number(record.durationSeconds) >= 300 && Number(record.durationSeconds) < 1200,
              durationFits: isWithinDiscoveryDurationWindow(record.durationSeconds, includeShort5To20) && record.contentSafety.state !== "exclude", alreadyAdded: known.has(record.pageId) };
            return { ...dto, quality: evaluateVideoQuality(dto) };
          }) ,
          hiddenCount: found.filter(record => known.has(record.pageId)).length,
          note: "NASA-Treffer mit direkter HTTPS-MP4-Quelle können zur Sichtung, Inhaltsprüfung und manuellen Rechteprüfung übernommen werden; Treffer ohne MP4 bleiben informativ." });
      }
      if (source === "ccc-media") {
        const found = await searchCccVideos(query, fetch, { limit, page, fillQualified: true, pages: 5, minDurationSeconds: durationWindow.minSeconds });
        for (const record of found) discoveryRecords.set(record.pageId, { ...record, discoveryQuery: query });
        while (discoveryRecords.size > 5_000) discoveryRecords.delete(discoveryRecords.keys().next().value);
        const items = await loadCatalog();
        const known = new Set(items.map(item => item.cccGuid ? `ccc:${item.cccGuid}` : "").filter(Boolean));
        const records = found.map(record => ({ ...record, videoType: classifyVideoType(record.categories) })).filter(record => requestedVideoType === "all" || record.videoType === requestedVideoType);
        return sendJson(res, 200, { found: records.length, query, source, videoTypeFilter: requestedVideoType, durationWindow, requestedLimit: limit, passes: 1, resultCap: limit, funnel: found.funnel,
          results: records.map(record => {
            const dto = { pageId: record.pageId, provider: source, title: record.title, pageUrl: record.pageUrl, directMediaUrl: record.directMediaUrl,
              creator: record.creator, videoType: record.videoType, country: record.country, language: record.language, description: record.description,
              categories: record.categories, contentLabels: [], contentSafety: record.contentSafety, licenseName: record.licenseName, licenseUrl: "",
              attribution: record.attribution, durationSeconds: record.durationSeconds, size: record.size, mime: record.mime, technicallyEligible: true,
              rightsSignalEligible: false, publishedAt: record.publishedAt, publishedDateKind: record.publishedDateKind, discoveryOnly: false,
              discoveryDisposition: "", durationState: classifyDiscoveryDuration(record.durationSeconds),
              shortDurationWindowEligible: Number.isFinite(Number(record.durationSeconds)) && Number(record.durationSeconds) >= 300 && Number(record.durationSeconds) < 1200,
              durationFits: isWithinDiscoveryDurationWindow(record.durationSeconds, includeShort5To20) && record.contentSafety.state !== "exclude", alreadyAdded: known.has(record.pageId) };
            return { ...dto, quality: evaluateVideoQuality(dto) };
          }),
          hiddenCount: found.filter(record => known.has(record.pageId)).length,
          note: "CCC-Treffer bleiben bis zur individuellen Rechte- und Inhaltsprüfung gesperrt. Die Lizenz steht nicht in der API; sie muss im konkreten Video oder beim Veranstalter belegt werden." });
      }
      if (source === "peertube") {
        const found = await searchPeerTubeVideos(query, fetch, { limit, page, pages: 5, minDurationSeconds: durationWindow.minSeconds });
        for (const record of found) discoveryRecords.set(record.pageId, { ...record, discoveryQuery: query });
        while (discoveryRecords.size > 5_000) discoveryRecords.delete(discoveryRecords.keys().next().value);
        const items = await loadCatalog();
        const known = new Set(items.map(item => item.peerTubePageId || (item.peerTubeInstance && item.peerTubeUuid ? `pt:${new URL(item.peerTubeInstance).hostname}:${item.peerTubeUuid}` : "")).filter(Boolean));
        const records = found.map(record => ({ ...record, videoType: classifyVideoType(record.categories) })).filter(record => requestedVideoType === "all" || record.videoType === requestedVideoType);
        return sendJson(res, 200, { found: records.length, query, source, videoTypeFilter: requestedVideoType, durationWindow, requestedLimit: limit, passes: 1, resultCap: limit,
          sourceErrors: found.sourceErrors || [], results: records.map(record => {
            const dto = { pageId: record.pageId, provider: source, peerTubeUuid: record.peerTubeUuid,
              peerTubeInstance: record.peerTubeInstance, title: record.title, pageUrl: record.pageUrl, directMediaUrl: record.directMediaUrl, mime: record.mime,
              creator: record.creator, attribution: record.attribution, videoType: record.videoType, country: record.country, language: record.language,
              description: record.description, categories: record.categories, contentLabels: record.contentLabels, contentSafety: record.contentSafety,
              licenseName: record.licenseName, licenseId: record.licenseId, licenseUrl: "", blockedReason: record.blockedReason,
              durationSeconds: record.durationSeconds, technicallyEligible: record.technicallyEligible, rightsSignalEligible: record.rightsSignalEligible,
              publishedAt: record.publishedAt, publishedDateKind: record.publishedDateKind, discoveryOnly: false, durationState: classifyDiscoveryDuration(record.durationSeconds),
              shortDurationWindowEligible: Number.isFinite(Number(record.durationSeconds)) && Number(record.durationSeconds) >= 300 && Number(record.durationSeconds) < 1200,
              durationFits: isWithinDiscoveryDurationWindow(record.durationSeconds, includeShort5To20) && record.contentSafety.state !== "exclude", alreadyAdded: known.has(record.pageId) };
            return { ...dto, quality: evaluateVideoQuality(dto) };
          }) });
      }
      if (source === "europeana") {
        const found = await searchEuropeanaVideos(query, fetch, { limit, page, minDurationSeconds: durationWindow.minSeconds });
        for (const record of found) discoveryRecords.set(record.pageId, { ...record, discoveryQuery: query });
        while (discoveryRecords.size > 5_000) discoveryRecords.delete(discoveryRecords.keys().next().value);
        const items = await loadCatalog();
        const known = new Set(items.map(item => item.europeanaId ? `eu:${String(item.europeanaId).replace(/^\/+/, "")}` : "").filter(Boolean));
        const records = found.map(record => ({ ...record, videoType: classifyVideoType(record.categories || []) })).filter(record => requestedVideoType === "all" || record.videoType === requestedVideoType);
        return sendJson(res, 200, {
          found: records.length, query, source, videoTypeFilter: requestedVideoType, durationWindow, requestedLimit: limit, passes: 1, resultCap: limit,
          results: records.map(record => {
            const dto = {
              pageId: record.pageId, provider: "europeana", europeanaId: record.europeanaId, title: record.title, pageUrl: record.pageUrl, directMediaUrl: record.directMediaUrl,
              creator: record.creator, attribution: record.attribution, videoType: record.videoType, country: record.country || "Nicht angegeben",
              language: record.language || "Nicht angegeben", description: record.description, categories: record.categories || [], contentLabels: [],
              contentSafety: record.contentSafety, licenseName: record.licenseName, licenseId: record.licenseId, licenseUrl: record.licenseUrl,
              durationSeconds: record.durationSeconds, mime: record.mime, technicallyEligible: record.technicallyEligible,
              rightsSignalEligible: record.rightsSignalEligible, noDerivatives: record.noDerivatives,
              publishedAt: record.publishedAt, publishedDateKind: record.publishedDateKind, discoveryOnly: false,
              durationState: classifyDiscoveryDuration(record.durationSeconds),
              shortDurationWindowEligible: Number.isFinite(Number(record.durationSeconds)) && Number(record.durationSeconds) >= 300 && Number(record.durationSeconds) < 1200,
              durationFits: (record.durationSeconds == null || isWithinDiscoveryDurationWindow(record.durationSeconds, includeShort5To20)) && record.contentSafety.state !== "exclude",
              alreadyAdded: known.has(record.pageId)
            };
            return { ...dto, quality: evaluateVideoQuality(dto) };
          })
        });
      }
      if (source === "loc") {
        const found = await searchLocVideos(query, fetch, { limit, page, minDurationSeconds: durationWindow.minSeconds });
        for (const record of found) discoveryRecords.set(record.pageId, { ...record, discoveryQuery: query });
        while (discoveryRecords.size > 5_000) discoveryRecords.delete(discoveryRecords.keys().next().value);
        const items = await loadCatalog();
        const known = new Set(items.map(item => item.locId ? `loc:${item.locId}` : "").filter(Boolean));
        const records = found.map(record => ({ ...record, videoType: classifyVideoType(record.categories || []) })).filter(record => requestedVideoType === "all" || record.videoType === requestedVideoType);
        return sendJson(res, 200, {
          found: records.length, query, source, videoTypeFilter: requestedVideoType, durationWindow, requestedLimit: limit, passes: 1, resultCap: limit,
          results: records.map(record => {
            const dto = {
              pageId: record.pageId, provider: "loc", locId: record.locId, title: record.title, pageUrl: record.pageUrl, directMediaUrl: record.directMediaUrl,
              creator: record.creator, attribution: record.attribution, videoType: record.videoType, country: record.country || "USA",
              language: record.language || "Nicht angegeben", description: record.description, categories: record.categories || [], contentLabels: [],
              contentSafety: record.contentSafety, licenseName: record.licenseName, licenseId: record.licenseId, licenseUrl: record.licenseUrl,
              durationSeconds: record.durationSeconds, mime: record.mime, technicallyEligible: record.technicallyEligible,
              rightsSignalEligible: record.rightsSignalEligible, noDerivatives: record.noDerivatives,
              publishedAt: record.publishedAt, publishedDateKind: record.publishedDateKind, discoveryOnly: false,
              durationState: classifyDiscoveryDuration(record.durationSeconds),
              shortDurationWindowEligible: Number.isFinite(Number(record.durationSeconds)) && Number(record.durationSeconds) >= 300 && Number(record.durationSeconds) < 1200,
              durationFits: (record.durationSeconds == null || isWithinDiscoveryDurationWindow(record.durationSeconds, includeShort5To20)) && record.contentSafety.state !== "exclude",
              alreadyAdded: known.has(record.pageId)
            };
            return { ...dto, quality: evaluateVideoQuality(dto) };
          })
        });
      }
      const categoryCrawl = boundedText(body?.categoryCrawl, 180);
      const items = await loadCatalog();
      const known = new Map(items.filter(item => item.commonsPageId).map(item => [String(item.commonsPageId), item]));
      const found = categoryCrawl
        ? await crawlCommonsCategory(categoryCrawl, fetch, { limit, maxDepth: Math.min(2, Number(body?.maxDepth ?? 2)), ccRestreamOnly: source === "commons-cc", minDurationSeconds: durationWindow.minSeconds, knownPages: new Set(known.keys()) })
        : await searchCommons(query, fetch, { limit, passes, page, fillQualified: true, ccRestreamOnly: source === "commons-cc", minDurationSeconds: durationWindow.minSeconds });
      for (const record of found.filter(record => record.pageId)) discoveryRecords.set(String(record.pageId), { ...record, provider: source, discoveryQuery: query });
      while (discoveryRecords.size > 5_000) discoveryRecords.delete(discoveryRecords.keys().next().value);
      const records = found.map(record => ({ ...record, videoType: classifyVideoType(record.categories) })).filter(record => requestedVideoType === "all" || record.videoType === requestedVideoType);
      return sendJson(res, 200, { found: records.length, query, source, videoTypeFilter: requestedVideoType, durationWindow, requestedLimit: limit, passes, resultCap: limit * passes, funnel: found.funnel, results: records.map(record => {
        const dto = {
          pageId: record.pageId, provider: source, title: record.title, pageUrl: record.pageUrl, directMediaUrl: record.fileUrl, sha1: record.sha1, videoType: record.videoType,
          creator: record.creator, country: record.country || "Nicht angegeben",
          language: record.descriptionLanguage || "Nicht angegeben", description: record.description,
          categories: record.categories, contentLabels: record.contentLabels, contentSafety: record.contentSafety,
          licenseName: record.licenseName || "Nicht angegeben", licenseUrl: record.licenseUrl,
          attribution: record.attribution || record.credit || "Nicht angegeben",
          durationSeconds: record.durationSeconds, size: record.size, mime: record.mime,
          publishedAt: record.publishedAt, publishedDateKind: record.publishedDateKind,
          technicallyEligible: record.technicallyEligible, rightsSignalEligible: record.rightsSignalEligible,
          alreadyAdded: known.has(String(record.pageId)),
          discoveryDisposition: known.get(String(record.pageId))?.discoveryDisposition || (known.get(String(record.pageId))?.status === "approved" ? "used" : known.has(String(record.pageId)) ? "taken" : ""),
          durationState: classifyDiscoveryDuration(record.durationSeconds),
          shortDurationWindowEligible: Number.isFinite(Number(record.durationSeconds)) && Number(record.durationSeconds) >= 300 && Number(record.durationSeconds) < 1200,
          durationFits: isWithinDiscoveryDurationWindow(record.durationSeconds, includeShort5To20) && record.contentSafety.state !== "exclude"
        };
        return { ...dto, quality: evaluateVideoQuality(dto) };
      }), hiddenCount: found.filter(record => known.has(String(record.pageId))).length });
    } finally { discoveryRunning = false; }
  }
  if (url.pathname === "/api/discover/stage" && req.method === "POST") {
    if (discoveryRunning) return sendJson(res, 409, { error: "Ein Discovery-Lauf ist bereits aktiv." });
    const body = await readJsonBody(req, 8 * 1024);
    const ids = [...new Set(Array.isArray(body?.pageIds) ? body.pageIds.map(value => String(value).slice(0, 140)) : [])];
    const shortExceptions = new Set(Array.isArray(body?.shortExceptions) ? body.shortExceptions.map(value => String(value).slice(0, 140)) : []);
    if (!ids.length || ids.length > commonsLimits.maxStagedResults) return sendJson(res, 400, { error: `Bitte 1 bis ${commonsLimits.maxStagedResults} Suchtreffer je Übergabe auswählen.` });
    if (ids.some(id => !discoveryRecords.has(id))) return sendJson(res, 409, { error: "Die Suchergebnisse sind abgelaufen. Bitte erneut suchen." });
    if (ids.some(id => {
      const record = discoveryRecords.get(id);
      return record?.provider === "nasa" && !isSafeNasaMediaUrl(record.directMediaUrl);
    })) {
      return sendJson(res, 403, { error: "NASA-Funde ohne direkte HTTPS-MP4-Quelle bleiben informative Discovery-Einträge und können nicht in die Prüfliste übernommen werden." });
    }
    discoveryRunning = true;
    try {
      const items = await loadCatalog();
      const known = buildKnownCatalogSet(items);
      const results = [];
      for (const pageId of ids) {
        if (results.length) await new Promise(resolve => setTimeout(resolve, 250));
        const record = discoveryRecords.get(pageId);
        const outcome = await stageDiscoveryRecord(record, items, known, {
          shortAcceptedOverride: shortExceptions.has(pageId),
          queryFallback: body?.query || "",
          searchSessionId: boundedText(body?.searchSessionId, 80)
        });
        results.push(outcome);
      }
      await saveCatalog(items);
      for (const staged of results.filter(entry => entry.id)) {
        const stagedItem = items.find(entry => entry.id === staged.id);
        if (stagedItem) await appendHistory({ ...stagedItem, kind: "discovered", pageUrl: stagedItem.originalPageUrl || stagedItem.commonsPageUrl || stagedItem.archivePageUrl });
      }
      return sendJson(res, 200, { selected: ids.length, results, note: "Es wurden nur Metadaten und direkte Video-URLs übernommen, keine Mediendateien heruntergeladen. Alle Funde bleiben bis zur dokumentierten Einzelprüfung gesperrt." });
    } finally { discoveryRunning = false; }
  }
  if (url.pathname === "/api/discover/dismiss" && req.method === "POST") {
    const body = await readJsonBody(req, 8 * 1024);
    const pageId = String(body?.pageId || "").slice(0, 140);
    const record = discoveryRecords.get(pageId);
    if (!record) return sendJson(res, 409, { error: "Der Treffer ist abgelaufen. Bitte erneut suchen." });
    const items = await loadCatalog();
    const dismissedRecord = record;
    const archiveFamily = ["internet-archive", "prelinger", "opensource-movies", "fedflix"];
    let item = archiveFamily.includes(dismissedRecord.provider)
      ? items.find(entry => entry.provider === dismissedRecord.provider && entry.archiveIdentifier === dismissedRecord.archiveIdentifier)
      : dismissedRecord.provider === "nasa" ? items.find(entry => entry.nasaId === dismissedRecord.nasaId)
        : dismissedRecord.provider === "ccc-media" ? items.find(entry => entry.cccGuid === dismissedRecord.cccGuid)
          : dismissedRecord.provider === "europeana" ? items.find(entry => entry.europeanaId === dismissedRecord.europeanaId)
            : dismissedRecord.provider === "loc" ? items.find(entry => entry.locId === dismissedRecord.locId)
              : ["peertube", "blender-open-movies"].includes(dismissedRecord.provider) ? items.find(entry => entry.peerTubePageId === dismissedRecord.pageId)
                : items.find(entry => String(entry.commonsPageId || "") === pageId);
    if (!item) {
      item = archiveFamily.includes(dismissedRecord.provider) ? {
        id: randomUUID(), provider: record.provider, archiveIdentifier: record.archiveIdentifier, sourceCollection: record.sourceCollection || "", originalPageUrl: record.pageUrl, archivePageUrl: record.pageUrl,
        title: record.title, genre: boundedText(record.discoveryQuery, 80) || "International", source: `${record.sourceCollection || "Internet Archive"} · Nutzerentscheidung`,
        status: "blocked", redistribution: false, file: "", workflowArea: "archive", archivedAt: new Date().toISOString(), archiveReason: "rejected", discoveryDisposition: "rejected", rejectedAt: new Date().toISOString(),
        blockedReason: "Vom Nutzer aus der Discovery verworfen.", rightsReview: null, addedAt: new Date().toISOString()
      } : dismissedRecord.provider === "nasa" ? {
        id: randomUUID(), provider: "nasa", nasaId: record.nasaId, title: record.title, genre: boundedText(record.discoveryQuery, 80) || "International",
        source: "NASA Image and Video Library · Nutzerentscheidung", status: "blocked", redistribution: false, file: "", workflowArea: "archive",
        archivedAt: new Date().toISOString(), archiveReason: "rejected", discoveryDisposition: "rejected", rejectedAt: new Date().toISOString(),
        blockedReason: "Vom Nutzer aus der Discovery verworfen.", rightsReview: null, addedAt: new Date().toISOString()
      } : dismissedRecord.provider === "ccc-media" ? {
        id: randomUUID(), provider: "ccc-media", cccGuid: record.cccGuid, title: record.title, genre: boundedText(record.discoveryQuery, 80) || "International",
        source: "CCC media.ccc.de · Nutzerentscheidung", status: "blocked", redistribution: false, file: "", workflowArea: "archive",
        archivedAt: new Date().toISOString(), archiveReason: "rejected", discoveryDisposition: "rejected", rejectedAt: new Date().toISOString(),
        blockedReason: "Vom Nutzer aus der Discovery verworfen.", rightsReview: null, addedAt: new Date().toISOString()
      } : dismissedRecord.provider === "europeana" ? {
        id: randomUUID(), provider: "europeana", europeanaId: record.europeanaId, title: record.title, genre: boundedText(record.discoveryQuery, 80) || "International",
        source: "Europeana · Nutzerentscheidung", status: "blocked", redistribution: false, file: "", workflowArea: "archive",
        archivedAt: new Date().toISOString(), archiveReason: "rejected", discoveryDisposition: "rejected", rejectedAt: new Date().toISOString(),
        blockedReason: "Vom Nutzer aus der Discovery verworfen.", rightsReview: null, addedAt: new Date().toISOString()
      } : dismissedRecord.provider === "loc" ? {
        id: randomUUID(), provider: "loc", locId: record.locId, title: record.title, genre: boundedText(record.discoveryQuery, 80) || "International",
        source: "Library of Congress · Nutzerentscheidung", status: "blocked", redistribution: false, file: "", workflowArea: "archive",
        archivedAt: new Date().toISOString(), archiveReason: "rejected", discoveryDisposition: "rejected", rejectedAt: new Date().toISOString(),
        blockedReason: "Vom Nutzer aus der Discovery verworfen.", rightsReview: null, addedAt: new Date().toISOString()
      } : ["peertube", "blender-open-movies"].includes(dismissedRecord.provider) ? {
        id: randomUUID(), provider: record.provider, blenderMovieId: record.blenderMovieId || "", peerTubeUuid: record.peerTubeUuid, peerTubeInstance: record.peerTubeInstance, peerTubePageId: record.pageId, originalPageUrl: record.pageUrl,
        title: record.title, genre: boundedText(record.discoveryQuery, 80) || "International", source: record.provider === "blender-open-movies" ? "Blender Open Movies · Nutzerentscheidung" : "PeerTube · Nutzerentscheidung",
        status: "blocked", redistribution: false, file: "", workflowArea: "archive", archivedAt: new Date().toISOString(), archiveReason: "rejected",
        discoveryDisposition: "rejected", rejectedAt: new Date().toISOString(), blockedReason: "Vom Nutzer aus der Discovery verworfen.", rightsReview: null, addedAt: new Date().toISOString()
      } : {
        id: randomUUID(), title: record.title, genre: boundedText(record.discoveryQuery, 80) || "International",
        source: "Wikimedia Commons · Nutzerentscheidung", status: "blocked", redistribution: false, file: "", workflowArea: "archive", archivedAt: new Date().toISOString(), archiveReason: "rejected",
        commonsPageId: record.pageId, commonsPageUrl: record.pageUrl, creator: record.creator, licenseName: record.licenseName,
        licenseId: record.licenseId, licenseUrl: record.licenseUrl, contentSafety: record.contentSafety,
        discoveryDisposition: "rejected", rejectedAt: new Date().toISOString(),
        blockedReason: "Vom Nutzer aus der Discovery verworfen.", rightsReview: null, addedAt: new Date().toISOString()
      };
      items.push(item);
    } else {
      item.discoveryDisposition = "rejected";
      item.workflowArea = "archive"; item.archivedAt = new Date().toISOString(); item.archiveReason = "rejected";
      item.rejectedAt = new Date().toISOString();
    }
    await saveCatalog(items);
    return sendJson(res, 200, { ok: true, pageId, discoveryDisposition: "rejected" });
  }
  if (url.pathname === "/api/candidates/import" && req.method === "POST") {
    req.resume();
    return sendJson(res, 410, { error: "Manueller Dateiimport ist deaktiviert. Nutze die geprüften HTTPS-Quellen in der Videosuche." });
  }
  const playbackErrorMatch = /^\/api\/media\/([0-9a-f-]{36})\/playback-error$/.exec(url.pathname);
  const playedMatch = /^\/api\/media\/([0-9a-f-]{36})\/played$/.exec(url.pathname);
  if (playedMatch && req.method === "POST") {
    const items = await loadCatalog();
    const item = items.find(entry => entry.id === playedMatch[1]);
    if (!item) return sendJson(res, 404, { error: "Medieneintrag nicht gefunden." });
    if (item.workflowArea !== "send-list" || !canPlay(item)) return sendJson(res, 409, { error: "Nur ein aktuell freigegebenes Sendelistenmedium kann als gesendet markiert werden." });
    if (item.commonsPageId || item.archiveIdentifier || item.cccGuid || item.peerTubeUuid || item.blenderMovieId || item.nasaId || item.europeanaId || item.locId) item.discoveryDisposition = "used";
    item.lastPlayedAt = new Date().toISOString();
    item.playCount = Math.min(1_000_000, (Number(item.playCount) || 0) + 1);
    item.workflowArea = "library";
    await saveCatalog(items);
    await appendHistory({ ...item, kind: "played", pageUrl: item.originalPageUrl || item.commonsPageUrl || item.archivePageUrl });
    return sendJson(res, 200, { ok: true, discoveryDisposition: item.commonsPageId || item.archiveIdentifier || item.cccGuid || item.peerTubeUuid || item.blenderMovieId || item.nasaId || item.europeanaId || item.locId ? "used" : "" });
  }
  if (playbackErrorMatch && req.method === "POST") {
    const body = await readJsonBody(req, 8 * 1024).catch(() => ({}));
    const items = await loadCatalog();
    const item = items.find(entry => entry.id === playbackErrorMatch[1]);
    if (!item) return sendJson(res, 404, { error: "Medieneintrag nicht gefunden." });
    if ((item.commonsPageId || item.archiveIdentifier || item.cccGuid || item.peerTubeUuid || item.blenderMovieId || item.nasaId || item.europeanaId || item.locId) && body?.kind === "network") {
      item.lastStreamErrorAt = new Date().toISOString();
      item.lastStreamError = boundedText(body?.detail, 240) || "Vorübergehende Netzwerkunterbrechung.";
      await saveCatalog(items);
      return sendJson(res, 200, { ok: true, playable: canPlay(item), transient: true });
    }
    item.status = "blocked";
    item.redistribution = false;
    item.blockedReason = "Der Browser konnte die Datei nicht wiedergeben; Eintrag bis zur erneuten Prüfung gesperrt.";
    item.playbackErrorAt = new Date().toISOString();
    await saveCatalog(items);
    if (playbackState.status === "playing" && !items.some(canPlay)) playbackState = { status: "waiting", updatedAt: new Date().toISOString(), error: "" };
    return sendJson(res, 200, { ok: true, playable: false });
  }
  const technicalCheckMatch = /^\/api\/media\/([0-9a-f-]{36})\/technical-check$/.exec(url.pathname);
  if (technicalCheckMatch && req.method === "POST") {
    const body = await readJsonBody(req, 8 * 1024);
    const items = await loadCatalog();
    const item = items.find(entry => entry.id === technicalCheckMatch[1]);
    if (!item) return sendJson(res, 404, { error: "Medieneintrag nicht gefunden." });
    const width = Number(body?.width); const height = Number(body?.height); const duration = Number(body?.durationSeconds);
    if (![width, height, duration].every(Number.isFinite) || width <= 0 || height <= 0 || duration < 0) return sendJson(res, 400, { error: "Ungültige Browser-Metadaten." });
    item.browserTechnicalMetadata = { width: Math.floor(width), height: Math.floor(height), durationSeconds: duration, checkedAt: new Date().toISOString() };
    item.durationSeconds = duration;
    item.durationSource = "browser-metadata";
    await saveCatalog(items);
    return sendJson(res, 200, { ok: true });
  }
  const durationExceptionMatch = /^\/api\/candidates\/([0-9a-f-]{36})\/duration-exception$/.exec(url.pathname);
  if (durationExceptionMatch && req.method === "POST") {
    const body = await readJsonBody(req, 8 * 1024);
    const items = await loadCatalog();
    const item = items.find(entry => entry.id === durationExceptionMatch[1]);
    if (!item) return sendJson(res, 404, { error: "Kandidat nicht gefunden." });
    const duration = Number(item.durationSeconds ?? item.browserTechnicalMetadata?.durationSeconds ?? item.technicalMetadata?.durationSeconds);
    if (item.discoveryDisposition === "rejected" || body?.confirmed !== true || !Number.isFinite(duration) || duration <= 0 || duration >= 1_200) return sendJson(res, 400, { error: "Die Ausnahme braucht eine belegte Laufzeit unter 20 Minuten und deine ausdrückliche Bestätigung." });
    item.shortDurationException = true;
    item.shortDurationExceptionReviewedAt = new Date().toISOString();
    await saveCatalog(items);
    return sendJson(res, 200, { ok: true, playable: canPlay(item) });
  }
  const reviewMatch = /^\/api\/candidates\/([0-9a-f-]{36})\/review$/.exec(url.pathname);
  const rightsEvidenceMatch = /^\/api\/candidates\/([0-9a-f-]{36})\/rights-evidence$/.exec(url.pathname);
  const contentReviewMatch = /^\/api\/candidates\/([0-9a-f-]{36})\/content-review$/.exec(url.pathname);
  const directSourceMatch = /^\/api\/candidates\/([0-9a-f-]{36})\/direct-source$/.exec(url.pathname);
  const permanentDeleteMatch = /^\/api\/candidates\/([0-9a-f-]{36})\/(?:delete|permanent-delete)$/.exec(url.pathname);
  if (rightsEvidenceMatch && req.method === "POST") {
    const body = await readJsonBody(req, 8 * 1024);
    const items = await loadCatalog();
    const item = items.find(entry => entry.id === rightsEvidenceMatch[1] && ["candidate", "blocked"].includes(entry.status));
    if (!item) return sendJson(res, 404, { error: "Prüfkandidat nicht gefunden." });
    const evidenceUrl = boundedText(body?.rightsEvidenceUrl, 1000);
    if (evidenceUrl) {
      try { if (new URL(evidenceUrl).protocol !== "https:") throw new Error(); }
      catch { return sendJson(res, 400, { error: "Der Rechtenachweis-Link muss eine vollständige HTTPS-URL sein." }); }
    }
    item.rightsEvidenceUrl = evidenceUrl;
    const originalPageUrl = boundedText(body?.originalPageUrl, 1000);
    if (originalPageUrl) {
      try {
        const parsed = new URL(originalPageUrl);
        if (parsed.protocol !== "https:" || (item.cccGuid && parsed.hostname !== "media.ccc.de") || (item.nasaId && parsed.hostname !== "images.nasa.gov")) throw new Error();
      } catch { return sendJson(res, 400, { error: "Die Originalquelle muss eine vollständige HTTPS-URL der passenden Quelle sein." }); }
    }
    item.originalPageUrl = originalPageUrl;
    item.rightsHolder = boundedText(body?.rightsHolder, 300);
    item.rightsNote = boundedText(body?.rightsNote, 1000);
    await saveCatalog(items);
    return sendJson(res, 200, { ok: true, rightsEvidenceUrl: item.rightsEvidenceUrl, rightsHolder: item.rightsHolder, rightsNote: item.rightsNote });
  }
  if (permanentDeleteMatch && req.method === "POST") {
    const body = await readJsonBody(req, 8 * 1024);
    const items = await loadCatalog();
    const index = items.findIndex(entry => entry.id === permanentDeleteMatch[1]);
    if (index < 0) return sendJson(res, 404, { error: "Video nicht gefunden." });
    const item = items[index];
    if (body?.confirmed !== true) return sendJson(res, 400, { error: "Endgültiges Löschen erfordert eine ausdrückliche Bestätigung." });
    if (item.workflowArea === "send-list" && playbackState.status === "playing") return sendJson(res, 409, { error: "Stoppe die Wiedergabe, bevor ein Video aus der Sendeliste gelöscht wird." });
    let stagedFile = "";
    if (item.file) {
      const name = safeName(item.file);
      if (name !== item.file) return sendJson(res, 400, { error: "Der lokale Dateiname ist ungültig; der Eintrag wurde nicht gelöscht." });
      stagedFile = path.join(mediaDir, `.delete-${randomUUID()}`);
      try { await fs.rename(path.join(mediaDir, name), stagedFile); }
      catch (error) { if (error.code !== "ENOENT") return sendJson(res, 500, { error: "Lokale Videodatei konnte nicht sicher zum Löschen vorbereitet werden." }); stagedFile = ""; }
    }
    try {
      items.splice(index, 1);
      await saveCatalog(items);
      if (stagedFile) await fs.rm(stagedFile, { force: true });
    } catch (error) {
      if (stagedFile) await fs.rename(stagedFile, path.join(mediaDir, safeName(item.file))).catch(() => {});
      throw error;
    }
    return sendJson(res, 200, { ok: true, deleted: true });
  }
  const workflowMatch = /^\/api\/candidates\/([0-9a-f-]{36})\/(library|reject|revoke|send-list)$/.exec(url.pathname);
  if (workflowMatch && req.method === "POST") {
    const [, id, action] = workflowMatch;
    const items = await loadCatalog();
    const item = items.find(entry => entry.id === id);
    if (!item) return sendJson(res, 404, { error: "Kandidat nicht gefunden." });
    if (action === "reject") {
      if (item.workflowArea === "send-list") return sendJson(res, 409, { error: "Entferne das Video zuerst aus der Sendeliste." });
      item.discoveryDisposition = "rejected";
      item.rejectedAt = new Date().toISOString();
      item.workflowArea = "archive";
    } else if (action === "revoke") {
      item.status = "blocked";
      item.redistribution = false;
      item.workflowArea = "review";
      item.approvalRevokedAt = new Date().toISOString();
    if (item.commonsPageId || item.archiveIdentifier || item.cccGuid || item.peerTubeUuid || item.blenderMovieId || item.nasaId || item.europeanaId || item.locId) item.discoveryDisposition = item.discoveryDisposition === "used" ? "used" : "";
    } else if (action === "library") {
      if (!canPlay(item)) return sendJson(res, 400, { error: "Nur ein vollständig freigegebenes Video kann aus der Sendeliste entfernt werden." });
      if (item.workflowArea === "send-list" && playbackState.status === "playing") return sendJson(res, 409, { error: "Stoppe die Wiedergabe, bevor du das laufende Video aus der Sendeliste entfernst." });
      item.workflowArea = "library";
    } else {
      if (!canPlay(item)) return sendJson(res, 400, { error: "Sendeliste gesperrt: Inhaltsprüfung, vollständige Bild-/Tonprüfung, Twitch-/Kick-Rechte und technisch abspielbare HTTPS-Quelle müssen vollständig bestätigt sein." });
      item.workflowArea = "send-list";
      item.sendListAddedAt = new Date().toISOString();
    }
    await saveCatalog(items);
    return sendJson(res, 200, { ok: true, workflowArea: item.workflowArea, playable: canPlay(item) });
  }
  if (directSourceMatch && req.method === "POST") {
    const body = await readJsonBody(req, 8 * 1024);
    const items = await loadCatalog();
    const item = items.find(entry => entry.id === directSourceMatch[1] && (entry.commonsPageId || entry.archiveIdentifier || entry.cccGuid || entry.peerTubeUuid));
    if (!item) return sendJson(res, 404, { error: "Direktstream-Kandidat nicht gefunden." });
    if (!["candidate", "blocked"].includes(item.status)) return sendJson(res, 409, { error: "Die Qualitätsstufe ist nach der Freigabe schreibgeschützt." });
    const selected = item.directSources?.find(source => source.url === body?.url && (isSafeCommonsMediaUrl(source.url) || isSafeInternetArchiveMediaUrl(source.url) || isSafeCccMediaUrl(source.url)));
    if (!selected) return sendJson(res, 400, { error: "Diese HTTPS-Qualitätsstufe ist für den Kandidaten nicht freigegeben." });
    if (!Number.isFinite(Number(selected.bitrate)) || Number(selected.bitrate) <= 0 || Number(selected.bitrate) > DIRECT_STREAM_MAX_BITRATE) return sendJson(res, 400, { error: "Direkte Qualitätsstufen brauchen eine belegte Bitrate von höchstens 5 Mbit/s." });
    item.selectedDirectSourceUrl = selected.url;
    item.directSourceSelectedAt = new Date().toISOString();
    await saveCatalog(items);
    return sendJson(res, 200, { ok: true });
  }
  if (contentReviewMatch && req.method === "POST") {
    const body = await readJsonBody(req, 8 * 1024);
    const items = await loadCatalog();
    const item = items.find(entry => entry.id === contentReviewMatch[1]);
    if (!item) return sendJson(res, 404, { error: "Medieneintrag nicht gefunden." });
    if (item.discoveryDisposition === "rejected") return sendJson(res, 409, { error: "Dieser Fund wurde bereits ausgeschlossen und bleibt für künftige Suchen ausgeblendet." });
    const hasReviewStream = Boolean(item.file || (item.commonsPageId && isSafeCommonsMediaUrl(item.directMediaUrl)) || (item.archiveIdentifier && isSafeInternetArchiveMediaUrl(item.directMediaUrl)) || (item.cccGuid && isSafeCccMediaUrl(item.directMediaUrl)) || (item.europeanaId && isSafeEuropeanaMediaUrl(item.directMediaUrl)) || (item.locId && isSafeLocMediaUrl(item.directMediaUrl)) || (item.peerTubeUuid && (item.provider === "blender-open-movies" ? isSafeBlenderMediaUrl(item.directMediaUrl, item.peerTubeUuid) : isSafePeerTubeMediaUrl(item.directMediaUrl, item.peerTubeInstance))) || (item.nasaId && isSafeNasaMediaUrl(item.directMediaUrl)));
    if (!hasReviewStream || !["safe", "exclude"].includes(body?.outcome)) return sendJson(res, 400, { error: "Für die Inhaltsprüfung wird eine prüfbare Videoquelle und die Entscheidung unbedenklich oder ausschließen benötigt." });
    if (item.contentReview?.outcome === "excluded" && body.outcome === "safe") return sendJson(res, 400, { error: "Ein manuell ausgeschlossener Clip kann nicht erneut freigegeben werden." });
    if (body.outcome === "safe" && body.confirmFullContentReviewed !== true) return sendJson(res, 400, { error: "Bitte bestätige, dass du die vollständige Bild- und Tonspur gesichtet hast." });
    if (item.contentSafety?.state === "exclude" && body.outcome === "safe") return sendJson(res, 400, { error: "Der Metadatenfilter hat diesen Kandidaten ausgeschlossen; eine manuelle Übersteuerung ist nicht verfügbar." });
    item.contentReview = { outcome: body.outcome === "exclude" ? "excluded" : "safe", reviewedAt: new Date().toISOString(), note: boundedText(body?.note, 1000), fullVideoAndAudioReviewed: body.outcome === "safe" };
    if (body.outcome === "exclude") {
      const rejectedAt = new Date().toISOString();
      item.status = "blocked"; item.redistribution = false; item.blockedReason = "Bei der manuellen Inhaltsprüfung ausgeschlossen.";
      item.workflowArea = "archive"; item.archiveReason = "rejected"; item.archivedAt = rejectedAt;
      item.discoveryDisposition = "rejected"; item.rejectedAt = rejectedAt;
    }
    await saveCatalog(items);
    return sendJson(res, 200, { ok: true, outcome: item.contentReview.outcome, workflowArea: item.workflowArea, discoveryDisposition: item.discoveryDisposition || "", playable: canPlay(item) });
  }
  if (reviewMatch && req.method === "POST") {
    const body = await readJsonBody(req, 32 * 1024);
    const items = await loadCatalog();
    const item = items.find(entry => entry.id === reviewMatch[1] && (entry.youtubeId || entry.commonsPageId || entry.archiveIdentifier || entry.cccGuid || entry.peerTubeUuid || entry.nasaId || entry.europeanaId || entry.locId || entry.file));
    if (!item) return sendJson(res, 404, { error: "Kandidat nicht gefunden." });
    if (item.discoveryDisposition === "rejected") return sendJson(res, 409, { error: "Dieser verworfene Fund bleibt zur Deduplizierung gespeichert und kann nicht geprüft werden." });
    if (!["candidate", "blocked"].includes(item.status)) return sendJson(res, 409, { error: "Dieser Kandidat wurde bereits geprüft." });
    const evidence = boundedText(body?.rightsEvidenceUrl ?? body?.licenseEvidence, 1000) || getAutoRightsEvidence(item);
    const rightsHolder = boundedText(body?.rightsHolder, 300);
    const missingMediaTypeRights = item.videoType === "music-video"
      ? body?.confirmMusicAndMasterRights !== true || body?.confirmVisualRights !== true
      : item.videoType === "film"
        ? body?.confirmFilmRights !== true || body?.confirmVisualRights !== true
        : false;
    const missingNoDerivativesTerms = item.noDerivatives === true && body?.confirmNoDerivativesTerms !== true;
    const sourcePage = item.originalPageUrl || item.archivePageUrl || item.commonsPageUrl || "";
    const invalidEvidence = Boolean(evidence) && (isUnresolvedRightsEvidence(evidence) || (sourcePage && sameHttpsUrl(evidence, sourcePage)));
    if (invalidEvidence || body?.twitch !== true || body?.kick !== true || body?.confirmChecked !== true || body?.confirmThirdPartyRights !== true || missingMediaTypeRights || missingNoDerivativesTerms) {
      if (invalidEvidence) return sendJson(res, 400, { error: "Der optionale Beleglink muss ein konkreter Rechte- oder Lizenznachweis sein. Die Originalquelle allein ist kein Beleg; lasse das Feld leer, wenn du keinen Link hast." });
      return sendJson(res, 400, { error: missingNoDerivativesTerms ? "CC BY-ND verlangt die ausdrückliche Bestätigung: unverändert weitergeben, Attribution und Lizenzlink erhalten, keine bearbeitete Fassung verbreiten." : "Bitte bestätige die Rechte für genau dieses Video, einschließlich Musik/Fremdmaterial sowie Twitch und Kick. Ein Beleglink ist optional." });
    }
    if (evidence && (item.commonsPageId || item.archiveIdentifier || item.cccGuid || item.peerTubeUuid || item.blenderMovieId || item.nasaId || item.europeanaId || item.locId)) {
      try { if (new URL(evidence).protocol !== "https:") throw new Error(); }
      catch { return sendJson(res, 400, { error: "Ein eingetragener Beleglink muss eine HTTPS-Adresse sein. Du kannst das Feld alternativ leer lassen." }); }
    }
    if (item.contentSafety?.state === "exclude") return sendJson(res, 400, { error: "Dieser Kandidat ist durch den lokalen Metadatenfilter ausgeschlossen und kann nicht freigegeben werden." });
    if (!(item.file || (item.commonsPageId && isSafeCommonsMediaUrl(item.directMediaUrl)) || (item.archiveIdentifier && isSafeInternetArchiveMediaUrl(item.directMediaUrl)) || (item.cccGuid && isSafeCccMediaUrl(item.directMediaUrl)) || (item.europeanaId && isSafeEuropeanaMediaUrl(item.directMediaUrl)) || (item.locId && isSafeLocMediaUrl(item.directMediaUrl)) || (item.peerTubeUuid && (item.provider === "blender-open-movies" ? isSafeBlenderMediaUrl(item.directMediaUrl, item.peerTubeUuid) : isSafePeerTubeMediaUrl(item.directMediaUrl, item.peerTubeInstance))) || (item.nasaId && isSafeNasaMediaUrl(item.directMediaUrl))) || item.contentReview?.outcome !== "safe" || !item.contentReview?.fullVideoAndAudioReviewed) return sendJson(res, 400, { error: "Die getrennte Inhaltsprüfung muss vor der Rechtefreigabe gespeichert sein." });
    item.status = "approved";
    item.workflowArea = "library";
    item.source = evidence || boundedText(body?.originalPageUrl, 1000) || item.originalPageUrl || "Nutzerbestätigung (kein Beleglink)";
    item.rightsEvidence = evidence;
    item.rightsEvidenceUrl = evidence;
    item.rightsHolder = rightsHolder;
    item.rightsNote = boundedText(body?.rightsNote ?? body?.reviewNote, 1000);
    const originalPageUrl = boundedText(body?.originalPageUrl, 1000);
    if (originalPageUrl) {
      try {
        const parsed = new URL(originalPageUrl);
        if (parsed.protocol !== "https:" || (item.cccGuid && parsed.hostname !== "media.ccc.de") || (item.nasaId && parsed.hostname !== "images.nasa.gov")) throw new Error();
      } catch { return sendJson(res, 400, { error: "Die Originalquelle muss eine vollständige HTTPS-URL der passenden Quelle sein." }); }
    }
    item.originalPageUrl = originalPageUrl;
    item.redistribution = true;
    item.rightsReview = {
      twitch: true,
      kick: true,
      userRightsAttested: true,
      evidenceProvided: Boolean(evidence),
      creatorAndEmbeddedRightsChecked: body?.confirmThirdPartyRights === true,
      noDerivativesTermsChecked: item.noDerivatives !== true || body?.confirmNoDerivativesTerms === true,
      musicAndMasterRightsChecked: item.videoType === "music-video" && body?.confirmMusicAndMasterRights === true,
      filmRightsChecked: item.videoType === "film" && body?.confirmFilmRights === true,
      visualRightsChecked: ["music-video", "film"].includes(item.videoType) && body?.confirmVisualRights === true,
      reviewedAt: new Date().toISOString(),
      note: boundedText(body?.reviewNote, 1000)
    };
    await saveCatalog(items);
    return sendJson(res, 200, { ok: true, playable: canPlay(item), status: item.status });
  }
  if (url.pathname === "/api/import" && req.method === "POST") {
    req.resume();
    return sendJson(res, 410, { error: "Lokaler Videoimport ist deaktiviert. Nutze die geprüften HTTPS-Quellen in der Videosuche." });
  }
  if (url.pathname.startsWith("/media/") && req.method === "GET") {
    const name = decodeURIComponent(url.pathname.slice("/media/".length));
    if (path.basename(name) !== name) return res.writeHead(400).end("Invalid media name");
    const items = await loadCatalog();
    if (!items.some((item) => item.file === name && canPlay(item))) return res.writeHead(403).end("Media is not approved for playback");
    return serveMedia(req, res, name);
  }
  if (url.pathname.startsWith("/review-media/") && req.method === "GET") {
    const name = decodeURIComponent(url.pathname.slice("/review-media/".length));
    if (path.basename(name) !== name) return res.writeHead(400).end("Invalid media name");
    const items = await loadCatalog();
    const byId = /^[0-9a-f-]{36}$/i.test(name) ? items.find(item => item.id === name) : null;
    const item = byId || items.find(entry => entry.file === name);
    if (!item || !item.file || item.status === "blocked" || item.contentSafety?.state === "exclude") return res.writeHead(403).end("Media is not available for review");
    return serveMedia(req, res, item.file);
  }

  if (url.pathname === "/stream-logic.mjs" && req.method === "GET") {
    const body = await fs.readFile(path.join(root, "src", "stream-logic.mjs"));
    res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" });
    res.end(body);
    return;
  }
  if (url.pathname === "/discovery-state.mjs" && req.method === "GET") {
    const body = await fs.readFile(path.join(root, "src", "discovery-state.mjs"));
    res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" });
    res.end(body);
    return;
  }
  if (url.pathname === "/review-performance.mjs" && req.method === "GET") {
    const body = await fs.readFile(path.join(root, "public", "review-performance.mjs"));
    res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" });
    res.end(body);
    return;
  }
  if (["/peertube.mjs", "/nasa.mjs", "/blender-open-movies.mjs", "/europeana.mjs", "/loc.mjs", "/open-images.mjs", "/url-safety.mjs", "/candidate-ranking.mjs", "/license-policy.mjs", "/safe-stream-filter.mjs", "/rights-evidence.mjs", "/quality-gate.mjs", "/night-program.mjs", "/video-taxonomy.mjs", "/user-collections.mjs"].includes(url.pathname) && req.method === "GET") {
    const moduleName = path.basename(url.pathname);
    const body = await fs.readFile(path.join(root, "src", moduleName));
    res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" });
    res.end(body);
    return;
  }

  const relative = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));
  const filePath = path.resolve(root, "public", relative);
  if (!filePath.startsWith(`${path.resolve(root, "public")}${path.sep}`)) return res.writeHead(404).end("Not found");
  try {
    const body = await fs.readFile(filePath);
    res.writeHead(200, { "Content-Type": mimeTypes[path.extname(filePath)] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(body);
  } catch { res.writeHead(404).end("Not found"); }
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((error) => {
    console.error(error);
    if (error.statusCode) return sendJson(res, error.statusCode, { error: error.message });
    if (!res.headersSent) sendJson(res, 500, { error: "Interner Fehler im lokalen Stream-Server." });
    else res.destroy();
  });
});
server.listen(port, process.env.HOST || "127.0.0.1", () => console.log(`Ego Placebo Bubble Breaker läuft auf http://127.0.0.1:${server.address().port}`));
