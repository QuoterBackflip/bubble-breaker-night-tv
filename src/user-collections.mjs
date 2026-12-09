function cleanText(value, max = 300) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function safeHttpsUrl(value, max = 1000) {
  const raw = cleanText(value, max);
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password ? parsed.href : "";
  } catch {
    return "";
  }
}

export function resolveItemKey(input = {}) {
  const candidates = [
    input.itemKey,
    input.id ? `cat:${input.id}` : "",
    input.pageId ? `page:${input.pageId}` : "",
    input.cccGuid ? `ccc:${input.cccGuid}` : "",
    input.archiveIdentifier ? `ia:${input.archiveIdentifier}` : "",
    input.commonsPageId ? `commons:${input.commonsPageId}` : "",
    input.peerTubePageId || (input.peerTubeUuid ? `pt:${input.peerTubeUuid}` : ""),
    input.nasaId ? `nasa:${input.nasaId}` : "",
    input.pageUrl || input.originalPageUrl || input.commonsPageUrl || input.archivePageUrl,
    input.directMediaUrl
  ];
  const found = candidates.find(entry => typeof entry === "string" && entry.trim());
  return found ? found.trim().slice(0, 320) : "";
}

export function normalizeWatchlistItem(input = {}) {
  const itemKey = resolveItemKey(input);
  const title = cleanText(input.title, 220);
  if (!itemKey || !title) return null;
  const durationSeconds = Number(input.durationSeconds ?? input.browserTechnicalMetadata?.durationSeconds ?? input.technicalMetadata?.durationSeconds);
  return {
    itemKey,
    id: cleanText(input.id, 80),
    pageId: cleanText(input.pageId, 160),
    title,
    thumbnailUrl: safeHttpsUrl(input.thumbnailUrl || input.previewUrl),
    source: cleanText(input.source || input.providerLabel || input.provider, 160) || "Unbekannte Quelle",
    provider: cleanText(input.provider, 60),
    pageUrl: safeHttpsUrl(input.pageUrl || input.originalPageUrl || input.commonsPageUrl || input.archivePageUrl),
    directMediaUrl: safeHttpsUrl(input.directMediaUrl || input.fileUrl),
    durationSeconds: Number.isFinite(durationSeconds) && durationSeconds > 0 ? Math.round(durationSeconds) : null,
    publishedAt: cleanText(input.publishedAt || input.workDate || input.archivePublishedAt, 80),
    licenseName: cleanText(input.licenseName || input.licenseId, 180) || "Nicht angegeben",
    licenseUrl: safeHttpsUrl(input.licenseUrl || input.rightsEvidenceUrl || input.licenseEvidenceUrl),
    savedAt: cleanText(input.savedAt, 60) || new Date().toISOString()
  };
}

export function normalizeWatchlist(list = []) {
  if (!Array.isArray(list)) return [];
  const dedup = new Map();
  for (const raw of list) {
    const normalized = normalizeWatchlistItem(raw);
    if (normalized && !dedup.has(normalized.itemKey)) dedup.set(normalized.itemKey, normalized);
  }
  return [...dedup.values()].slice(0, 500);
}

export function toggleWatchlistItem(list = [], rawItem = {}) {
  const normalizedList = normalizeWatchlist(list);
  const item = normalizeWatchlistItem(rawItem);
  if (!item) throw new Error("Eintrag für die Merkliste benötigt mindestens Titel und Kennung.");
  const existingIndex = normalizedList.findIndex(entry => entry.itemKey === item.itemKey);
  if (existingIndex >= 0) {
    const next = normalizedList.filter((_, idx) => idx !== existingIndex);
    return { saved: false, item: normalizedList[existingIndex], items: next };
  }
  const next = [{ ...item, savedAt: new Date().toISOString() }, ...normalizedList].slice(0, 500);
  return { saved: true, item: next[0], items: next };
}

export const HISTORY_KINDS = Object.freeze(["played", "discovered", "saved", "skipped"]);

export function normalizeHistoryEntry(input = {}) {
  const kind = HISTORY_KINDS.includes(input.kind) ? input.kind : "";
  const itemKey = resolveItemKey(input);
  const title = cleanText(input.title, 220);
  if (!kind || !itemKey || !title) return null;
  const durationSeconds = Number(input.durationSeconds ?? input.browserTechnicalMetadata?.durationSeconds ?? input.technicalMetadata?.durationSeconds);
  return {
    itemKey,
    kind,
    catalogId: cleanText(input.catalogId || input.id, 80),
    pageId: cleanText(input.pageId, 160),
    title,
    source: cleanText(input.source || input.providerLabel || input.provider, 160) || "Unbekannte Quelle",
    provider: cleanText(input.provider, 60),
    pageUrl: safeHttpsUrl(input.pageUrl || input.originalPageUrl || input.commonsPageUrl || input.archivePageUrl),
    durationSeconds: Number.isFinite(durationSeconds) && durationSeconds > 0 ? Math.round(durationSeconds) : null,
    publishedAt: cleanText(input.publishedAt || input.workDate, 80),
    licenseName: cleanText(input.licenseName || input.licenseId, 180),
    timestamp: cleanText(input.timestamp, 60) || new Date().toISOString()
  };
}

export function normalizeHistory(list = []) {
  if (!Array.isArray(list)) return [];
  const valid = [];
  const seen = new Set();
  for (const raw of list) {
    const entry = normalizeHistoryEntry(raw);
    if (!entry) continue;
    const dedupKey = `${entry.kind}:${entry.itemKey}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    valid.push(entry);
  }
  return valid.slice(0, 500);
}

export function recordHistoryEntry(list = [], rawInput = {}) {
  const entry = normalizeHistoryEntry({ ...rawInput, timestamp: rawInput.timestamp || new Date().toISOString() });
  if (!entry) return normalizeHistory(list);
  const current = normalizeHistory(list);
  const filtered = current.filter(existing => !(existing.kind === entry.kind && existing.itemKey === entry.itemKey));
  return [entry, ...filtered].slice(0, 500);
}

export function filterHistoryEntries(list = [], kind = "all") {
  const normalized = normalizeHistory(list);
  if (!kind || kind === "all") return normalized;
  return normalized.filter(entry => entry.kind === kind);
}
