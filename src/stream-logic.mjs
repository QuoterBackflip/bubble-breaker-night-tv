export const DIRECT_STREAM_MAX_BITRATE = 5_000_000;
import { isSafePeerTubeMediaUrl } from "./peertube.mjs";
import { isSafeBlenderMediaUrl } from "./blender-open-movies.mjs";
import { isSafeNasaMediaUrl } from "./nasa.mjs";
import { isSafeEuropeanaMediaUrl } from "./europeana.mjs";
import { isSafeLocMediaUrl } from "./loc.mjs";
import { isNonCommercialLicense } from "./license-policy.mjs";

export function chooseDirectSource(item) {
  const safeUrl = item?.commonsPageId ? isSafeCommonsMediaUrl : item?.archiveIdentifier ? isSafeInternetArchiveMediaUrl : null;
  if (!safeUrl) return null;
  const sources = (Array.isArray(item.directSources) ? item.directSources : [])
    .filter(source => safeUrl(source?.url) && Number.isFinite(Number(source?.bitrate)) && Number(source.bitrate) > 0 && Number(source.bitrate) <= DIRECT_STREAM_MAX_BITRATE);
  return sources.find(source => source.url === item.selectedDirectSourceUrl)
    || sources.sort((a, b) => Number(a.bitrate) - Number(b.bitrate))[0]
    || null;
}

function hasAssetSpecificRightsEvidence(item) {
  if (!(item?.cccGuid || item?.nasaId)) return true;
  const evidence = String(item?.rightsEvidenceUrl || "").trim();
  if (item?.rightsReview?.userRightsAttested === true && item?.rightsReview?.evidenceProvided !== true) return true;
  const holder = String(item?.rightsHolder || "").trim();
  if (!evidence || !holder) return false;
  try {
    const evidenceUrl = new URL(evidence);
    if (evidenceUrl.protocol !== "https:") return false;
    const sourceUrls = [item.originalPageUrl, item.archivePageUrl].filter(Boolean);
    return !sourceUrls.some(value => {
      try { return new URL(value).href === evidenceUrl.href; } catch { return false; }
    });
  } catch { return false; }
}

export function canPlay(item) {
  const localFile = typeof item?.file === "string" && item.file.trim();
  const directSource = chooseDirectSource(item);
  const duration = Number(item?.durationSeconds ?? item?.browserTechnicalMetadata?.durationSeconds ?? item?.technicalMetadata?.durationSeconds);
  const runtimeAllowed = Number.isFinite(duration) && duration >= 20 * 60 && duration <= 150 * 60 ||
    Number.isFinite(duration) && duration > 0 && duration < 20 * 60 && item?.shortDurationException === true && item?.shortDurationExceptionReviewedAt;
  const directCommons = item?.commonsPageId && isSafeCommonsMediaUrl(item.directMediaUrl) && directSource;
  const directArchive = item?.archiveIdentifier && isSafeInternetArchiveMediaUrl(item.directMediaUrl) && directSource;
  const directCcc = item?.cccGuid && isSafeCccMediaUrl(item.directMediaUrl);
  const directPeerTube = item?.peerTubeUuid && (item?.provider === "blender-open-movies" ? isSafeBlenderMediaUrl(item.directMediaUrl, item.peerTubeUuid) : isSafePeerTubeMediaUrl(item.directMediaUrl, item.peerTubeInstance));
  const directNasa = item?.nasaId && isSafeNasaMediaUrl(item.directMediaUrl);
  const directEuropeana = item?.europeanaId && isSafeEuropeanaMediaUrl(item.directMediaUrl);
  const directLoc = item?.locId && isSafeLocMediaUrl(item.directMediaUrl);
  const noDerivativesTermsAllowed = item?.noDerivatives !== true || item?.rightsReview?.noDerivativesTermsChecked === true;
  const mediaTypeRightsAllowed = item?.videoType === "music-video"
    ? item?.rightsReview?.musicAndMasterRightsChecked === true && item?.rightsReview?.visualRightsChecked === true
    : item?.videoType === "film"
      ? item?.rightsReview?.filmRightsChecked === true && item?.rightsReview?.visualRightsChecked === true
      : true;
  return Boolean(
    item && item.status === "approved" && item.workflowArea !== "archive" && !isNonCommercialLicense(item) && noDerivativesTermsAllowed && runtimeAllowed &&
    item.contentReview?.outcome === "safe" && item.contentReview?.reviewedAt && item.contentReview?.fullVideoAndAudioReviewed === true &&
    item.rightsReview?.twitch === true && item.rightsReview?.kick === true && item.rightsReview?.creatorAndEmbeddedRightsChecked === true && item.rightsReview?.reviewedAt &&
    mediaTypeRightsAllowed && hasAssetSpecificRightsEvidence(item) &&
    typeof item.source === "string" && item.source.trim() &&
    item.redistribution === true &&
    (localFile || directCommons || directArchive || directCcc || directPeerTube || directNasa || directEuropeana || directLoc)
  );
}

export function isSafeInternetArchiveMediaUrl(value) {
  try {
    const url = new URL(value);
    const parts = url.pathname.split("/").filter(Boolean);
    return url.protocol === "https:" && url.hostname === "archive.org" && !url.username && !url.password && !url.port &&
      parts.length === 3 && parts[0] === "download" && /^[A-Za-z0-9._-]{1,120}$/.test(parts[1]) &&
      /\.(?:mp4|webm|ogv|m4v)$/i.test(parts[2]);
  } catch { return false; }
}

export function isSafeCommonsMediaUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "upload.wikimedia.org" &&
      !url.username && !url.password && !url.port &&
      /\.(?:mp4|webm|ogv|ogg|m4v)$/i.test(url.pathname);
  } catch { return false; }
}

export function isSafeCccMediaUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "cdn.media.ccc.de" && !url.username && !url.password && !url.port &&
      /\.mp4$/i.test(url.pathname) && !url.search && !url.hash;
  } catch { return false; }
}

export function decideVote({ skipVotes = 0, keepVotes = 0, minimumVotes = 3 }) {
  const total = skipVotes + keepVotes;
  if (total < minimumVotes) return { outcome: "continue", reason: "insufficient-participation", total };
  return skipVotes > total / 2
    ? { outcome: "skip", reason: "majority", total }
    : { outcome: "continue", reason: "no-skip-majority", total };
}

export function buildQueue(items, previousGenre = "", random = Math.random) {
  const eligible = items.filter(canPlay);
  const queue = [];
  const remaining = [...eligible];
  let lastGenre = previousGenre;

  while (remaining.length) {
    const alternatives = remaining.filter((item) => item.genre && item.genre !== lastGenre);
    const pool = alternatives.length ? alternatives : remaining;
    const chosen = pool[Math.floor(random() * pool.length)];
    queue.push(chosen);
    remaining.splice(remaining.indexOf(chosen), 1);
    lastGenre = chosen.genre || "";
  }
  return queue;
}
