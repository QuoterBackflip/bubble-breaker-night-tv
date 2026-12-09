import { canPlay } from "./stream-logic.mjs";
import { evaluateVideoQuality } from "./quality-gate.mjs";

export function classifyProgramCategory(item = {}) {
  const provider = String(item.provider || "").toLowerCase();
  const videoType = String(item.videoType || "").toLowerCase();
  const text = [
    item.title,
    item.genre,
    item.description,
    item.source,
    ...(Array.isArray(item.categories) ? item.categories : [])
  ].filter(Boolean).join(" ").toLowerCase();

  if (videoType === "animation" || provider === "blender-open-movies" || /\b(animation|animated|cartoon|blender open movie)\b/.test(text)) {
    return "Animationsfilm";
  }
  if (provider === "ccc-media" || item.cccGuid || (videoType === "lecture" && /\b(ccc|chaos|congress|crypt|hack|security|kernel|linux|network|computer|tech)\b/.test(text))) {
    return "CCC-Technikvortrag";
  }
  if (provider === "nasa" || item.nasaId || /\b(space|apollo|astronomy|nasa|galaxy|planet|observatory|weltraum|telescope|mars|orbit|solar)\b/.test(text)) {
    return "Weltraum- & Wissenschaftsdoku";
  }
  if (provider === "prelinger" || provider === "fedflix" || /\b(prelinger|archive|historical|historic|archiv|19[2-7]\d|newsreel|classic)\b/.test(text)) {
    return "Historisches Archivvideo";
  }
  if (videoType === "film" || provider === "opensource-movies" || /\b(feature film|spielfilm|silent film|fiction film|cinema)\b/.test(text)) {
    return "Alter Spielfilm / Film";
  }
  if (videoType === "music-video" || videoType === "live-recording") {
    return "Musik & Live-Mitschnitt";
  }
  if (videoType === "documentary" || videoType === "reportage" || /\b(documentary|dokumentation|reportage)\b/.test(text)) {
    return "Dokumentation & Reportage";
  }
  if (videoType === "lecture") {
    return "Vortrag & Wissen";
  }
  return "Kultur & Entdeckung";
}

export function formatRuntimeLabel(totalSeconds) {
  const secs = Math.max(0, Math.round(Number(totalSeconds) || 0));
  if (!secs) return "0 Min.";
  const hours = Math.floor(secs / 3600);
  const minutes = Math.round((secs % 3600) / 60);
  if (hours > 0) return `${hours} Std. ${String(minutes).padStart(2, "0")} Min.`;
  return `${minutes} Min.`;
}

function itemDuration(item) {
  const d = Number(item?.durationSeconds ?? item?.browserTechnicalMetadata?.durationSeconds ?? item?.technicalMetadata?.durationSeconds);
  return Number.isFinite(d) && d > 0 ? Math.round(d) : 0;
}

export function buildNightProgram(catalog = [], options = {}) {
  const items = Array.isArray(catalog) ? catalog : [];
  const skippedIds = new Set(Array.isArray(options.skippedIds) ? options.skippedIds : [...(options.skippedIds || [])]);
  const playedIds = new Set(Array.isArray(options.playedIds) ? options.playedIds : [...(options.playedIds || [])]);
  const maxItems = Math.max(1, Math.min(30, Math.floor(Number(options.maxItems) || 12)));
  const random = typeof options.random === "function" ? options.random : Math.random;

  // Strictly only legally cleared, stream-safe, playable items enter the Night Program.
  const eligible = items.filter(item => canPlay(item) && !skippedIds.has(item.id));
  const reviewCandidatesCount = items.filter(item =>
    item.workflowArea === "review" &&
    item.discoveryDisposition !== "rejected" &&
    item.contentSafety?.state !== "exclude" &&
    !canPlay(item)
  ).length;

  const remaining = eligible.map(item => ({
    item,
    category: classifyProgramCategory(item),
    provider: item.provider || (item.cccGuid ? "ccc-media" : item.archiveIdentifier ? "internet-archive" : item.commonsPageId ? "commons" : "lokal"),
    quality: evaluateVideoQuality(item),
    durationSeconds: itemDuration(item),
    unseen: !playedIds.has(item.id) && !(Number(item.playCount) > 0)
  }));

  const lineup = [];
  const usedCategories = new Map();
  let lastCategory = String(options.previousCategory || "");
  let lastProvider = "";

  while (remaining.length && lineup.length < maxItems) {
    const scored = remaining.map((candidate, index) => {
      let score = 0;
      if (candidate.unseen) score += 100;
      if (candidate.quality.level === "green") score += 30;
      else if (candidate.quality.level === "yellow") score += 12;
      if (candidate.category !== lastCategory) score += 60;
      if (candidate.provider !== lastProvider) score += 25;
      const categoryRepeats = usedCategories.get(candidate.category) || 0;
      score -= categoryRepeats * 35;
      score += random() * 5;
      return { candidate, index, score };
    });

    scored.sort((a, b) => b.score - a.score);
    const chosen = scored[0].candidate;
    remaining.splice(scored[0].index, 1);

    lineup.push({
      id: chosen.item.id,
      title: chosen.item.title,
      genre: chosen.item.genre || "",
      source: chosen.item.source || "",
      provider: chosen.provider,
      workflowArea: chosen.item.workflowArea,
      programOrder: lineup.length + 1,
      programCategory: chosen.category,
      durationSeconds: chosen.durationSeconds,
      publishedAt: chosen.item.publishedAt || "",
      unseen: chosen.unseen,
      quality: chosen.quality
    });

    lastCategory = chosen.category;
    lastProvider = chosen.provider;
    usedCategories.set(chosen.category, (usedCategories.get(chosen.category) || 0) + 1);
  }

  const totalDurationSeconds = lineup.reduce((sum, entry) => sum + (entry.durationSeconds || 0), 0);
  const categorySummary = [...usedCategories.entries()].map(([category, count]) => ({ category, count }));

  return {
    generatedAt: new Date().toISOString(),
    items: lineup,
    nextItem: lineup[0] || null,
    preparedNext: lineup[1] || null,
    totalDurationSeconds,
    totalDurationFormatted: formatRuntimeLabel(totalDurationSeconds),
    categorySummary,
    eligibleCount: eligible.length,
    reviewCandidatesCount,
    legalNotice: "Im Nachtprogramm laufen ausschließlich Videos mit bestätigter Inhalts- und Rechtefreigabe."
  };
}
