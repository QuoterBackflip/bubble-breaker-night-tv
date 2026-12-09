import { searchInternetArchive } from "./internet-archive.mjs";
import { searchCommons } from "./commons.mjs";
import { searchCccVideos } from "./ccc-media.mjs";
import { searchPeerTubeVideos } from "./peertube.mjs";
import { searchNasaVideos } from "./nasa.mjs";
import { searchBlenderOpenMovies } from "./blender-open-movies.mjs";
import { isSafeCommonsMediaUrl, isSafeInternetArchiveMediaUrl, isSafeCccMediaUrl } from "./stream-logic.mjs";
import { isSafePeerTubeMediaUrl } from "./peertube.mjs";
import { isSafeBlenderMediaUrl } from "./blender-open-movies.mjs";
import { isSafeNasaMediaUrl } from "./nasa.mjs";

export const TUV_STATUS_LABELS = Object.freeze({
  working: "Funktioniert",
  partial: "Teilweise funktionsfähig",
  failing: "Fehlerhaft",
  untested: "Noch nicht geprüft"
});

export const TUV_SOURCES = Object.freeze([
  { id: "internet-archive", name: "Internet Archive", probeQuery: "documentary", category: "Kernquelle" },
  { id: "commons", name: "Wikimedia Commons", probeQuery: "science", category: "Kernquelle" },
  { id: "ccc-media", name: "CCC media.ccc.de", probeQuery: "privacy", category: "Kernquelle" },
  { id: "peertube", name: "PeerTube CC-Netzwerk", probeQuery: "documentary", category: "Kernquelle" },
  { id: "nasa", name: "NASA Image and Video Library", probeQuery: "apollo", category: "Discovery-Quelle" },
  { id: "commons-cc", name: "Wikimedia Commons · CC-Filter", probeQuery: "nature", category: "CC-Quelle" },
  { id: "opensource-movies", name: "Open Source Movies (IA · CC/PD)", probeQuery: "documentary", category: "CC-Quelle" },
  { id: "fedflix", name: "FedFlix / NARA (IA · Public Domain)", probeQuery: "science", category: "PD-Quelle" },
  { id: "prelinger", name: "Prelinger Archives (IA)", probeQuery: "industry", category: "Archiv-Quelle" },
  { id: "blender-open-movies", name: "Blender Open Movies", probeQuery: "Big Buck Bunny", category: "Open-Movie-Quelle" }
]);

function isAllowedProbeMediaUrl(sourceId, record) {
  const url = record?.directMediaUrl || record?.fileUrl || "";
  if (!url) return false;
  if (["internet-archive", "opensource-movies", "fedflix", "prelinger"].includes(sourceId)) return isSafeInternetArchiveMediaUrl(url);
  if (["commons", "commons-cc"].includes(sourceId)) return isSafeCommonsMediaUrl(url);
  if (sourceId === "ccc-media") return isSafeCccMediaUrl(url);
  if (sourceId === "blender-open-movies") return isSafeBlenderMediaUrl(url, record?.peerTubeUuid);
  if (sourceId === "peertube") return isSafePeerTubeMediaUrl(url, record?.peerTubeInstance);
  if (sourceId === "nasa") return isSafeNasaMediaUrl(url);
  return false;
}

async function probeMediaReachability(sourceId, record, fetchImpl) {
  const mediaUrl = record?.directMediaUrl || record?.fileUrl || "";
  if (!isAllowedProbeMediaUrl(sourceId, record)) return { checked: false, reachable: false, detail: "Kein verifizierter HTTPS-Medienlink im Treffer." };
  try {
    let response = await fetchImpl(mediaUrl, {
      method: "HEAD",
      headers: { "User-Agent": "EgoPlaceboBubbleBreaker/2.0 (Quellen-TUV)" },
      signal: AbortSignal.timeout(6_000)
    });
    if (response.status === 405 || response.status === 501) {
      response = await fetchImpl(mediaUrl, {
        method: "GET",
        headers: { Range: "bytes=0-0", "User-Agent": "EgoPlaceboBubbleBreaker/2.0 (Quellen-TUV)" },
        signal: AbortSignal.timeout(6_000)
      });
    }
    const ok = response.ok || response.status === 206;
    return {
      checked: true,
      reachable: ok,
      httpStatus: response.status,
      detail: ok ? `Medienlink erreichbar (HTTP ${response.status})` : `Medienlink antwortet mit HTTP ${response.status}`
    };
  } catch (error) {
    return { checked: true, reachable: false, detail: `Medienlink nicht erreichbar: ${error?.message || "Zeitüberschreitung"}` };
  }
}

export function defaultTuvReport() {
  return {
    updatedAt: null,
    sources: TUV_SOURCES.map(source => ({
      id: source.id,
      name: source.name,
      category: source.category,
      status: "untested",
      statusLabel: TUV_STATUS_LABELS.untested,
      checkedAt: null,
      durationMs: null,
      sampleCount: 0,
      sampleTitle: "",
      checks: {
        connection: null,
        search: null,
        usableResults: null,
        mediaLinksReachable: null,
        metadataComplete: null,
        datesPresent: null,
        licenseInfoPresent: null,
        directPlaybackPossible: null
      },
      notes: ["Noch nicht geprüft. Starte den Quellen-TÜV manuell."],
      error: ""
    }))
  };
}

export function summarizeTuvStatus(checks, sourceId) {
  if (!checks.connection || !checks.search) return "failing";
  if (!checks.usableResults) return "partial";
  if (sourceId === "nasa") {
    return checks.metadataComplete ? "partial" : "failing";
  }
  const coreOk = checks.connection && checks.search && checks.usableResults && checks.directPlaybackPossible;
  if (!coreOk) return "failing";
  const allEight = Object.values(checks).every(value => value === true);
  return allEight ? "working" : "partial";
}

export function assessSourceTuvProbe(sourceConfig, records, mediaProbe, errorMessage = "", elapsedMs = 0) {
  if (errorMessage) {
    return {
      id: sourceConfig.id,
      name: sourceConfig.name,
      category: sourceConfig.category,
      status: "failing",
      statusLabel: TUV_STATUS_LABELS.failing,
      checkedAt: new Date().toISOString(),
      durationMs: elapsedMs,
      sampleCount: 0,
      sampleTitle: "",
      checks: {
        connection: false,
        search: false,
        usableResults: false,
        mediaLinksReachable: false,
        metadataComplete: false,
        datesPresent: false,
        licenseInfoPresent: false,
        directPlaybackPossible: false
      },
      notes: [`Verbindung oder Suche fehlgeschlagen: ${errorMessage}`],
      error: errorMessage
    };
  }

  const list = Array.isArray(records) ? records : [];
  const first = list[0] || null;
  const usableResults = list.length > 0;
  const metadataComplete = list.some(item => Boolean(item.title) && Boolean(item.description || item.creator || (Array.isArray(item.categories) && item.categories.length)));
  const datesPresent = list.some(item => Boolean(item.publishedAt || item.workDate || item.archivePublishedAt));
  const licenseInfoPresent = sourceConfig.id === "ccc-media"
    ? false
    : list.some(item => item.rightsSignalEligible === true || Boolean(item.licenseUrl || item.rightsEvidenceUrl));
  const directPlaybackPossible = sourceConfig.id === "nasa"
    ? list.some(item => isSafeNasaMediaUrl(item.directMediaUrl) && item.discoveryOnly !== true)
    : list.some(item => item.technicallyEligible !== false && isAllowedProbeMediaUrl(sourceConfig.id, item));
  const mediaLinksReachable = Boolean(mediaProbe?.reachable || (!mediaProbe?.checked && directPlaybackPossible));

  const checks = {
    connection: true,
    search: true,
    usableResults,
    mediaLinksReachable,
    metadataComplete,
    datesPresent,
    licenseInfoPresent,
    directPlaybackPossible
  };

  const status = summarizeTuvStatus(checks, sourceConfig.id);
  const notes = [];
  if (!usableResults) notes.push("Suche lieferte aktuell keine qualifizierten Treffer für den Testbegriff.");
  if (mediaProbe?.detail) notes.push(mediaProbe.detail);
  if (!datesPresent && usableResults) notes.push("Veröffentlichungsdatum fehlt in den gelieferten Stichproben.");
  if (sourceConfig.id === "ccc-media") notes.push("CCC-API liefert kein strukturiertes Lizenzfeld; Rechte müssen pro Video geprüft werden.");
  else if (!licenseInfoPresent && usableResults) notes.push("Lizenzfeld in Stichprobe nicht eindeutig maschinenlesbar.");
  if (sourceConfig.id === "nasa") notes.push("NASA bleibt bewusst Discovery-Quelle (Rechte & Direktwiedergabe pro Asset offen).");
  if (!notes.length) notes.push("Verbindung, Suche, Metadaten, Daten, Lizenzhinweise und Wiedergabelinks funktional.");

  return {
    id: sourceConfig.id,
    name: sourceConfig.name,
    category: sourceConfig.category,
    status,
    statusLabel: TUV_STATUS_LABELS[status],
    checkedAt: new Date().toISOString(),
    durationMs: elapsedMs,
    sampleCount: list.length,
    sampleTitle: first?.title || "",
    checks,
    notes,
    error: ""
  };
}

export async function runSourceTuvCheck(sourceId, fetchImpl = fetch, options = {}) {
  const sourceConfig = TUV_SOURCES.find(entry => entry.id === sourceId);
  if (!sourceConfig) throw new Error(`Unbekannte Videoquelle für Quellen-TÜV: ${sourceId}`);
  const startedAt = Date.now();
  try {
    let records = [];
    if (["internet-archive", "opensource-movies", "fedflix", "prelinger"].includes(sourceId)) {
      records = await searchInternetArchive(sourceConfig.probeQuery, fetchImpl, { limit: 3, source: sourceId, fillQualified: false, pages: 1 });
    } else if (["commons", "commons-cc"].includes(sourceId)) {
      records = await searchCommons(sourceConfig.probeQuery, fetchImpl, { limit: 3, passes: 1, ccRestreamOnly: sourceId === "commons-cc" });
    } else if (sourceId === "ccc-media") {
      records = await searchCccVideos(sourceConfig.probeQuery, fetchImpl, { limit: 3, fillQualified: false, pages: 1 });
    } else if (sourceId === "peertube") {
      records = await searchPeerTubeVideos(sourceConfig.probeQuery, fetchImpl, { limit: 3, pages: 1, ccOnly: true });
    } else if (sourceId === "nasa") {
      records = await searchNasaVideos(sourceConfig.probeQuery, fetchImpl, { limit: 3 });
    } else if (sourceId === "blender-open-movies") {
      records = await searchBlenderOpenMovies(sourceConfig.probeQuery, fetchImpl, { limit: 3 });
    }

    const probeCandidate = records.find(item => isAllowedProbeMediaUrl(sourceId, item)) || records[0] || null;
    const mediaProbe = options.probeMedia === false || !probeCandidate
      ? { checked: false, reachable: false, detail: probeCandidate ? "Medienlink-Abruf übersprungen." : "Kein Medienlink zum Prüfen." }
      : await probeMediaReachability(sourceId, probeCandidate, fetchImpl);

    return assessSourceTuvProbe(sourceConfig, records, mediaProbe, "", Date.now() - startedAt);
  } catch (error) {
    return assessSourceTuvProbe(sourceConfig, [], null, error?.message || "Unbekannter Netzwerkfehler", Date.now() - startedAt);
  }
}

export async function runAllSourceTuvChecks(fetchImpl = fetch, options = {}) {
  const results = [];
  for (let i = 0; i < TUV_SOURCES.length; i += 1) {
    if (i > 0 && options.delayMs) await new Promise(resolve => setTimeout(resolve, options.delayMs));
    results.push(await runSourceTuvCheck(TUV_SOURCES[i].id, fetchImpl, options));
  }
  return {
    updatedAt: new Date().toISOString(),
    sources: results
  };
}
