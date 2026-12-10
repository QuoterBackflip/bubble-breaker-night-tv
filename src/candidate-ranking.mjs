import { DIRECT_STREAM_MAX_BITRATE } from "./stream-logic.mjs";
import { MAX_STANDARD_SECONDS, MIN_SHORT_WINDOW_SECONDS, MIN_STANDARD_SECONDS } from "./discovery-state.mjs";

function hasSubtitles(item) {
  return Boolean(
    item?.captionsUrl ||
    (Array.isArray(item?.captions) && item.captions.length > 0) ||
    (Array.isArray(item?.englishCaptions) && item.englishCaptions.length > 0) ||
    (Array.isArray(item?.germanCaptions) && item.germanCaptions.length > 0)
  );
}

function getEffectiveBitrate(item) {
  const candidates = [];
  if (Number.isFinite(Number(item?.estimatedBitrate)) && Number(item.estimatedBitrate) > 0) {
    candidates.push(Number(item.estimatedBitrate));
  }
  if (Array.isArray(item?.directSources)) {
    for (const src of item.directSources) {
      if (Number.isFinite(Number(src?.bitrate)) && Number(src.bitrate) > 0) {
        candidates.push(Number(src.bitrate));
      }
    }
  }
  if (!candidates.length) {
    const duration = Number(item?.durationSeconds);
    const size = Number(item?.size);
    if (duration > 0 && size > 0) {
      candidates.push((size * 8) / duration);
    }
  }
  return candidates.length ? Math.min(...candidates) : null;
}

function countPriorSourceRejections(item, catalog = [], rejectedEntries = []) {
  const provider = String(item?.provider || "").toLowerCase();
  const source = String(item?.source || "").toLowerCase();
  let rejections = 0;

  for (const entry of Array.isArray(catalog) ? catalog : []) {
    if (!entry || entry.id === item?.id) continue;
    const sameOrigin = (provider && String(entry.provider || "").toLowerCase() === provider) ||
      (source && String(entry.source || "").toLowerCase() === source);
    if (!sameOrigin) continue;
    if (entry.status === "blocked" || entry.workflowArea === "archive" || entry.contentReview?.outcome === "rejected") {
      rejections += 1;
    }
  }

  for (const rejected of Array.isArray(rejectedEntries) ? rejectedEntries : []) {
    if (typeof rejected === "object" && rejected) {
      const sameOrigin = (provider && String(rejected.provider || "").toLowerCase() === provider) ||
        (source && String(rejected.source || "").toLowerCase() === source);
      if (sameOrigin) rejections += 1;
    }
  }

  return rejections;
}

/**
 * Pure review-list prioritization aid.
 * Never approves candidates, never writes workflow flags, and never admits items to the send list.
 */
export function scoreCandidateForReview(item, catalog = [], options = {}) {
  const duration = Number(item?.durationSeconds ?? item?.technicalMetadata?.durationSeconds);
  let durationScore = 0;
  let durationReason = "Laufzeit unbekannt (+0)";
  if (Number.isFinite(duration) && duration >= MIN_STANDARD_SECONDS && duration <= MAX_STANDARD_SECONDS) {
    durationScore = 30;
    durationReason = "Ziellänge 20–150 Min. (+30)";
  } else if (Number.isFinite(duration) && duration >= MIN_SHORT_WINDOW_SECONDS && duration < MIN_STANDARD_SECONDS) {
    durationScore = 15;
    durationReason = "Kurzfenster 5–20 Min. (+15)";
  }

  const lang = String(item?.language || item?.descriptionLanguage || "").trim().toLowerCase();
  const languageKnown = Boolean(lang && !/^(unknown|unbekannt|n\/a|-|nicht angegeben)$/.test(lang));
  const languageScore = languageKnown ? 15 : 0;

  const bitrate = getEffectiveBitrate(item);
  let bitrateScore = 5;
  let bitrateReason = "Bitrate unbekannt (+5)";
  if (bitrate != null && bitrate <= DIRECT_STREAM_MAX_BITRATE) {
    bitrateScore = 20;
    bitrateReason = `Stream <= 5 Mbit/s (${Math.round(bitrate / 1000)} kbps, +20)`;
  } else if (bitrate != null) {
    bitrateScore = 0;
    bitrateReason = "Bitrate > 5 Mbit/s (+0)";
  }

  const subtitleScore = hasSubtitles(item) ? 15 : 0;
  const rejections = countPriorSourceRejections(item, catalog, options.rejectedEntries);
  const rejectionPenalty = Math.min(30, rejections * 10);
  const licenseHintBonus = item?.rightsSignalEligible ? 10 : 0;

  const rawScore = durationScore + languageScore + bitrateScore + subtitleScore + licenseHintBonus - rejectionPenalty;
  const score = Math.max(0, Math.min(100, rawScore));

  const reasons = [
    durationReason,
    languageKnown ? `Sprache erkannt (${lang}, +15)` : "Sprache unbekannt (+0)",
    bitrateReason,
    subtitleScore ? "Untertitel vorhanden (+15)" : "Keine Untertitel (+0)",
    ...(licenseHintBonus ? ["Klare Lizenzangabe (+10)"] : []),
    ...(rejectionPenalty > 0 ? [`Vorherige Ablehnungen derselben Quelle (${rejections}, -${rejectionPenalty})`] : [])
  ];

  return {
    score,
    reasons,
    breakdown: {
      duration: durationScore,
      language: languageScore,
      bitrate: bitrateScore,
      subtitles: subtitleScore,
      licenseHint: licenseHintBonus,
      sourceRejectionPenalty: -rejectionPenalty
    }
  };
}

export function rankCandidatesForReview(items, catalog = [], options = {}) {
  return (Array.isArray(items) ? items : [])
    .map(item => ({
      item,
      ranking: scoreCandidateForReview(item, catalog, options)
    }))
    .sort((a, b) => b.ranking.score - a.ranking.score);
}
