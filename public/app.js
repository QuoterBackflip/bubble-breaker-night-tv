import { buildQueue, decideVote, isSafeCommonsMediaUrl, isSafeInternetArchiveMediaUrl } from "/stream-logic.mjs";
import { buildChaosBatchPlan, discoveryPageQueryKey, filterCurrentSearchResults, filterUnmanagedDiscoveryResults, isKnownDiscoveryPage, normalizeChaosSession, normalizeDiscoveryHistory, rememberChaosBatch, rememberKnownDiscoveryPage, resolveDurationWindow, selectDiverseDiscoveryResults } from "/discovery-state.mjs";
import { paginateReviewCandidates } from "/review-performance.mjs";
import { getAutoRightsEvidence, findRightsTemplateForSource } from "/rights-evidence.mjs";
import { PEERTUBE_INSTANCES } from "/peertube.mjs";
import { evaluateVideoQuality, assessCccTimeliness } from "/quality-gate.mjs";
import { resolveItemKey } from "/user-collections.mjs";
import { formatRuntimeLabel } from "/night-program.mjs";
import { scoreCandidateForReview } from "/candidate-ranking.mjs";

document.documentElement.dataset.nightTvRuntime = "ready";

const $ = (selector) => document.querySelector(selector);
const player = $("#player");
const screen = $(".screen-wrap");
let reviewPage = 0;
let activeReviewPreview = null;
function loadDiscoveryHistory() {
  try { return normalizeDiscoveryHistory(JSON.parse(localStorage.getItem("night-tv-discovery-history") || "{}")); }
  catch { return normalizeDiscoveryHistory({}); }
}
function saveDiscoveryHistory() {
  try { localStorage.setItem("night-tv-discovery-history", JSON.stringify(state.chaosHistory)); }
  catch {}
}
const CHAOS_SESSION_KEY = "night-tv-chaos-session-v3";
function loadChaosSession() {
  try {
    return normalizeChaosSession(JSON.parse(localStorage.getItem(CHAOS_SESSION_KEY) || "null"));
  } catch { return null; }
}
const restoredChaos = loadChaosSession();
const WATCHLIST_BACKUP_KEY = "night-tv-watchlist-v1";
const state = { catalog: [], queue: [], current: null, restoredPlayback: null, sessionId: "", triedPlaybackSources: new Set(), status: "stopped", error: "", temporarilyFailed: new Set(), votes: { skip: 0, keep: 0 }, minimumVotes: 3, voteTimer: null, ticker: null, startedAt: 0, discoveryResults: [], discoveryQuery: "", searchSessionId: restoredChaos?.searchSessionId || crypto.randomUUID(), discoverySelected: new Set(), chaosActive: restoredChaos?.active === true, chaosPaused: restoredChaos?.paused === true, chaosPlan: restoredChaos?.plan || [], chaosPlanIndex: restoredChaos?.index || 0, chaosPages: new Set(restoredChaos?.pageIds || []), chaosQueriedPages: new Set(), chaosQualified: new Set(restoredChaos?.qualifiedIds || []), chaosStats: restoredChaos?.stats || { unknown: 0, outside: 0, excluded: 0, noRightsSignal: 0, unsupported: 0, duplicate: 0, failures: 0, staged: 0, irrelevant: 0, clusterCap: 0, regionCap: 0 }, manualStats: null, chaosLastError: restoredChaos?.lastError || "", chaosBatches: restoredChaos?.batches || 0, chaosRunId: restoredChaos?.runId || crypto.randomUUID(), chaosRunLog: restoredChaos?.runLog || [], chaosHistory: loadDiscoveryHistory(), watchlist: [], watchlistKeys: new Set(), historyEntries: [], historyKind: "all", historyCounts: { all: 0, played: 0, discovered: 0, saved: 0, skipped: 0 }, nightProgram: null, sourceTuv: null, tuvBusy: false, reviewSortByRanking: false, nightSchedule: null, chatPoll: null, chatPollTimer: null, additionalAdapters: [] };

function saveWatchlistBackup(items) {
  try { localStorage.setItem(WATCHLIST_BACKUP_KEY, JSON.stringify(Array.isArray(items) ? items : [])); } catch {}
}

function loadWatchlistBackup() {
  try {
    const parsed = JSON.parse(localStorage.getItem(WATCHLIST_BACKUP_KEY) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

function isItemStarred(item) {
  const key = resolveItemKey(item);
  return Boolean(key && state.watchlistKeys.has(key));
}

function buildCollectionPayload(item) {
  return {
    id: item.id || "",
    pageId: item.pageId ? String(item.pageId) : "",
    itemKey: resolveItemKey(item),
    title: item.title || "",
    thumbnailUrl: item.thumbnailUrl || item.previewUrl || "",
    source: item.source || item.provider || "Unbekannte Quelle",
    provider: item.provider || "",
    pageUrl: item.pageUrl || item.originalPageUrl || item.commonsPageUrl || item.archivePageUrl || "",
    directMediaUrl: item.directMediaUrl || "",
    durationSeconds: item.durationSeconds ?? item.browserTechnicalMetadata?.durationSeconds ?? item.technicalMetadata?.durationSeconds ?? null,
    publishedAt: item.publishedAt || item.workDate || "",
    licenseName: item.licenseName || item.licenseId || "Nicht angegeben",
    licenseUrl: item.licenseUrl || item.rightsEvidenceUrl || item.licenseEvidenceUrl || ""
  };
}

async function recordClientHistory(item, kind) {
  try {
    await fetch("/api/history", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...buildCollectionPayload(item), kind })
    });
    await loadHistory();
  } catch {}
}

function updateAllStarButtons() {
  document.querySelectorAll(".star-button[data-item-key]").forEach(btn => {
    const active = state.watchlistKeys.has(btn.dataset.itemKey);
    btn.setAttribute("aria-pressed", String(active));
    btn.textContent = active ? "★ Gemerkt" : "☆ Merken";
  });
}

function createStarButton(item) {
  const key = resolveItemKey(item);
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "button button-quiet star-button";
  btn.dataset.itemKey = key;
  const starred = isItemStarred(item);
  btn.setAttribute("aria-pressed", String(starred));
  btn.textContent = starred ? "★ Gemerkt" : "☆ Merken";
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      const response = await fetch("/api/watchlist/toggle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ item: buildCollectionPayload(item) })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Merkliste konnte nicht aktualisiert werden.");
      state.watchlist = Array.isArray(result.items) ? result.items : [];
      state.watchlistKeys = new Set(state.watchlist.map(entry => entry.itemKey));
      saveWatchlistBackup(state.watchlist);
      updateAllStarButtons();
      renderWatchlist();
      await loadHistory();
    } catch (error) {
      $("#discovery-message").textContent = error.message;
    } finally {
      btn.disabled = false;
    }
  });
  return btn;
}

function createQualityBlock(item) {
  const quality = item.quality || evaluateVideoQuality(item);
  const block = document.createElement("div");
  block.className = `quality-block quality-${quality.level}`;
  const head = document.createElement("div");
  head.className = "quality-header";
  const label = document.createElement("span");
  label.className = "quality-label";
  label.textContent = `Ampel: ${quality.label}`;
  const score = document.createElement("span");
  score.className = "quality-score";
  score.textContent = `${quality.score}/${quality.maxScore} Kriterien · ${quality.legallyCleared ? "Rechte freigegeben" : "Rechte gesperrt"}`;
  head.append(label, score);
  const summary = document.createElement("small");
  summary.className = "muted";
  summary.textContent = `${quality.summary} ${quality.legalSeparationNote}`;
  const details = document.createElement("details");
  details.className = "quality-details";
  const detailsSummary = document.createElement("summary");
  detailsSummary.textContent = "8 Qualitätskriterien anzeigen";
  const list = document.createElement("ul");
  list.className = "quality-criteria-list";
  for (const criterion of quality.criteria || []) {
    const li = document.createElement("li");
    li.dataset.ok = String(Boolean(criterion.ok));
    li.textContent = `${criterion.ok ? "✓" : "○"} ${criterion.label}: ${criterion.detail}`;
    list.append(li);
  }
  details.append(detailsSummary, list);
  block.append(head, summary, details);
  return block;
}

function createCccTimelinessBlock(item) {
  const timeliness = item.quality?.cccTimeliness || assessCccTimeliness(item);
  if (!timeliness) return null;
  const note = document.createElement("p");
  note.className = `timeliness-note${timeliness.isHistoricSoftwareWarning ? " is-historic-warning" : ""}`;
  note.textContent = `CCC Aktualität (${timeliness.badgeText}): ${timeliness.summary}`;
  return note;
}
$("#chaos-button").addEventListener("click", () => {
  $("#chaos-progress").textContent = "Suchlauf startet · verbinde die aktiven Quellen …";
  runChaosBatch();
});

function persistChaosSession() {
  try { localStorage.setItem(CHAOS_SESSION_KEY, JSON.stringify({ active: state.chaosActive, paused: state.chaosPaused, plan: state.chaosPlan, index: state.chaosPlanIndex,
    searchSessionId: state.searchSessionId, pageIds: [...state.chaosPages].slice(-5_000), qualifiedIds: [...state.chaosQualified].slice(-500), stats: state.chaosStats, batches: state.chaosBatches, lastError: state.chaosLastError, runId: state.chaosRunId, runLog: state.chaosRunLog })); }
  catch {}
}

function archiveChaosRun(reason = "replaced") {
  if (!state.chaosPlan.length) return;
  const key = "night-tv-chaos-run-archive-v1";
  let archive = [];
  try { archive = JSON.parse(localStorage.getItem(key) || "[]"); } catch {}
  if (!Array.isArray(archive)) archive = [];
  if (archive.some(run => run?.runId === state.chaosRunId)) return;
  archive.push({ runId: state.chaosRunId, savedAt: new Date().toISOString(), reason, sessionId: state.searchSessionId,
    plannedBatches: state.chaosPlan.length, completedBatches: state.chaosPlanIndex,
    topics: [...new Set(state.chaosRunLog.map(row => row.topic))], sources: [...new Set(state.chaosRunLog.map(row => row.source))],
    stats: state.chaosStats, log: state.chaosRunLog.slice(-500), results: state.discoveryResults.slice(0, 100).map(item => ({ pageId: item.pageId, provider: item.provider, title: item.title, pageUrl: item.pageUrl, country: item.country, videoType: item.videoType, durationSeconds: item.durationSeconds, publishedAt: item.publishedAt, discoveryTopic: item.discoveryTopic, discoveryCluster: item.discoveryCluster, discoveryRegion: item.discoveryRegion, alreadyAdded: item.alreadyAdded })) });
  try { localStorage.setItem(key, JSON.stringify(archive.slice(-20))); } catch {}
  renderChaosArchive();
}

function renderChaosTopicCatalog() {
  // Topic discovery is user directed and no longer bound to a fixed niche list.
}

function activeDurationWindow() {
  return resolveDurationWindow(Boolean($("#include-short-window")?.checked));
}

function updateDurationWindowStatus() {
  const statusEl = $("#duration-window-status");
  if (!statusEl) return;
  const win = activeDurationWindow();
  statusEl.textContent = win.includeShort5To20
    ? "Aktives Längenfenster: 5–150 Min. (inkl. 5–20 Min. Kurzvideo-Ausnahme ausdrücklich bestätigt; Freigabe bleibt gesperrt)."
    : "Aktives Längenfenster: 20–150 Min. (Standard).";
}

function renderDiscoveryFilterStats(statsOverride = null, windowOverride = null) {
  const container = $("#discovery-filter-stats");
  if (!container) return;
  const stats = statsOverride || (state.chaosActive || state.chaosRunLog.length ? state.chaosStats : state.manualStats);
  if (!stats) {
    container.hidden = true;
    container.replaceChildren();
    return;
  }
  const win = windowOverride || activeDurationWindow();
  const entries = [
    ["Übernommen / Prüfbar", stats.staged ?? 0],
    ["Dubletten / Bekannt", stats.duplicate ?? 0],
    [`Außerhalb ${win.includeShort5To20 ? "5–150" : "20–150"} Min.`, stats.outside ?? 0],
    ["Ohne Laufzeit / Info-only", stats.unknown ?? 0],
    ["Ohne Lizenzsignal", stats.noRightsSignal ?? 0],
    ["Inhaltsfilter-Ausschluss", stats.excluded ?? 0],
    ["Format / URL ungeeignet", stats.unsupported ?? 0],
    ["Themen-/Regionslimit", (stats.clusterCap ?? 0) + (stats.regionCap ?? 0)],
    ["Such-/Übernahmefehler", stats.failures ?? 0]
  ];
  container.replaceChildren();
  for (const [label, value] of entries) {
    const cell = document.createElement("div");
    cell.className = "filter-stat-cell";
    const titleEl = document.createElement("span");
    titleEl.textContent = label;
    const valueEl = document.createElement("strong");
    valueEl.textContent = String(value);
    cell.append(titleEl, valueEl);
    container.append(cell);
  }
  container.hidden = false;
}

function renderChaosDiagnostics() {
  const details = $("#chaos-run-diagnostics");
  const list = $("#chaos-run-log");
  if (!list) return;
  list.replaceChildren();
  if (details) details.hidden = !state.chaosRunLog.length && !state.chaosActive;
  const winLabel = activeDurationWindow().includeShort5To20 ? "5–150 Min." : "20–150 Min.";
  if (!state.chaosRunLog.length) {
    const item = document.createElement("li"); item.textContent = "In diesem Suchlauf wurden noch keine Themen oder Quellen abgefragt."; list.append(item); return;
  }
  for (const row of state.chaosRunLog) {
    const item = document.createElement("li");
    const sourceName = row.source === "commons" ? "Wikimedia Commons"
      : row.source === "commons-cc" ? "Wikimedia Commons · CC-Filter"
        : row.source === "nasa" ? "NASA Image and Video Library"
          : row.source === "ccc-media" ? "CCC media.ccc.de"
            : row.source === "prelinger" ? "Prelinger Archives"
              : row.source === "opensource-movies" ? "Open Source Movies (IA)"
                : row.source === "fedflix" ? "FedFlix / NARA (IA)"
                  : row.source === "blender-open-movies" ? "Blender Open Movies"
                    : row.source === "peertube" ? "PeerTube CC-Netzwerk"
                      : row.source === "europeana" ? "Europeana"
                        : row.source === "loc" ? "Library of Congress"
                          : "Internet Archive";
    item.textContent = row.skipped
      ? `${sourceName} · Stufe ${row.tier}: ${row.tierLabel || row.topic} · übersprungen; vorherige Stufe lieferte ${row.relevant} verwertbare Treffer`
      : `${sourceName} · Stufe ${row.tier}: ${row.tierLabel || row.topic} · „${row.query}“, ab Seite ${row.page || 1} · ${row.apiPages || 0} API-Seiten / ${row.received} Rohfunde, ${row.qualifiedBeforeDate || 0} technisch passend vor Datum, ${row.dateFiltered} außerhalb „${row.dateMode || "Zeitraum"}" (davon ${row.unknownDate} ohne Upload-Datum), ${row.unknownDuration} ohne Laufzeit, ${row.outsideDuration} außerhalb ${winLabel}, ${row.unsupportedFormat} Format/URL ungeeignet, ${row.missingLicenseSignal} ohne Lizenzsignal, ${row.unsafeMetadata} Safety-Ausschlüsse, ${row.duplicate} bekannte oder wiederholte IDs, ${row.relevant} prüfbar, ${row.staged} neu übernommen${row.clusterCap || row.regionCap ? `, ${row.clusterCap} Themenlimit, ${row.regionCap} Regionslimit` : ""}${row.error ? ` · Fehler: ${row.error}` : ""}`;
    list.append(item);
  }
  renderDiscoveryFilterStats();
}

function renderChaosArchive() {
  const list = $("#chaos-run-archive");
  if (!list) return;
  list.replaceChildren();
  let archive = [];
  try { archive = JSON.parse(localStorage.getItem("night-tv-chaos-run-archive-v1") || "[]"); } catch {}
  const rows = Array.isArray(archive) ? archive.slice(-20).reverse() : [];
  if (!rows.length) {
    const item = document.createElement("li"); item.textContent = "Noch keine Suchläufe abgelegt."; list.append(item); return;
  }
  for (const run of rows) {
    const item = document.createElement("li");
    const date = run.savedAt ? new Date(run.savedAt).toLocaleString() : "Datum unbekannt";
    const sources = Array.isArray(run.sources) ? run.sources.join(", ") : "keine Quelle";
    const topics = Array.isArray(run.topics) ? run.topics.join(", ") : "keine Themen";
    const resultCount = Array.isArray(run.results) ? run.results.length : 0;
    item.textContent = `${date} · ${run.completedBatches || 0}/${run.plannedBatches || 0} Abfragen · ${sources} · ${resultCount} Trefferaufzeichnungen · Themen: ${topics}`;
    list.append(item);
  }
}

async function setPlayback(status, error = "") {
  const response = await fetch("/api/playback", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status, error, itemId: state.current?.id || null, currentTime: state.current ? player.currentTime || 0 : 0 }) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Wiedergabestatus konnte nicht gespeichert werden.");
  state.status = result.status; state.error = result.error || ""; renderPlaybackState();
}
function renderPlaybackState() {
  const labels = { stopped: "Gestoppt", playing: "Läuft", paused: "Pausiert", waiting: "Standby · wartet auf freigegebene Medien", error: `Fehler: ${state.error || "Wiedergabe fehlgeschlagen"}` };
  $("#playback-status").textContent = labels[state.status] || labels.stopped;
  $("#status-indicator").className = `status-indicator ${state.status}`;
  $("#start-button").disabled = ["playing", "paused"].includes(state.status);
  $("#pause-button").disabled = !["playing", "paused", "waiting"].includes(state.status);
  $("#pause-button").textContent = state.status === "paused" ? "Fortsetzen" : "Pausieren";
}

function formatDuration(seconds) {
  if (!Number.isFinite(Number(seconds)) || Number(seconds) < 0) return "Laufzeit nicht angegeben";
  const mins = Math.floor(seconds / 60).toString().padStart(2, "0");
  const secs = Math.floor(seconds % 60).toString().padStart(2, "0");
  return `${mins}:${secs}`;
}

function formatBytes(value) {
  if (!Number.isFinite(Number(value)) || Number(value) <= 0) return "Größe nicht angegeben";
  return Number(value) >= 1024 ** 3 ? `${(value / 1024 ** 3).toFixed(2)} GB` : `${(value / 1024 ** 2).toFixed(2)} MB`;
}

// Theora (.ogv) spielen Chrome (ab 123) und Safari nicht mehr ab. Ist die gespeicherte
// Auswahl nicht abspielbar, nimmt die Vorschau die beste abspielbare Datei bis 5 Mbit/s.
function previewPlayable(source) {
  const name = String(source?.url || source?.name || "").toLowerCase().split("?")[0];
  const probe = document.createElement("video");
  if (name.endsWith(".ogv") || name.endsWith(".ogg")) return Boolean(probe.canPlayType('video/ogg; codecs="theora"'));
  if (name.endsWith(".webm")) return Boolean(probe.canPlayType("video/webm"));
  return true;
}
function previewRank(source) {
  const name = String(source?.url || source?.name || "").toLowerCase();
  const type = String(source?.type || "").toLowerCase();
  if (/\.(?:mp4|m4v)$/.test(name) && (type.includes("h.264") || type.includes("512kb"))) return 0;
  if (/\.(?:mp4|m4v)$/.test(name)) return 1;
  if (name.endsWith(".webm")) return 2;
  return 3;
}
function pickPreviewSource(item) {
  const eligible = (item.directSources || []).filter(source => Number(source.bitrate) > 0 && Number(source.bitrate) <= 5_000_000);
  const selected = eligible.find(source => source.url === item.selectedDirectSourceUrl);
  if (selected && previewPlayable(selected)) return selected;
  const playable = eligible.filter(previewPlayable);
  return [...(playable.length ? playable : eligible)].sort((a, b) => previewRank(a) - previewRank(b) || Number(a.bitrate) - Number(b.bitrate))[0];
}
function formatBitrate(bitsPerSecond) {
  return Number.isFinite(Number(bitsPerSecond)) && Number(bitsPerSecond) > 0
    ? `${(Number(bitsPerSecond) / 1_000_000).toFixed(2)} Mbit/s` : "Bitrate unbekannt";
}

function assessMetadataFallback(item) {
  return { state: "review", label: "Prüfung erforderlich", reasons: ["Für diesen älteren Katalogeintrag liegen keine auswertbaren Inhaltsmetadaten vor."] };
}

async function postWorkflow(id, action, body = {}) {
  const response = await fetch(`/api/candidates/${encodeURIComponent(id)}/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Workflow konnte nicht gespeichert werden.");
  return result;
}

async function loadCatalog() {
  const response = await fetch("/api/catalog");
  state.catalog = await response.json();
  if (!state.current && state.restoredPlayback?.itemId && ["playing", "paused"].includes(state.status)) {
    state.current = state.catalog.find(item => item.id === state.restoredPlayback.itemId && item.playable && item.workflowArea === "send-list") || null;
    state.restoredPlayback = null;
  }
  const persistedQueue = state.catalog.filter(item => item.workflowArea === "send-list" && item.playable);
  const queuedIds = new Set([...state.queue.map(item => item.id), state.current?.id].filter(Boolean));
  state.queue.push(...persistedQueue.filter(item => !queuedIds.has(item.id)));
  renderLibrary();
  updateCandidateCounts();
  renderCandidates();
  renderQueue();
  loadNightProgram();
  if (["playing", "waiting"].includes(state.status)) {
    refillQueue();
    if (!state.current && state.queue.length) playNext();
    else if (state.current) {
      $("#now-title").textContent = state.current.title;
      $("#now-meta").textContent = "Wiedergabe läuft im Broadcaster-Player";
      showIdle("Wiedergabe im Broadcaster", "Diese Verwaltungsseite lädt den Stream nicht ein zweites Mal. Öffne die Broadcast-Ansicht für das laufende Bild.");
    }
  }
}

function eligibleItems() { return state.catalog.filter((item) => item.playable && item.workflowArea === "send-list" && !state.temporarilyFailed.has(item.id)); }

function refillQueue() {
  if (state.queue.length > 0) return;
  const pool = eligibleItems();
  if (!pool.length) return;
  state.queue = buildQueue(pool, state.current?.genre || "");
  renderQueue();
}

function renderQueue() {
  $("#queue-count").textContent = String(state.queue.length);
  const list = $("#queue-list");
  list.replaceChildren();
  if (!state.queue.length) {
    const empty = document.createElement("li");
    empty.className = "queue-empty";
    empty.textContent = ["playing", "waiting"].includes(state.status) ? "Keine abspielbaren Videos. Freigegebene Clips starten automatisch, sobald sie vorhanden sind." : "Hier ist noch Platz für Überraschungen.";
    list.append(empty);
    return;
  }
  for (const item of state.queue) {
    const li = document.createElement("li");
    const title = document.createElement("b"); title.textContent = item.title;
    const meta = document.createElement("small"); meta.textContent = item.genre || "Unsortiert";
    li.append(title, meta); list.append(li);
  }
}

function renderLibrary() {
  const list = $("#library-list");
  const playable = state.catalog.filter(item => item.playable && ["library", "send-list"].includes(item.workflowArea));
  $("#library-count").textContent = `${playable.length} ${playable.length === 1 ? "Video" : "Videos"}`;
  list.replaceChildren();
  if (!playable.length) {
    const empty = document.createElement("p"); empty.className = "muted";
    empty.textContent = state.catalog.some(item => item.youtubeId || item.commonsPageId || item.archiveIdentifier || item.cccGuid)
      ? "Noch keine freigegebenen Medien. Videos findest du unter „Gefundene Videos“."
      : "Noch keine freigegebenen Medien.";
    list.append(empty);
  }
  for (const item of playable) {
    const row = document.createElement("div"); row.className = "library-item";
    const select = document.createElement("input"); select.type = "checkbox"; select.className = "queue-select"; select.value = item.id; select.setAttribute("aria-label", `${item.title} für Playlist auswählen`); row.append(select);
    const copy = document.createElement("div");
    const title = document.createElement("strong"); title.textContent = item.title;
    const meta = document.createElement("small"); meta.textContent = `${item.genre} · Nachweis: ${item.source}`;
    copy.append(title, meta);
    const badge = document.createElement("span"); badge.className = item.playable ? "approved" : "locked"; badge.textContent = item.workflowArea === "send-list" ? "IN DER SENDELISTE" : item.playable ? "FREIGEGEBEN · NOCH NICHT SENDELISTE" : item.youtubeId ? (item.status === "approved" ? "RECHTE DOKUMENTIERT" : "KANDIDAT · GESPERRT") : "GESPERRT";
    row.append(copy, badge);
    if (item.workflowArea === "send-list") {
      const remove = document.createElement("button"); remove.type = "button"; remove.className = "button button-quiet"; remove.textContent = "Aus Sendeliste entfernen";
      remove.setAttribute("aria-label", `${item.title} aus der Sendeliste entfernen`);
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        try {
          await postWorkflow(item.id, "library");
          state.queue = state.queue.filter(entry => entry.id !== item.id);
          const removedCurrent = state.current?.id === item.id;
          if (removedCurrent) {
            clearTimeout(state.voteTimer); player.pause(); player.removeAttribute("src"); player.load(); state.current = null;
          }
          await loadCatalog();
          if (removedCurrent && state.status === "playing") await playNext();
          $("#discovery-message").textContent = `„${item.title}“ aus der Sendeliste entfernt. Freigabe und Rechtebelege bleiben erhalten.`;
        } catch (error) { remove.disabled = false; $("#discovery-message").textContent = error.message; }
      });
      row.append(remove);
    }
    const revoke = document.createElement("button"); revoke.type = "button"; revoke.className = "button button-quiet"; revoke.textContent = "Freigabe zurückziehen";
    revoke.addEventListener("click", async () => {
      if (!window.confirm(`Freigabe für „${item.title}“ zurückziehen? Das Video wird aus Sendeliste und Playlist entfernt; Rechtebelege bleiben gespeichert.`)) return;
      revoke.disabled = true;
      try {
        await postWorkflow(item.id, "revoke");
        state.queue = state.queue.filter(entry => entry.id !== item.id);
        if (state.current?.id === item.id) { clearTimeout(state.voteTimer); player.pause(); player.removeAttribute("src"); player.load(); state.current = null; }
        await loadCatalog();
      } catch (error) { revoke.disabled = false; $("#discovery-message").textContent = error.message; }
    });
    row.append(revoke);
    const removeVideo = document.createElement("button"); removeVideo.type = "button"; removeVideo.className = "button button-quiet"; removeVideo.textContent = "Löschen";
    removeVideo.addEventListener("click", async () => {
      if (!window.confirm(`„${item.title}“ dauerhaft aus Freigegebenen Medien löschen? Rechtebelege und gespeicherte Videodateien werden mit entfernt.`)) return;
      removeVideo.disabled = true;
      try {
        await postWorkflow(item.id, "delete", { confirmed: true });
        state.queue = state.queue.filter(entry => entry.id !== item.id);
        if (state.current?.id === item.id) { clearTimeout(state.voteTimer); player.pause(); player.removeAttribute("src"); player.load(); state.current = null; }
        await loadCatalog();
      } catch (error) { removeVideo.disabled = false; $("#discovery-message").textContent = error.message; }
    });
    row.append(removeVideo);
    row.append(createStarButton(item));
    list.append(row);
  }
    const approvedCount = playable.length;
  $("#select-all-approved").disabled = approvedCount === 0;
  $("#add-selected-queue").disabled = approvedCount === 0;
}

function renderDiscoveryResults() {
  const root = $("#discovery-results"); root.replaceChildren();
  const currentSessionResults = filterCurrentSearchResults(state.discoveryResults, state.searchSessionId);
  if (!currentSessionResults.length) return;
  const visibleResults = filterUnmanagedDiscoveryResults(currentSessionResults);
  const toolbar = document.createElement("div"); toolbar.className = "discovery-bulk-toolbar";
  const selectAllLabel = document.createElement("label"); selectAllLabel.className = "check-row";
  const selectAll = document.createElement("input"); selectAll.type = "checkbox"; selectAll.id = "select-all-discovery";
  selectAllLabel.append(selectAll, document.createTextNode("Alle neuen Treffer auswählen"));
  const stage = document.createElement("button"); stage.type = "button"; stage.className = "button button-quiet"; stage.id = "stage-selected"; stage.textContent = "Auswahl zur Prüfung übernehmen";
  const hiddenNote = document.createElement("small"); hiddenNote.className = "muted";
  const hiddenCount = currentSessionResults.length - visibleResults.length;
  hiddenNote.textContent = hiddenCount ? hiddenCount + " bereits unter „Gefundene Videos“ verwaltete Treffer. Die Liste bleibt jederzeit auffindbar." : "Nur bereits unter „Gefundene Videos“ verwaltete Treffer werden ausgeblendet.";
  toolbar.append(selectAllLabel, stage, hiddenNote); root.append(toolbar);
  const list = document.createElement("div"); list.className = "candidate-review-list";
  if (!visibleResults.length) {
    const empty = document.createElement("p"); empty.className = "muted"; empty.textContent = "Keine neuen Treffer zum Anzeigen. Starte eine andere Suche oder ein neues Chaos-Thema."; list.append(empty);
  }
  for (const item of visibleResults) {
    const card = document.createElement("article"); card.className = "candidate-review discovery-result";
    const label = document.createElement("label"); label.className = "discovery-select";
    const title = document.createElement("a"); if (item.pageUrl) { title.href = item.pageUrl; title.target = "_blank"; title.rel = "noopener noreferrer"; } title.textContent = item.title;
    const mediaAvailable = item.provider !== "nasa" || Boolean(item.directMediaUrl);
    let checkbox = null;
    if (mediaAvailable) { checkbox = document.createElement("input"); checkbox.type = "checkbox"; checkbox.className = "discovery-select-item"; checkbox.value = String(item.pageId); checkbox.checked = state.discoverySelected.has(String(item.pageId)); label.append(checkbox); }
    label.append(title); card.append(label);
    if (!mediaAvailable) { const unavailable = document.createElement("p"); unavailable.className = "legal-note"; unavailable.textContent = "Keine direkte Videovorschau verfügbar"; card.append(unavailable); const source = document.createElement("a"); source.href = item.pageUrl; source.target = "_blank"; source.rel = "noopener noreferrer"; source.textContent = "Originalquelle öffnen"; card.append(source); }
    let shortException = null;
    const includeShortWindow = Boolean($("#include-short-window")?.checked);
    const inConfirmedShortWindow = includeShortWindow && Number(item.durationSeconds) >= 300 && Number(item.durationSeconds) < 1_200;
    if (item.provider !== "nasa" && item.durationState === "short" && !state.chaosActive) {
      const exceptionLabel = document.createElement("label"); exceptionLabel.className = "check-row short-exception-row";
      shortException = document.createElement("input"); shortException.type = "checkbox"; shortException.className = "short-exception"; shortException.value = String(item.pageId);
      if (inConfirmedShortWindow) shortException.checked = true;
      exceptionLabel.append(shortException, document.createTextNode(inConfirmedShortWindow ? "Kurzvideo-Ausnahme (5–20 Min.) bestätigt" : "Kurzvideo ausnahmsweise übernehmen (unter 20 Minuten)")); card.append(exceptionLabel);
    }
    const refreshEligibility = () => {
      const ineligibleDuration = item.provider === "nasa" && item.directMediaUrl ? false : ["unknown", "long"].includes(item.durationState) || (item.durationState === "short" && (!shortException?.checked || state.chaosActive));
      if (checkbox) checkbox.disabled = item.contentSafety?.state === "exclude" || (state.chaosActive && !item.durationFits && item.provider !== "nasa") || ineligibleDuration;
      if (checkbox?.disabled) { checkbox.checked = false; state.discoverySelected.delete(String(item.pageId)); }
      const eligibleBoxes = [...root.querySelectorAll(".discovery-select-item")].filter(box => !box.disabled);
      stage.disabled = eligibleBoxes.length === 0;
      selectAll.disabled = eligibleBoxes.length === 0;
    };
    shortException?.addEventListener("change", refreshEligibility);
    refreshEligibility();
    const meta = document.createElement("p"); meta.className = "muted";
    meta.textContent = [
      `Urheber: ${item.creator || "Nicht angegeben"}`, `Herkunftsland/Ort: ${item.country || "Nicht angegeben"}`,
      item.publishedAt ? `${item.publishedDateKind || "Upload-Datum"}: ${item.publishedAt}` : "Datum unbekannt · nicht als aktueller Upload gewertet",
      item.workDate ? `Werkdatum laut Internet Archive: ${item.workDate}` : "",
      `Sprache: ${item.language || "Nicht angegeben"}`, `Quelle: ${item.provider === "internet-archive" ? "Internet Archive" : item.provider === "opensource-movies" ? "Open Source Movies · IA CC/PD" : item.provider === "fedflix" ? "FedFlix / NARA · Public Domain" : item.provider === "commons-cc" ? "Wikimedia Commons · CC-Filter" : item.provider === "prelinger" ? "Prelinger Archives · Internet Archive" : item.provider === "blender-open-movies" ? "Blender Open Movies" : item.provider === "nasa" ? "NASA Image and Video Library" : item.provider === "ccc-media" ? "CCC media.ccc.de" : item.provider === "peertube" ? "PeerTube" : item.provider === "europeana" ? "Europeana" : item.provider === "loc" ? "Library of Congress" : "Wikimedia Commons"} · ${item.pageId}`,
      `Videoart: ${{ documentary: "Dokumentation", film: "Film", "music-video": "Musikvideo", reportage: "Reportage", lecture: "Vortrag", animation: "Animation", "live-recording": "Live-Mitschnitt", other: "Sonstiges", unknown: "Unbekannt" }[item.videoType || "unknown"] || "Unbekannt"}`,
      `Lizenz: ${item.licenseName}`, item.licenseUrl ? `Lizenzlink: ${item.licenseUrl}` : "Lizenzlink nicht angegeben",
      item.noDerivatives ? "CC BY-ND · keine bearbeitete Fassung verbreiten; Attribution und Lizenzlink erhalten" : "",
      `Attribution: ${item.attribution}`, `Laufzeit: ${formatDuration(item.durationSeconds)}`, item.durationState === "unknown" ? "Laufzeit nicht belegt" : item.durationState === "short" ? "Kürzer als 20 Minuten · nur mit Ausnahme übernehmbar" : item.durationState === "long" ? "Länger als 150 Minuten" : "Dauer im Zielbereich",
      `Größe: ${formatBytes(item.size)}`, item.mime || "Format nicht angegeben",
      `Inhaltsfilter: ${item.contentSafety?.label || "Prüfung erforderlich"}`,
      ...(item.categories?.length ? [`Kategorien: ${item.categories.join(", ")}`] : ["Commons-Kategorien fehlen"]),
      item.provider === "nasa" ? (item.directMediaUrl ? "Direkte NASA-MP4-Quelle · zur Prüfung & Freigabe übernehmbar" : "Keine direkte Videovorschau verfügbar") : item.discoveryOnly ? "Discovery-only · nicht zur Prüfung übernehmbar" : !item.technicallyEligible ? "Format nicht abspielbar" : !item.rightsSignalEligible ? "Freigabe unklar · Kandidat bleibt gesperrt" : "Nur Metadaten geladen"
    ].join(" · ");
    card.append(meta);
    if (item.pageUrl) { const sourceLink = document.createElement("a"); sourceLink.href = item.pageUrl; sourceLink.target = "_blank"; sourceLink.rel = "noopener noreferrer"; sourceLink.textContent = item.provider === "nasa" ? "Originalquelle öffnen" : item.provider === "ccc-media" ? "Quelle öffnen" : "Originalseite öffnen"; card.append(sourceLink); }
    if (item.provider === "nasa" && item.directMediaUrl) {
      const mediaLink = document.createElement("a"); mediaLink.href = item.directMediaUrl; mediaLink.target = "_blank"; mediaLink.rel = "noopener noreferrer";
      mediaLink.textContent = "Direkte Medienquelle öffnen"; card.append(mediaLink);
    }
    const contentNote = document.createElement("p"); contentNote.className = item.contentSafety?.state === "exclude" ? "legal-note error" : "legal-note";
    contentNote.textContent = `${item.contentSafety?.label || "Prüfung erforderlich"}: ${(item.contentSafety?.reasons || ["Zu wenige aussagekräftige Metadaten."]).join(" · ")} Unauffällige Metadaten sind keine Garantie für unbedenkliche Szenen.`; card.append(contentNote);
    const warning = document.createElement("p"); warning.className = "legal-note"; warning.textContent = item.provider === "nasa"
      ? item.directMediaUrl
        ? "NASA-Material: NASA date_created ist kein belegtes Upload-Datum. Treffer mit direkter HTTPS-MP4-Quelle dürfen zur Sichtung und Prüfung übernommen werden; Drittmaterial, Musik, Marken-, Persönlichkeits- sowie Twitch-/Kick-Rechte müssen pro Video manuell geprüft und bestätigt werden."
        : "NASA-Eintrag ohne direkte MP4-Quelle: nur informativ; kann ohne prüfbares Video nicht in die Prüfliste übernommen werden."
      : item.provider === "ccc-media"
      ? "CCC-Treffer dürfen in die individuelle Prüfung übernommen werden. Die API enthält keine Lizenzangabe: Belege die Lizenz im konkreten Video oder beim Veranstalter. Musik, Personen- und sonstige Drittrechte sowie die Twitch-/Kick-Nutzung müssen separat geprüft werden."
      : item.provider === "prelinger"
      ? "Prelinger wird über Internet Archive ausgeliefert, aber separat geführt. Lizenz gilt je Detailseite; Katalogtexte haben eigene Rechtehinweise. Musik, Drittrechte und kommerzielle Twitch-/Kick-Nutzung einzeln prüfen."
      : item.provider === "blender-open-movies"
      ? "Die offizielle Filmseite nennt CC BY 3.0; das API-Lizenzfeld bleibt Unknown. Abspann vollständig erhalten; Musik-/Drittrechte und Twitch-/Kick-Nutzung einzeln prüfen. Keine automatische Freigabe."
      : item.provider === "internet-archive"
      ? "Internet-Archive-Metadaten und Lizenzangaben sind nicht garantiert. Rechtekette, Drittmaterial, Musik, Personenrechte und Twitch-/Kick-Weiterübertragung für genau diese Datei separat prüfen."
      : "Suchtreffer und Commons-Lizenzangabe sind keine Twitch-/Kick-Freigabe. Musik, Bild/Ton-Bestandteile, Personen- und sonstige Drittrechte müssen für genau dieses Video einzeln geprüft werden."; card.append(warning);
    const dismiss = document.createElement("button"); dismiss.type = "button"; dismiss.className = "button button-quiet"; dismiss.textContent = "Verwerfen und künftig ausblenden";
    dismiss.addEventListener("click", async () => {
      dismiss.disabled = true;
      try {
        const response = await fetch("/api/discover/dismiss", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pageId: item.pageId }) });
        const result = await response.json(); if (!response.ok) throw new Error(result.error || "Treffer konnte nicht verworfen werden.");
        state.discoveryResults = state.discoveryResults.map(entry => String(entry.pageId) === String(item.pageId) ? { ...entry, alreadyAdded: true, discoveryDisposition: "rejected" } : entry);
        state.discoverySelected.delete(String(item.pageId));
        $("#discovery-message").textContent = "Treffer verworfen und für künftige Suchen ausgeblendet.";
        renderDiscoveryResults(); await loadCatalog();
        recordClientHistory(item, "skipped");
      } catch (error) { $("#discovery-message").textContent = error.message; dismiss.disabled = false; }
    });
    const cccNote = createCccTimelinessBlock(item);
    if (cccNote) card.append(cccNote);
    card.append(createQualityBlock(item));
    const actionRow = document.createElement("div"); actionRow.className = "card-action-row";
    actionRow.append(createStarButton(item), dismiss);
    card.append(actionRow);
    list.append(card);
  }
  root.append(list);
  selectAll.disabled = !root.querySelector(".discovery-select-item:not(:disabled)");
  stage.disabled = !root.querySelector(".discovery-select-item:not(:disabled)");
  selectAll.addEventListener("change", () => { root.querySelectorAll(".discovery-select-item:not(:disabled)").forEach(box => { box.checked = selectAll.checked; if (box.checked) state.discoverySelected.add(box.value); else state.discoverySelected.delete(box.value); }); });
  root.querySelectorAll(".discovery-select-item").forEach(box => box.addEventListener("change", () => { if (box.checked) state.discoverySelected.add(box.value); else state.discoverySelected.delete(box.value); }));
  stage.addEventListener("click", stageSelectedCandidates);
}

async function stageSelectedCandidates() {
  const ids = [...state.discoverySelected];
  const shortExceptions = [...document.querySelectorAll(".short-exception:checked")].map(box => box.value);
  const message = $("#discovery-message");
  if (!ids.length) { message.textContent = "Bitte mindestens einen neuen Treffer auswählen."; return; }
  if (ids.length > 25) { message.textContent = "Bitte höchstens 25 Funde je Übernahme. Die übrigen kannst du später auswählen."; message.classList.add("error"); return; }
  const button = $("#stage-selected"); button.disabled = true; message.classList.remove("error"); message.textContent = "Direkte HTTPS-Quellen werden übernommen · keine Videodateien werden heruntergeladen …";
  try {
    const response = await fetch("/api/discover/stage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pageIds: ids, shortExceptions, query: state.discoveryQuery, searchSessionId: state.searchSessionId }) });
    const result = await response.json(); if (!response.ok) throw new Error(result.error || "Auswahl konnte nicht übernommen werden.");
    const ready = result.results.filter(item => item.outcome === "metadata-ready").length;
    const blocked = result.results.length - ready;
    message.textContent = `${result.selected} angefragt · ${ready} direkte HTTPS-Quelle(n) zur Prüfung bereit · ${blocked} nicht verfügbar oder bereits vorhanden. Keine Videodateien geladen und keine Rechte freigegeben.`;
    const reviewJump = document.querySelector("#review-bin-link");
    if (reviewJump) { reviewJump.hidden = result.selected === 0; reviewJump.textContent = `Zu den gefundenen Videos · ${result.selected} übernommene(n) Kandidat(en)`; }
    ids.forEach(id => state.discoverySelected.delete(id));
    const completedIds = new Set(result.results.filter(item => ["metadata-ready", "duplicate"].includes(item.outcome)).map(item => String(item.pageId)));
    state.discoveryResults = state.discoveryResults.map(item => completedIds.has(String(item.pageId)) ? { ...item, alreadyAdded: true } : item); renderDiscoveryResults(); await loadCatalog();
  } catch (error) { message.textContent = error.message; message.classList.add("error"); }
  finally { if (document.querySelector("#stage-selected")) document.querySelector("#stage-selected").disabled = false; }
}

function updateCandidateCounts() {
  const isReviewCandidate = item => item.workflowArea === "review" && (item.youtubeId || item.commonsPageId || item.archiveIdentifier || item.cccGuid || item.peerTubeUuid || item.blenderMovieId || item.nasaId || item.europeanaId || item.locId || item.hasLocalFile) || item.workflowArea === "library" && item.hasLocalFile && !item.playable;
  const candidates = state.catalog.filter(isReviewCandidate);
  $("#candidate-count").textContent = `${candidates.filter(item => !item.playable).length} nicht spielbereit · ${candidates.length} gesamt`;
}

function releaseReviewPreview() {
  if (!activeReviewPreview) return;
  const preview = activeReviewPreview;
  if (preview.tagName === "IFRAME") preview.src = "about:blank";
  else { preview.pause(); preview.removeAttribute("src"); preview.load(); }
  preview.remove();
  if (preview._reviewButton?.isConnected) {
    preview._reviewButton.hidden = false; preview._reviewButton.textContent = "Video-Vorschau laden";
    if (preview._reviewButton._reviewError) preview._reviewButton._reviewError.hidden = true;
  }
  activeReviewPreview = null;
}

function renderCandidates() {
  releaseReviewPreview();
  const list = $("#candidate-review-list");
  list.replaceChildren();
  const isReviewCandidate = item => item.workflowArea === "review" && (item.youtubeId || item.commonsPageId || item.archiveIdentifier || item.cccGuid || item.peerTubeUuid || item.blenderMovieId || item.nasaId || item.europeanaId || item.locId || item.hasLocalFile) || item.workflowArea === "library" && item.hasLocalFile && !item.playable;
  let candidates = state.catalog.filter(isReviewCandidate);
  if (state.reviewSortByRanking) {
    candidates = [...candidates].sort((a, b) => {
      const scoreB = b.ranking?.score ?? scoreCandidateForReview(b, candidates).score;
      const scoreA = a.ranking?.score ?? scoreCandidateForReview(a, candidates).score;
      return scoreB - scoreA || String(a.title || "").localeCompare(String(b.title || ""));
    });
  }
  const page = paginateReviewCandidates(candidates, reviewPage);
  reviewPage = page.page;
  const pageCount = page.pageCount;
  if (!candidates.length) {
    const empty = document.createElement("p"); empty.className = "muted"; empty.textContent = "Noch keine gefundenen Videos. Starte eine Suche oder Chaos-Discovery."; list.append(empty); return;
  }
  for (const item of page.items) {
    const card = document.createElement("article"); card.className = "candidate-review";
    const heading = document.createElement("div"); heading.className = "candidate-review-heading";
    const itemPageUrl = item.originalPageUrl || item.commonsPageUrl || item.archivePageUrl || item.youtubeUrl;
    const title = itemPageUrl ? document.createElement("a") : document.createElement("span");
    if (itemPageUrl) { title.href = itemPageUrl; title.target = "_blank"; title.rel = "noopener noreferrer"; }
    title.textContent = item.title;
    const badge = document.createElement("span"); badge.className = item.status === "approved" ? "approved" : "locked"; badge.textContent = item.discoveryDisposition === "rejected" ? "VERWORFEN · IN SUCHEN AUSGEBLENDET" : item.discoveryDisposition === "used" ? "BEREITS VERWENDET" : item.status === "approved" ? "RECHTE DOKUMENTIERT" : item.status === "blocked" ? "GESPERRT · NEUPRÜFUNG" : "KANDIDAT · GESPERRT";
    const ranking = item.ranking || scoreCandidateForReview(item, state.catalog);
    const rankBadge = document.createElement("span"); rankBadge.className = "ranking-badge"; rankBadge.textContent = `Priorität ${ranking.score}/100`;
    heading.append(title, rankBadge, badge);
    if (item.originalPageUrl || item.cccGuid && item.archivePageUrl) { const sourceLink = document.createElement("a"); sourceLink.href = item.originalPageUrl || item.archivePageUrl; sourceLink.target = "_blank"; sourceLink.rel = "noopener noreferrer"; sourceLink.textContent = item.nasaId ? "Originalquelle öffnen" : "Quelle öffnen"; card.append(heading, sourceLink); } else card.append(heading);
    const details = item.youtubeMetadata || {};
    const meta = document.createElement("p"); meta.className = "muted";
    meta.textContent = item.commonsPageId || item.archiveIdentifier || item.cccGuid || item.peerTubeUuid || item.blenderMovieId || item.nasaId || item.europeanaId || item.locId
      ? [item.nasaId ? "NASA Image and Video Library" : item.europeanaId ? "Europeana" : item.locId ? "Library of Congress" : item.provider === "prelinger" ? "Prelinger Archives · Internet Archive" : item.provider === "opensource-movies" ? "Open Source Movies · IA CC/PD" : item.provider === "fedflix" ? "FedFlix / NARA · IA PD" : item.provider === "commons-cc" ? "Wikimedia Commons · CC-Filter" : item.blenderMovieId ? "Blender Open Movies" : item.archiveIdentifier ? "Internet Archive" : item.cccGuid ? "CCC media.ccc.de" : item.peerTubeUuid ? `PeerTube · ${new URL(item.peerTubeInstance).hostname}` : "Wikimedia Commons", item.genre, `Videoart: ${{ documentary: "Dokumentation", film: "Film", "music-video": "Musikvideo", reportage: "Reportage", lecture: "Vortrag", animation: "Animation", "live-recording": "Live-Mitschnitt", other: "Sonstiges", unknown: "Unbekannt" }[item.videoType || "unknown"] || "Unbekannt"}`, item.publishedAt ? `${item.publishedDateKind || "Upload-Datum"}: ${item.publishedAt}` : "Datum unbekannt · nicht als aktueller Upload gewertet", item.workDate ? `Werkdatum laut Internet Archive: ${item.workDate}` : "", `Urheber: ${item.creator || "nicht angegeben"}`, `Herkunftsland/Ort: ${item.country || "nicht angegeben"}`, `Sprache: ${item.descriptionLanguage || "nicht angegeben"}`, `Lizenz: ${item.licenseName || "nicht erkannt"}`, item.licenseUrl ? `Lizenzlink: ${item.licenseUrl}` : "Lizenzlink fehlt · bei CCC direkt im Video oder beim Veranstalter nachsehen", item.sourceLicenseLabel ? `API-Lizenzfeld: ${item.sourceLicenseLabel}` : "", item.usageTerms || "", `Attribution: ${item.attribution || item.credit || "nicht angegeben"}`, "Direktstream · kein Videodownload", formatBytes(item.size || item.originalSize), formatDuration(item.technicalMetadata?.durationSeconds ?? item.browserTechnicalMetadata?.durationSeconds ?? item.durationSeconds), item.browserTechnicalMetadata ? `${item.browserTechnicalMetadata.width}×${item.browserTechnicalMetadata.height} · Browserprüfung` : item.directSources?.length ? `${item.directSources.length} HTTPS-Qualitätsstufe(n)` : "Technik noch nicht geprüft", item.blockedReason].filter(Boolean).join(" · ")
      : [item.channel || "Kanal unbekannt", item.genre || "Thema unbekannt", item.discoverySource || "Quelle unbekannt", item.discoveryQuery ? "Suche: " + item.discoveryQuery : "", "ID " + item.youtubeId, "Aufrufe " + (details.views ?? "unbekannt"), "Länge " + (details.durationMinutes == null ? "unbekannt" : details.durationMinutes + " Min.")].filter(Boolean).join(" · ");
    card.append(heading, meta);
    if (ranking.reasons?.length) {
      const rankDetails = document.createElement("details"); rankDetails.className = "ranking-details";
      const rankSum = document.createElement("summary"); rankSum.textContent = "Bewertungsdetails (nur Sortierhilfe, keine Freigabe)";
      const rankNote = document.createElement("small"); rankNote.className = "muted"; rankNote.textContent = ranking.reasons.join(" · ");
      rankDetails.append(rankSum, rankNote);
      card.append(rankDetails);
    }
    const cccNote = createCccTimelinessBlock(item);
    if (cccNote) card.append(cccNote);
    card.append(createQualityBlock(item));
    const safety = item.contentSafety || assessMetadataFallback(item);
    const safetyNote = document.createElement("p"); safetyNote.className = safety.state === "exclude" ? "legal-note error" : "legal-note";
    safetyNote.textContent = `Inhaltsfilter: ${safety.label || "Prüfung erforderlich"}. ${(safety.reasons || []).join(" · ")} Metadaten prüfen nur Text und Kategorien, keine Video- oder Tonszenen.`; card.append(safetyNote);
    const previewSource = pickPreviewSource(item);
    const previewUrl = item.hasLocalFile ? `/review-media/${encodeURIComponent(item.id)}` : (item.commonsPageId || item.archiveIdentifier) ? previewSource?.url || "" : item.directMediaUrl;
    let preview = null;
    let previewError = null;
    if ((item.commonsPageId || item.archiveIdentifier) && item.directSources?.length && ["candidate", "blocked"].includes(item.status)) {
      const sourceLabel = document.createElement("label"); sourceLabel.textContent = "Direkte HTTPS-Qualität · Auswahl wirkt nur auf die Vorschau";
      const sourceSelect = document.createElement("select"); sourceSelect.className = "direct-source-select";
      const eligibleSources = item.directSources.filter(source => Number.isFinite(Number(source.bitrate)) && Number(source.bitrate) > 0 && Number(source.bitrate) <= 5_000_000);
      const defaultPreviewSource = pickPreviewSource(item);
      for (const source of item.directSources) {
        const option = document.createElement("option"); option.value = source.url;
        option.disabled = !Number.isFinite(Number(source.bitrate)) || Number(source.bitrate) <= 0 || Number(source.bitrate) > 5_000_000;
        const dimensions = source.width && source.height ? ` · ${source.width}×${source.height}` : "";
        option.textContent = `${source.label || "Archivdatei"} · ${formatBitrate(source.bitrate)}${dimensions}${source.isOriginal ? " · Original" : ""}${option.disabled ? " · über/ohne 5-Mbit/s-Nachweis gesperrt" : ""}`;
        option.selected = source.url === (defaultPreviewSource?.url || item.selectedDirectSourceUrl); sourceSelect.append(option);
      }
      sourceLabel.append(sourceSelect);
      const bandwidthNote = document.createElement("small"); bandwidthNote.className = "muted";
      const describeBitrate = () => {
        const chosen = item.directSources.find(source => source.url === sourceSelect.value);
        return `Maximal 5 Mbit/s; gewählt: ${formatBitrate(chosen?.bitrate)}. Netzwerk- und Browserwiedergabe vor Meld lokal prüfen.`;
      };
      bandwidthNote.textContent = describeBitrate();
      sourceSelect.addEventListener("change", async () => {
        bandwidthNote.textContent = describeBitrate(); sourceSelect.disabled = true;
        try {
          const response = await fetch(`/api/candidates/${encodeURIComponent(item.id)}/direct-source`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: sourceSelect.value }) });
          const result = await response.json(); if (!response.ok) throw new Error(result.error || "Qualitätsstufe konnte nicht gespeichert werden.");
          if (preview) { if (previewError) previewError.hidden = true; preview.src = sourceSelect.value; preview.load(); }
        } catch (error) { bandwidthNote.textContent = error.message; bandwidthNote.classList.add("error"); }
        finally { sourceSelect.disabled = false; }
      });
      card.append(sourceLabel, bandwidthNote);
    }
    const runtimeKnown = Number.isFinite(Number(item.durationSeconds ?? item.browserTechnicalMetadata?.durationSeconds ?? item.technicalMetadata?.durationSeconds)) && Number(item.durationSeconds ?? item.browserTechnicalMetadata?.durationSeconds ?? item.technicalMetadata?.durationSeconds) > 0;
    if (previewUrl && item.contentReview?.outcome !== "excluded" && ((!(["safe", "excluded"].includes(item.contentReview?.outcome)) || !runtimeKnown)) && safety.state !== "exclude") {
      const previewButton = document.createElement("button"); previewButton.type = "button"; previewButton.className = "button button-quiet review-preview-button"; previewButton.textContent = "Video-Vorschau laden";
      previewButton.setAttribute("aria-label", `Video-Vorschau für ${item.title} laden`);
      previewError = document.createElement("p"); previewError.className = "legal-note error"; previewError.setAttribute("role", "status"); previewError.hidden = true;
      previewButton._reviewError = previewError;
      const contentForm = document.createElement("form"); contentForm.className = "candidate-rights-form";
      const noteLabel = document.createElement("label"); noteLabel.textContent = "Notiz zur Inhaltsprüfung (optional)";
      const note = document.createElement("input"); note.maxLength = 1000; note.placeholder = "z. B. Sichtung vollständig, keine Inhalte der Sperrliste"; noteLabel.append(note);
      const attest = document.createElement("label"); attest.className = "check-row";
      const confirm = document.createElement("input"); confirm.type = "checkbox"; confirm.required = true;
      attest.append(confirm, document.createTextNode("Ich habe die gesamte Video- und Tonspur angesehen und angehört. Für lange Videos muss die vollständige Laufzeit geprüft werden."));
      const safe = document.createElement("button"); safe.type = "submit"; safe.className = "button button-primary"; safe.textContent = "Inhaltsprüfung als unbedenklich speichern";
      const exclude = document.createElement("button"); exclude.type = "button"; exclude.className = "button button-quiet"; exclude.textContent = "Bei Sichtung ausschließen";
      const result = document.createElement("p"); result.className = "form-message"; result.setAttribute("role", "status");
      contentForm.append(noteLabel, attest, safe, exclude, result);
      const submitContentDecision = async outcome => {
        safe.disabled = true; exclude.disabled = true; result.textContent = "Inhaltsprüfung wird gespeichert …";
        try {
          const response = await fetch(`/api/candidates/${encodeURIComponent(item.id)}/content-review`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ outcome, confirmFullContentReviewed: confirm.checked, note: note.value }) });
          const payload = await response.json(); if (!response.ok) throw new Error(payload.error || "Inhaltsprüfung konnte nicht gespeichert werden.");
          if (outcome === "exclude") {
            const pageId = item.commonsPageId ? String(item.commonsPageId)
              : item.archiveIdentifier ? (item.provider === "prelinger" ? "prelinger:" : "ia:") + item.archiveIdentifier
                : item.nasaId ? "nasa:" + item.nasaId
                  : item.europeanaId ? "eu:" + item.europeanaId
                    : item.locId ? "loc:" + item.locId
                      : item.cccGuid ? "ccc:" + item.cccGuid
                        : item.peerTubePageId || (item.peerTubeInstance && item.peerTubeUuid ? "pt:" + new URL(item.peerTubeInstance).hostname + ":" + item.peerTubeUuid : "");
            if (pageId) {
              state.discoveryResults = state.discoveryResults.map(entry => String(entry.pageId) === pageId ? { ...entry, alreadyAdded: true, discoveryDisposition: "rejected" } : entry);
              state.discoverySelected.delete(pageId);
              renderDiscoveryResults();
            }
          }
          await loadCatalog();
          if (outcome === "exclude") $("#discovery-message").textContent = "Video ausgeschlossen und aus den Funden entfernt; es bleibt auch bei künftigen Suchen ausgeblendet.";
        } catch (error) { result.textContent = error.message; result.classList.add("error"); safe.disabled = false; exclude.disabled = false; }
      };
      contentForm.addEventListener("submit", event => { event.preventDefault(); if (confirm.checked) submitContentDecision("safe"); });
      exclude.addEventListener("click", () => submitContentDecision("exclude"));
      previewButton.addEventListener("click", () => {
        if (activeReviewPreview && activeReviewPreview !== preview) releaseReviewPreview();
        const showPreviewError = message => { previewError.textContent = message; previewError.hidden = false; };
        const showPreviewFailure = message => { showPreviewError(message); previewButton.hidden = false; previewButton.textContent = "Vorschau erneut versuchen"; };
        const previewDiagnostic = () => preview ? `readyState ${preview.readyState}/4 · networkState ${preview.networkState} · ${preview.currentTime.toFixed(1)} s · ${preview.videoWidth || 0}×${preview.videoHeight || 0} · Codec ${preview.canPlayType(preview.currentSrc?.includes(".webm") ? "video/webm" : "video/mp4") || "unbekannt"}` : "Player nicht initialisiert";
        if (item.provider === "peertube" && item.peerTubeUuid && item.peerTubeInstance) {
          try {
            const instance = new URL(item.peerTubeInstance);
            const allowedHosts = PEERTUBE_INSTANCES.map(entry => new URL(entry).hostname);
            if (instance.protocol !== "https:" || !allowedHosts.includes(instance.hostname) || instance.port || instance.username || instance.password) throw new Error("PeerTube-Instanz ist nicht freigegeben.");
            const frame = document.createElement("iframe"); frame.className = "review-video peertube-review-frame";
            frame.title = `PeerTube-Vorschau zur Inhaltsprüfung: ${item.title}`;
            frame.allow = "autoplay; fullscreen; picture-in-picture"; frame.allowFullscreen = true; frame.referrerPolicy = "strict-origin-when-cross-origin";
            frame._reviewButton = previewButton;
            frame.addEventListener("error", () => showPreviewFailure("Der PeerTube-Player konnte nicht geladen werden. Öffne die Originalseite über den Videotitel und versuche es erneut."));
            frame.src = new URL(`/videos/embed/${encodeURIComponent(item.peerTubeUuid)}`, instance).href;
            previewButton.hidden = true; previewError.hidden = true; card.insertBefore(frame, contentForm); card.insertBefore(previewError, contentForm); activeReviewPreview = frame;
          } catch (error) { showPreviewFailure(error.message || "PeerTube-Player konnte nicht geladen werden."); }
          return;
        }
        if (!preview) {
          preview = document.createElement("video"); preview.className = "review-video"; preview.controls = true; preview.preload = "none"; preview.playsInline = true;
          preview.setAttribute("aria-label", `Vorschau zur vollständigen Inhaltsprüfung: ${item.title}`); preview._reviewButton = previewButton;
          preview.addEventListener("loadedmetadata", async () => {
            if (!preview.videoWidth || !Number.isFinite(preview.duration) || preview.duration <= 0) return;
            const metadata = { width: preview.videoWidth, height: preview.videoHeight, durationSeconds: preview.duration };
            item.browserTechnicalMetadata = metadata;
            const current = state.catalog.find(entry => entry.id === item.id);
            if (current) current.browserTechnicalMetadata = metadata;
            try {
              const response = await fetch(`/api/media/${encodeURIComponent(item.id)}/technical-check`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(metadata) });
              if (!response.ok) throw new Error("Technische Laufzeit konnte nicht gespeichert werden.");
            } catch {}
          }, { once: true });
          let previewStartedAt = 0;
          const previewTrace = [];
          for (const eventName of ["play", "playing", "waiting", "stalled", "suspend", "error", "loadedmetadata", "canplay", "timeupdate", "pause"]) preview.addEventListener(eventName, event => {
            if (event.type === "timeupdate" && previewTrace.at(-1)?.event === "timeupdate" && preview.currentTime - previewTrace.at(-1).currentTime < 5) return;
            previewTrace.push({ event: event.type, currentTime: Number(preview.currentTime.toFixed(2)), readyState: preview.readyState, networkState: preview.networkState,
              bufferedAhead: preview.buffered.length ? Number(Math.max(0, preview.buffered.end(preview.buffered.length - 1) - preview.currentTime).toFixed(2)) : 0,
              videoWidth: preview.videoWidth, videoHeight: preview.videoHeight, error: preview.error?.code || null });
            preview.dataset.mediaTrace = JSON.stringify(previewTrace.slice(-40));
          });
          preview.addEventListener("loadstart", () => { previewStartedAt = performance.now(); });
          preview.addEventListener("play", () => showPreviewError(`Wiedergabe angefordert · ${previewDiagnostic()}`));
          preview.addEventListener("playing", () => { previewError.hidden = true; previewError.textContent = ""; previewButton.hidden = true; previewButton.textContent = "Video-Vorschau laden"; });
          preview.addEventListener("timeupdate", () => { if (preview.currentTime > 0) previewError.hidden = true; });
          preview.addEventListener("suspend", () => { if (preview.paused && preview.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) showPreviewError(`Der Browser hat den Stream angehalten, bevor abspielbare Daten bereitstanden. ${previewDiagnostic()}`); });
          preview.addEventListener("error", () => {
            const code = preview.error?.code;
            const messages = {
              1: "Die Vorschau wurde abgebrochen. Drücke auf Wiedergabe, um es erneut zu versuchen.",
              2: "Die Videoquelle oder Verbindung ist nicht erreichbar. Prüfe deine Internetverbindung und versuche es erneut. Bei externen Quellen kann die Quelle den Browserzugriff sperren.",
              3: "Der Browser kann Bild oder Ton dieser Datei nicht decodieren. Möglicherweise wird der Codec nicht unterstützt oder die Datei ist beschädigt.",
              4: "Diese Quelle wird nicht unterstützt. Prüfe das Videoformat, den MIME-Typ oder die gewählte Qualitätsstufe."
            };
            showPreviewFailure(`${messages[code] || "Die Vorschau konnte nicht geöffnet werden. Prüfe Quelle, Verbindung und Videoformat."} ${previewDiagnostic()}`);
          });
          preview.addEventListener("canplay", () => { previewError.hidden = true; });
          preview.addEventListener("waiting", () => showPreviewError(`Wiedergabe puffert. Ladezeit ${((performance.now() - previewStartedAt) / 1000).toFixed(1)} s. ${previewDiagnostic()}`));
          preview.addEventListener("stalled", () => showPreviewFailure(`Quellstream sendet gerade keine Daten. ${previewDiagnostic()}`));
        }
        previewError.hidden = true; preview.src = previewUrl; previewButton.hidden = true; card.insertBefore(preview, contentForm); card.insertBefore(previewError, contentForm); preview.load(); activeReviewPreview = preview;
        preview.play().catch(async error => {
          if (error?.name === "NotAllowedError") {
            preview.muted = true;
            try {
              await preview.play();
              showPreviewError("Chromium blockiert automatischen Ton. Die Vorschau läuft stumm; schalte den Ton über die Videosteuerung ein.");
              return;
            } catch (mutedError) { error = mutedError; }
          }
          showPreviewFailure(`Wiedergabe konnte nicht starten (${error.name}). Du kannst es erneut versuchen oder den Player manuell starten. ${previewDiagnostic()}`);
        });
      });
      card.append(previewButton, contentForm);
      if (item.provider !== "peertube") {
        const frameWrap = document.createElement("div"); frameWrap.className = "three-frame-wrap";
        const seekRow = document.createElement("div"); seekRow.className = "frame-seek-row";
        const loadFramesBtn = document.createElement("button"); loadFramesBtn.type = "button"; loadFramesBtn.className = "button button-quiet"; loadFramesBtn.textContent = "3-Stellen-Vorschau laden (5% / 50% / 90%)";
        const jumpToFraction = (fraction) => {
          if (preview && activeReviewPreview === preview && Number.isFinite(preview.duration) && preview.duration > 0) {
            preview.currentTime = Math.max(0, Math.min(preview.duration - 1, preview.duration * fraction));
          } else {
            previewButton.click();
          }
        };
        for (const [labelText, frac] of [["Anfang", 0.05], ["Mitte", 0.5], ["Ende", 0.9]]) {
          const jBtn = document.createElement("button"); jBtn.type = "button"; jBtn.className = "button button-quiet"; jBtn.textContent = labelText;
          jBtn.addEventListener("click", () => jumpToFraction(frac));
          seekRow.append(jBtn);
        }
        seekRow.append(loadFramesBtn);
        const strip = document.createElement("div"); strip.className = "three-frame-strip"; strip.hidden = true;
        loadFramesBtn.addEventListener("click", () => {
          strip.replaceChildren();
          strip.hidden = false;
          for (const [labelText, frac] of [["Anfang (5%)", 0.05], ["Mitte (50%)", 0.5], ["Ende (90%)", 0.9]]) {
            const tile = document.createElement("div"); tile.className = "three-frame-tile";
            const frameVid = document.createElement("video"); frameVid.muted = true; frameVid.playsInline = true; frameVid.preload = "metadata"; frameVid.src = previewUrl;
            frameVid.addEventListener("loadedmetadata", () => {
              if (Number.isFinite(frameVid.duration) && frameVid.duration > 0) frameVid.currentTime = Math.max(0, Math.min(frameVid.duration - 0.5, frameVid.duration * frac));
            }, { once: true });
            const cap = document.createElement("span"); cap.textContent = labelText;
            tile.append(frameVid, cap);
            tile.addEventListener("click", () => jumpToFraction(frac));
            strip.append(tile);
          }
          loadFramesBtn.disabled = true;
          loadFramesBtn.textContent = "3-Stellen-Vorschau aktiv (Klick springt im Player)";
        });
        frameWrap.append(seekRow, strip);
        card.insertBefore(frameWrap, contentForm);
      }
    } else if (item.contentReview?.outcome === "safe") {
      const reviewed = document.createElement("p"); reviewed.className = "rights-record"; reviewed.textContent = `Inhaltsprüfung: vollständig gesichtet und als unbedenklich bestätigt · ${item.contentReview.reviewedAt ? new Date(item.contentReview.reviewedAt).toLocaleString("de-DE") : "Zeit unbekannt"}${item.contentReview.note ? ` · Notiz: ${item.contentReview.note}` : ""}`; card.append(reviewed);
    } else if (item.contentReview?.outcome === "excluded") {
      const reviewed = document.createElement("p"); reviewed.className = "legal-note error"; reviewed.textContent = `Bei der manuellen Inhaltsprüfung ausgeschlossen · ${item.contentReview.reviewedAt ? new Date(item.contentReview.reviewedAt).toLocaleString("de-DE") : "Zeit unbekannt"}${item.contentReview.note ? ` · Notiz: ${item.contentReview.note}` : ""}`; card.append(reviewed);
    } else if (!previewUrl) {
      const noPreview = document.createElement("p"); noPreview.className = "legal-note"; noPreview.textContent = "Keine prüfbare Videoquelle vorhanden. Inhaltsprüfung und Ausstrahlung bleiben gesperrt."; card.append(noPreview);
    }
    if ((item.status === "candidate" || item.status === "blocked") && item.contentReview?.outcome === "safe" && (item.hasLocalFile || ((item.commonsPageId || item.archiveIdentifier || item.cccGuid || item.peerTubeUuid || item.nasaId || item.europeanaId || item.locId) && item.directMediaUrl)) && safety.state !== "exclude") {
      const form = document.createElement("form"); form.className = "candidate-rights-form";
      const evidenceLabel = document.createElement("label"); evidenceLabel.textContent = "Rechte-/Lizenznachweis (optional, für die Dokumentation)";
      const sourcePage = item.originalPageUrl || item.commonsPageUrl || item.archivePageUrl || "";
      const sourceLabel = document.createElement("label"); sourceLabel.textContent = "Originalquelle (Discovery-Seite, kein Rechtebeleg)";
      const sourceUrl = document.createElement("input"); sourceUrl.type = "url"; sourceUrl.maxLength = 1000; sourceUrl.value = sourcePage; sourceUrl.placeholder = "Kanonische Originalseite"; sourceLabel.append(sourceUrl);
      const autoEvidence = getAutoRightsEvidence(item);
      const evidence = document.createElement("input"); evidence.type = "url"; evidence.required = false; evidence.maxLength = 1000; evidence.placeholder = "Lizenzlink, falls vorhanden"; evidence.value = autoEvidence; evidenceLabel.append(evidence);
      const evidenceHelp = document.createElement("small"); evidenceHelp.className = "muted"; evidenceHelp.textContent = autoEvidence ? "Lizenzlink aus den Videometadaten übernommen. Der Link ist optional; prüfe trotzdem selbst Twitch-/Kick-, Musik- und Drittmaterialrechte." : "Du kannst die Prüfung auch ohne Link abschließen. Bestätige dann nur, wenn du sicher bist, dass genau dieses Video samt Musik und Drittmaterial auf Twitch und Kick genutzt werden darf. Die Originalseite ist eine Quellenangabe, kein Lizenznachweis."; evidenceLabel.append(evidenceHelp);
      const holderLabel = document.createElement("label"); holderLabel.textContent = "Rechteinhaber oder zuständige Quelle";
      const holder = document.createElement("input"); holder.maxLength = 300; holder.required = false; holder.value = item.rightsHolder || ""; holder.placeholder = "Name (optional)"; holderLabel.append(holder);
      const noteLabel = document.createElement("label"); noteLabel.textContent = "Prüfnotiz (optional)";
      const note = document.createElement("input"); note.maxLength = 1000; note.value = item.rightsNote || ""; note.placeholder = "Umfang, Urheber, enthaltene Musik/Materialien"; noteLabel.append(note);
      const template = findRightsTemplateForSource(state.catalog, item);
      const prefillTemplateBtn = document.createElement("button"); prefillTemplateBtn.type = "button"; prefillTemplateBtn.className = "button button-quiet";
      prefillTemplateBtn.textContent = template ? `Rechte-Vorlage vorbefüllen (ohne Haken · aus „${template.fromTitle.slice(0, 32)}“)` : "Keine Vorlage dieser Quelle vorhanden";
      prefillTemplateBtn.disabled = !template;
      prefillTemplateBtn.addEventListener("click", () => {
        if (!template) return;
        if (template.rightsEvidenceUrl && !evidence.value) evidence.value = template.rightsEvidenceUrl;
        if (template.rightsHolder && !holder.value) holder.value = template.rightsHolder;
        if (template.notes && !note.value) note.value = template.notes;
        status.classList.remove("error");
        status.textContent = "Rechte-Vorlage vorbefüllt (nur Textfelder). Alle Häkchen bleiben ungesetzt — bitte für dieses Video prüfen.";
      });
      const saveEvidence = document.createElement("button"); saveEvidence.type = "button"; saveEvidence.className = "button button-quiet"; saveEvidence.textContent = "Optionale Rechteangaben speichern";
      saveEvidence.addEventListener("click", async () => {
        saveEvidence.disabled = true;
        try {
          const saved = await fetch(`/api/candidates/${encodeURIComponent(item.id)}/rights-evidence`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ originalPageUrl: sourceUrl.value, rightsEvidenceUrl: evidence.value || autoEvidence, rightsHolder: holder.value, rightsNote: note.value }) });
          const body = await saved.json(); if (!saved.ok) throw new Error(body.error || "Rechtenachweis konnte nicht gespeichert werden.");
          status.textContent = "Optionale Rechteangaben gespeichert. Das allein löst keine Freigabe aus; bitte die Rechteprüfung unten bestätigen.";
        } catch (error) { status.textContent = error.message; status.classList.add("error"); }
        finally { saveEvidence.disabled = false; }
      });
      const checkbox = (text) => { const label = document.createElement("label"); label.className = "check-row"; const input = document.createElement("input"); input.type = "checkbox"; label.append(input, document.createTextNode(text)); return { label, input }; };
      const twitch = checkbox("Weiterübertragung auf Twitch ausdrücklich abgedeckt");
      const kick = checkbox("Weiterübertragung auf Kick ausdrücklich abgedeckt");
      const attest = checkbox("Ich habe die Rechte für genau dieses Video geprüft und bestätige: Twitch/Kick-Ausstrahlung sowie Urheber-, Musik- und Drittmaterialrechte sind abgedeckt oder geklärt. Ein Link ist optional.");
      const visualRights = ["music-video", "film"].includes(item.videoType) ? checkbox("Bildrechte für diese Film-/Musikvideo-Ausstrahlung sind ausdrücklich geklärt.") : null;
      const musicRights = item.videoType === "music-video" ? checkbox("Kompositions-/Verlagsrechte und Tonaufnahme-/Tonträgerrechte sind für diese Nutzung ausdrücklich geklärt.") : null;
      const filmRights = item.videoType === "film" ? checkbox("Film- und Auswertungsrechte sind für diese Live-Ausstrahlung ausdrücklich geklärt.") : null;
      const noDerivativesTerms = item.noDerivatives ? checkbox("CC BY-ND: Ich gebe die unveränderte Originaldatei mit Attribution und Lizenzlink weiter und verbreite keine bearbeitete Fassung.") : null;
      const button = document.createElement("button"); button.type = "submit"; button.className = "button button-quiet"; button.textContent = "Prüfung dokumentieren und freigeben";
      const status = document.createElement("p"); status.className = "form-message"; status.setAttribute("role", "status");
      form.append(sourceLabel, evidenceLabel, holderLabel, noteLabel, prefillTemplateBtn, saveEvidence, twitch.label, kick.label, attest.label);
      if (visualRights) form.append(visualRights.label);
      if (musicRights) form.append(musicRights.label);
      if (filmRights) form.append(filmRights.label);
      if (noDerivativesTerms) form.append(noDerivativesTerms.label);
      form.append(button, status);
      form.addEventListener("submit", async event => {
        event.preventDefault(); button.disabled = true; status.textContent = "Prüfung wird gespeichert …";
        try {
          const response = await fetch("/api/candidates/" + encodeURIComponent(item.id) + "/review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ originalPageUrl: sourceUrl.value, rightsEvidenceUrl: evidence.value || autoEvidence, rightsHolder: holder.value, rightsNote: note.value, licenseEvidence: evidence.value || autoEvidence, reviewNote: note.value, twitch: twitch.input.checked, kick: kick.input.checked, confirmChecked: attest.input.checked, confirmThirdPartyRights: attest.input.checked, confirmVisualRights: visualRights?.input.checked === true, confirmMusicAndMasterRights: musicRights?.input.checked === true, confirmFilmRights: filmRights?.input.checked === true, confirmNoDerivativesTerms: noDerivativesTerms?.input.checked === true }) });
          const result = await response.json(); if (!response.ok) throw new Error(result.error || "Prüfung konnte nicht gespeichert werden.");
          await loadCatalog();
        } catch (error) { status.textContent = error.message; status.classList.add("error"); }
        finally { button.disabled = false; }
      });
      card.append(form);
    } else if (item.status === "approved" && (item.hasLocalFile || item.commonsPageId || item.archiveIdentifier || item.cccGuid || item.peerTubeUuid || item.nasaId || item.europeanaId || item.locId) && item.contentReview?.outcome === "safe") {
      const rights = document.createElement("p"); rights.className = "rights-record"; rights.textContent = `${item.rightsReview?.evidenceProvided ? `Rechtebeleg: ${item.rightsEvidence}` : "Kein Beleglink hinterlegt · Rechte durch Nutzerbestätigung dokumentiert"} · Originalquelle: ${item.originalPageUrl || item.source || "nicht angegeben"} · Twitch/Kick: ${item.rightsReview ? "dokumentiert" : "bitte prüfen"}`; card.append(rights);
    } else {
      const reviewed = document.createElement("p"); reviewed.className = "rights-record";
      reviewed.textContent = "Individuelle Prüfung: " + (item.rightsReview?.evidenceProvided ? item.rightsEvidence : "Nutzerbestätigung · kein Beleglink") + " · Twitch " + (item.rightsReview?.twitch ? "bestätigt" : "nicht bestätigt") + " · Kick " + (item.rightsReview?.kick ? "bestätigt" : "nicht bestätigt") + (item.commonsPageId || item.archiveIdentifier || item.cccGuid || item.nasaId || item.peerTubeUuid || item.europeanaId || item.locId ? ` · Musik/Drittrechte geprüft: ${item.rightsReview?.creatorAndEmbeddedRightsChecked ? "ja" : "nein"}` : "") + " · geprüft " + (item.rightsReview?.reviewedAt ? new Date(item.rightsReview.reviewedAt).toLocaleString("de-DE") : "Zeit unbekannt") + (item.rightsReview?.note ? ` · Notiz: ${item.rightsReview.note}` : "");
      const limitation = document.createElement("p"); limitation.className = "legal-note";
      limitation.textContent = item.hasLocalFile
        ? `Lokale Videodatei importiert · Quelle/Rechtebeleg: ${item.rightsEvidence || item.source || "nicht angegeben"}. Inhaltsprüfung und Twitch-/Kick-Rechtefreigabe bleiben getrennte Schritte.`
        : item.commonsPageId || item.archiveIdentifier || item.cccGuid || item.peerTubeUuid || item.nasaId || item.europeanaId || item.locId
          ? `Lizenzhinweis (optional): ${item.licenseEvidenceUrl || item.licenseUrl || "nicht eingetragen"}. Urheber: ${item.creator || "nicht angegeben"}. ${item.attribution || item.credit || "Attributionsangabe fehlt"}. ${item.usageTerms || "Nutzungsbedingungen am konkreten Video oder beim Veranstalter prüfen."} · Wiedergabe: direkt von ${item.provider === "prelinger" ? "Prelinger Archives via Internet Archive" : item.blenderMovieId ? "Blender Open Movies" : item.archiveIdentifier ? "Internet Archive" : item.cccGuid ? "CCC media.ccc.de" : item.nasaId ? "NASA Image and Video Library" : item.europeanaId ? "Europeana" : item.locId ? "Library of Congress" : item.peerTubeUuid ? "PeerTube-Instanz" : "Wikimedia Commons"} per HTTPS; nicht dauerhaft gespeichert`
          : "Freigabe dokumentiert; YouTube bleibt Videosquelle. Dieser Eintrag hat keine lokale Videodatei und kann deshalb nicht abgespielt werden. Die Datei muss separat rechtmäßig vorliegen und lokal importiert werden.";
      card.append(reviewed, limitation);
    }
    let actionNotice = null;
    if (item.status === "approved" && item.playable) {
      const send = document.createElement("button"); send.type = "button"; send.className = "button button-primary"; send.textContent = "Zur Sendeliste hinzufügen";
      send.addEventListener("click", async () => {
        if (!window.confirm(`„${item.title}“ nach abgeschlossener Inhalts-, Rechte-, Musik- und Drittrechteprüfung in die Sendeliste aufnehmen? Die Wiedergabe startet erst mit „Start“ in der Verwaltung und erscheint dann in /broadcast.`)) return;
        send.disabled = true; try { await postWorkflow(item.id, "send-list"); await loadCatalog(); $("#discovery-message").textContent = `„${item.title}“ zur Sendeliste hinzugefügt. In „Freigegebene Medien“ markiert. Start in der Verwaltung drücken; die Wiedergabe erscheint in /broadcast.`; } catch (error) { send.disabled = false; send.textContent = error.message; }
      });
      card.append(send);
    } else {
      const blocker = document.createElement("p"); blocker.className = "legal-note"; actionNotice = blocker;
      const reasons = [];
      const knownDuration = Number(item.durationSeconds ?? item.browserTechnicalMetadata?.durationSeconds ?? item.technicalMetadata?.durationSeconds);
      if (!Number.isFinite(knownDuration) || knownDuration <= 0) reasons.push("Laufzeit nicht technisch belegt");
      else if (knownDuration < 1_200 && !item.shortDurationExceptionReviewedAt) reasons.push("unter 20 Minuten · ausdrückliche Ausnahme fehlt");
      else if (knownDuration > 9_000) reasons.push("über dem 150-Minuten-Limit");
      if (item.contentReview?.outcome !== "safe" || item.contentReview?.fullVideoAndAudioReviewed !== true) reasons.push("vollständige Bild- und Tonprüfung fehlt");
      if (item.rightsReview?.twitch !== true) reasons.push("Twitch-Recht fehlt");
      if (item.rightsReview?.kick !== true) reasons.push("Kick-Recht fehlt");
      if (item.rightsReview?.creatorAndEmbeddedRightsChecked !== true) reasons.push("Musik-/Drittrechte nicht bestätigt");
      const hasDirectSingleUrl = Boolean((item.cccGuid || item.nasaId || item.peerTubeUuid || item.europeanaId || item.locId) && item.directMediaUrl);
      if (!item.hasLocalFile && !hasDirectSingleUrl && !(item.commonsPageId && item.directSources?.some(source => source.url === item.selectedDirectSourceUrl && Number(source.bitrate) > 0 && Number(source.bitrate) <= 5_000_000)) && !(item.archiveIdentifier && item.directSources?.some(source => source.url === item.selectedDirectSourceUrl && Number(source.bitrate) > 0 && Number(source.bitrate) <= 5_000_000))) reasons.push("keine validierte direkte HTTPS-Quelle bis 5 Mbit/s");
      blocker.textContent = `Sendeliste gesperrt: ${reasons.length ? reasons.join(" · ") : item.blockedReason || "technische Abspielbarkeit nicht bestätigt"}.`;
      card.append(blocker);
      if (Number.isFinite(knownDuration) && knownDuration > 0 && knownDuration < 1_200 && !item.shortDurationExceptionReviewedAt) {
        const exception = document.createElement("button"); exception.type = "button"; exception.className = "button button-quiet"; exception.textContent = "Ausnahme für Laufzeit unter 20 Minuten ausdrücklich bestätigen";
        exception.addEventListener("click", async () => { exception.disabled = true; try { await postWorkflow(item.id, "duration-exception", { confirmed: true }); await loadCatalog(); } catch (error) { blocker.textContent = error.message; exception.disabled = false; } });
        card.append(exception);
      }
    }
    const reject = document.createElement("button"); reject.type = "button"; reject.className = "button button-quiet"; reject.textContent = "Verwerfen";
    const handleReject = async () => {
      if (!window.confirm(`„${item.title}“ verwerfen? Der Eintrag wird aus der Ansicht genommen; seine ID bleibt zur Deduplizierung gespeichert.`)) return;
      reject.disabled = true;
      try { await postWorkflow(item.id, "reject"); await loadCatalog(); recordClientHistory(item, "skipped"); }
      catch (error) { reject.disabled = false; if (actionNotice) actionNotice.textContent = error.message; }
    };
    reject.addEventListener("click", handleReject);
    const remove = document.createElement("button"); remove.type = "button"; remove.className = "button button-quiet"; remove.textContent = "Löschen";
    remove.addEventListener("click", async () => {
      const details = item.rightsEvidence || item.rightsReview ? " Freigaben, Rechtebelege und Prüfnotizen werden ebenfalls gelöscht." : "";
      if (!window.confirm(`„${item.title}“ endgültig aus Gefundenen Videos löschen?${details} Dieser Schritt kann nicht rückgängig gemacht werden.`)) return;
      remove.disabled = true;
      try { await postWorkflow(item.id, "delete", { confirmed: true }); await loadCatalog(); }
      catch (error) { remove.disabled = false; if (actionNotice) actionNotice.textContent = error.message; }
    });
    const nextCardBtn = document.createElement("button"); nextCardBtn.type = "button"; nextCardBtn.className = "button button-quiet"; nextCardBtn.textContent = "Weiter →";
    const goToNextCard = () => {
      const nextSibling = card.nextElementSibling;
      if (nextSibling?.classList.contains("candidate-review")) {
        nextSibling.scrollIntoView({ behavior: "smooth", block: "nearest" });
      } else if (reviewPage < pageCount - 1) {
        reviewPage += 1;
        renderCandidates();
      }
    };
    nextCardBtn.addEventListener("click", goToNextCard);
    let swipeStartX = null;
    let swipeStartY = null;
    card.addEventListener("pointerdown", event => {
      if (event.target?.closest?.("input, select, textarea, button, a, summary, video, label")) return;
      swipeStartX = event.clientX;
      swipeStartY = event.clientY;
    });
    card.addEventListener("pointermove", event => {
      if (swipeStartX === null || swipeStartY === null) return;
      const dx = event.clientX - swipeStartX;
      const dy = event.clientY - swipeStartY;
      if (Math.abs(dy) > 36 && Math.abs(dy) > Math.abs(dx)) {
        swipeStartX = null;
        card.classList.remove("is-swiping-left", "is-swiping-right");
        return;
      }
      card.classList.toggle("is-swiping-right", dx > 35);
      card.classList.toggle("is-swiping-left", dx < -35);
    });
    const resetSwipe = (event) => {
      if (swipeStartX === null) return;
      const dx = (event?.clientX ?? swipeStartX) - swipeStartX;
      swipeStartX = null;
      swipeStartY = null;
      card.classList.remove("is-swiping-left", "is-swiping-right");
      if (dx > 75) goToNextCard();
      else if (dx < -75) handleReject();
    };
    card.addEventListener("pointerup", resetSwipe);
    card.addEventListener("pointercancel", () => { swipeStartX = null; swipeStartY = null; card.classList.remove("is-swiping-left", "is-swiping-right"); });
    const reviewActions = document.createElement("div"); reviewActions.className = "card-action-row";
    reviewActions.append(createStarButton(item), nextCardBtn, reject, remove);
    card.append(reviewActions);
    list.append(card);
  }
  if (pageCount > 1) {
    const pager = document.createElement("nav"); pager.className = "review-pagination"; pager.setAttribute("aria-label", "Gefundene-Videos-Seiten");
    const previous = document.createElement("button"); previous.type = "button"; previous.className = "button button-quiet"; previous.textContent = "Zurück"; previous.disabled = reviewPage === 0;
    const label = document.createElement("span"); label.className = "muted"; label.textContent = `Seite ${reviewPage + 1} von ${pageCount} · ${candidates.length} Videos`;
    const next = document.createElement("button"); next.type = "button"; next.className = "button button-quiet"; next.textContent = "Weiter"; next.disabled = reviewPage >= pageCount - 1;
    previous.addEventListener("click", () => { reviewPage--; renderCandidates(); });
    next.addEventListener("click", () => { reviewPage++; renderCandidates(); });
    pager.append(previous, label, next); list.append(pager);
  }
}

function updateVote() {
  const total = state.votes.skip + state.votes.keep;
  $("#skip-count").textContent = String(state.votes.skip);
  $("#keep-count").textContent = String(state.votes.keep);
  $("#minimum-count").textContent = String(state.minimumVotes);
  $("#vote-fill").style.width = `${total ? (state.votes.skip / total) * 100 : 0}%`;
}

function resetVote() {
  clearTimeout(state.voteTimer);
  state.votes = { skip: 0, keep: 0 };
  updateVote();
  $("#vote-status").textContent = "Abstimmung läuft · 30 Sek.";
  $("#skip-vote").disabled = false;
  $("#keep-vote").disabled = false;
  state.voteTimer = setTimeout(finishVote, 30_000);
}

function finishVote() {
  clearTimeout(state.voteTimer);
  const decision = decideVote({ skipVotes: state.votes.skip, keepVotes: state.votes.keep, minimumVotes: state.minimumVotes });
  $("#skip-vote").disabled = true;
  $("#keep-vote").disabled = true;
  if (decision.outcome === "skip") {
    $("#vote-status").textContent = "Mehrheit · wird übersprungen";
    if (state.status === "playing") setTimeout(playNext, 1200);
  } else {
    $("#vote-status").textContent = decision.reason === "insufficient-participation" ? "Zu wenige Stimmen · Video läuft weiter" : "Kein Skip-Mehrheitsvotum · läuft weiter";
  }
}

function vote(kind) {
  if (state.status !== "playing" || !state.current || $("#skip-vote").disabled) return;
  state.votes[kind] += 1;
  updateVote();
  const total = state.votes.skip + state.votes.keep;
  if (total >= state.minimumVotes && state.votes.skip > total / 2) finishVote();
}

function showIdle(message, detail) {
  screen.classList.remove("playing");
  player.pause(); player.removeAttribute("src"); player.load();
  $("#empty-title").textContent = message;
  $("#empty-copy").textContent = detail;
}

async function retryAdminAtLowerQuality(reason = "Streamquelle konnte nicht geladen werden") {
  const item = state.current;
  if (!item || !(item.commonsPageId || item.archiveIdentifier)) return false;
  const activeUrl = player.currentSrc || player.src;
  const active = item.directSources?.find(source => source.url === activeUrl) || item.directSources?.find(source => source.url === item.selectedDirectSourceUrl);
  const currentBitrate = Number(active?.bitrate);
  const isSafe = item.commonsPageId ? isSafeCommonsMediaUrl : isSafeInternetArchiveMediaUrl;
  const fallback = (item.directSources || []).filter(source => isSafe(source.url) && Number.isFinite(Number(source.bitrate)) && Number(source.bitrate) > 0 && Number(source.bitrate) < currentBitrate && Number(source.bitrate) <= 5_000_000 && !state.triedPlaybackSources.has(source.url))
    .sort((a, b) => Number(a.bitrate) - Number(b.bitrate))[0];
  if (!fallback) return false;
  state.triedPlaybackSources.add(fallback.url);
  $("#vote-status").textContent = `${reason} · versuche ${fallback.label || "niedrigere Qualität"} (${formatBitrate(fallback.bitrate)})`;
  $("#now-meta").textContent = `${item.genre} · HTTPS direkt · ${fallback.label || "niedrigere Qualität"} · ${formatBitrate(fallback.bitrate)} · geprüfte Freigabe bleibt erhalten`;
  player.src = fallback.url;
  player.load();
  try {
    await player.play();
    return true;
  } catch (error) {
    if (error?.name === "NotAllowedError") {
      player.muted = true;
      try { await player.play(); $("#vote-status").textContent = "Video läuft stumm · Ton über die Playersteuerung einschalten"; return true; } catch {}
    }
    return false;
  }
}

async function playNext() {
  if (!["playing", "waiting"].includes(state.status)) return;
  clearTimeout(state.voteTimer);
  const nextResponse = await fetch("/api/playback/next", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shuffle: $("#shuffle-playlist")?.checked === true, eventId: crypto.randomUUID(), sessionId: state.sessionId || undefined }) });
  const selection = await nextResponse.json();
  if (!nextResponse.ok) throw new Error(selection.error || "Nächster Titel konnte nicht gewählt werden.");
  state.sessionId = selection.sessionId || state.sessionId;
  const nextId = selection.item?.id;
  if (nextId) {
    const broadcastResponse = await fetch("/api/broadcast", { cache: "no-store" });
    const broadcast = await broadcastResponse.json();
    state.queue = (selection.order || []).map(id => broadcast.items.find(item => item.id === id)).filter(Boolean);
    state.current = state.catalog.find(item => item.id === nextId);
  } else state.queue = [];
  const next = state.current;
  renderQueue();
  if (!next) {
    state.current = null;
    $("#now-title").textContent = "Warte auf freigegebene Videos";
    $("#now-meta").textContent = "Die Warteschlange füllt sich, sobald die Bibliothek abspielbare Clips enthält.";
    $("#vote-status").textContent = "Wartet auf Medien";
    if (state.status !== "waiting") await setPlayback("waiting");
    $("#skip-vote").disabled = $("#keep-vote").disabled = true;
    showIdle("Nachtstream wartet auf Medien", "Importiere ein Video mit eindeutigem Rechte- und Quellnachweis.");
    return;
  }
  state.current = next;
  await setPlayback("playing");
  if (state.status === "waiting") await setPlayback("playing");
  $("#now-title").textContent = next.title;
  const directSource = next.cccGuid
    ? { url: next.directMediaUrl, label: "CCC MP4" }
    : next.nasaId
      ? { url: next.directMediaUrl, label: "NASA MP4" }
      : next.peerTubeUuid
        ? { url: next.directMediaUrl, label: "PeerTube MP4" }
        : next.commonsPageId || next.archiveIdentifier
          ? next.directSources?.find(source => source.url === next.selectedDirectSourceUrl) || next.directSources?.[0]
          : null;
  const directPlayback = Boolean(directSource?.url);
  $("#now-meta").textContent = `${next.genre} · ${directPlayback ? `HTTPS direkt · ${directSource.label || "Commons"} · ${formatBitrate(directSource.bitrate)}` : "lokales Video"} · Rechte bestätigt`;
  $("#vote-note").textContent = "Abstimmung: je Video bis zu 30 Sekunden. Die angezeigten Stimmen sind simuliert.";
  player.pause(); player.removeAttribute("src"); player.load();
  showIdle("Wiedergabe im Broadcaster", "Der Broadcaster ist der einzige Player für den laufenden Stream.");
  resetVote();
  renderQueue();
}

$("#shuffle-playlist")?.addEventListener("change", async event => {
  try {
    const response = await fetch("/api/playback/shuffle", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shuffle: event.target.checked }) });
    if (!response.ok) throw new Error("Einstellung konnte nicht gespeichert werden.");
    await loadCatalog();
  } catch (error) { event.target.checked = !event.target.checked; $("#discovery-message").textContent = error.message; }
});

async function startStream() {
  window.open("/broadcast", "night-tv-broadcast");
  try {
  state.temporarilyFailed.clear();
  await setPlayback("playing");
  $("#vote-note").textContent = "Abstimmung: je Video bis zu 30 Sekunden. Die angezeigten Stimmen sind simuliert.";
  refillQueue();
  await playNext();
  } catch (error) { state.error = error.message; renderPlaybackState(); }
}

async function togglePause() {
  try {
    if (state.status === "paused") {
      await setPlayback(state.current ? "playing" : "waiting");
      if (!state.current) await playNext();
      if (state.current) resetVote();
    } else {
      clearTimeout(state.voteTimer); player.pause(); await setPlayback("paused");
      $("#skip-vote").disabled = $("#keep-vote").disabled = true; $("#vote-status").textContent = "Pausiert";
    }
  } catch (error) { state.error = error.message; renderPlaybackState(); }
}
async function stopStream() {
  clearTimeout(state.voteTimer); state.queue = []; state.current = null;
  player.pause(); player.removeAttribute("src"); player.load();
  showIdle("Nachtstream gestoppt", "Drücke Stream starten, um die lokale Wiedergabe erneut zu starten.");
  $("#now-title").textContent = "Noch nichts ausgewählt"; $("#now-meta").textContent = "Gestoppt"; $("#vote-status").textContent = "Gestoppt";
  try { await setPlayback("stopped"); } catch (error) { state.error = `Stoppen fehlgeschlagen: ${error.message}`; renderPlaybackState(); }
  renderQueue();
}

$("#start-button").addEventListener("click", startStream);
$("#pause-button").addEventListener("click", togglePause);
$("#stop-button").addEventListener("click", stopStream);
$("#skip-vote").addEventListener("click", () => vote("skip"));
$("#keep-vote").addEventListener("click", () => vote("keep"));
$("#select-all-approved").addEventListener("change", event => { document.querySelectorAll(".queue-select").forEach(box => { box.checked = event.target.checked; }); });
$("#add-selected-queue").addEventListener("click", async () => {
  const button = $("#add-selected-queue");
  button.disabled = true;
  const originalLabel = button.textContent;
  button.textContent = "Playlist wird aktualisiert …";
  const ids = [...new Set([...document.querySelectorAll(".queue-select:checked")].map(box => box.value))];
  const selected = state.catalog.filter(item => ids.includes(item.id) && item.playable && ["library", "send-list"].includes(item.workflowArea));
  try {
    if (!ids.length) throw new Error("Wähle mindestens ein freigegebenes Video aus.");
    if (!selected.length) throw new Error("Die Auswahl enthält keine aktuell freigegebenen Videos.");
    const failures = [];
    const alreadyQueued = new Set([...state.queue.map(item => item.id), state.current?.id].filter(Boolean));
    for (const item of selected) {
      if (alreadyQueued.has(item.id)) continue;
      try {
        if (item.workflowArea === "library") await postWorkflow(item.id, "send-list");
      } catch (error) { failures.push(`„${item.title}“: ${error.message}`); }
    }
    const response = await fetch("/api/broadcast", { cache: "no-store" });
    if (!response.ok) throw new Error(`Serverprüfung fehlgeschlagen (HTTP ${response.status}). Bestätigte Sendelisten-Aufnahmen bleiben gespeichert; die Playlist wurde nicht aktualisiert.`);
    const payload = await response.json();
    const confirmedIds = new Set(Array.isArray(payload.items) ? payload.items.map(item => item.id) : []);
    const confirmed = payload.items.filter(item => ids.includes(item.id) && !alreadyQueued.has(item.id));
    for (const item of selected.filter(item => !confirmedIds.has(item.id) && !failures.some(reason => reason.startsWith(`„${item.title}“:`)))) failures.push(`„${item.title}“: Server bestätigt Freigabe/Abspielbarkeit nicht.`);
    state.queue.push(...confirmed);
    renderQueue();
    $("#discovery-message").textContent = `${confirmed.length} Video(s) serverseitig bestätigt und zur Playlist hinzugefügt.${failures.length ? ` Nicht übernommen: ${failures.join(" ")}` : ""}`;
    $("#discovery-message").classList.toggle("error", failures.length > 0);
    $("#select-all-approved").checked = false;
    document.querySelectorAll(".queue-select").forEach(box => { box.checked = false; });
    await loadCatalog();
  } catch (error) {
    $("#discovery-message").textContent = error.message;
    $("#discovery-message").classList.add("error");
  } finally {
    button.textContent = originalLabel;
    button.disabled = document.querySelectorAll(".queue-select").length === 0;
  }
});
player.muted = true;
async function syncAdminPlayback() {
  if (document.hidden) return;
  try {
    const response = await fetch("/api/playback", { cache: "no-store" });
    if (!response.ok) return;
    const playback = await response.json();
    state.sessionId = playback.sessionId || state.sessionId;
    const previousId = state.current?.id || null;
    state.status = playback.status || "stopped";
    renderPlaybackState();
    if (playback.itemId && playback.itemId !== previousId) {
      state.current = state.catalog.find(item => item.id === playback.itemId && item.playable && item.workflowArea === "send-list") || null;
      if (state.current) {
        state.queue = (playback.order || []).map(id => state.catalog.find(item => item.id === id)).filter(Boolean);
        $("#now-title").textContent = state.current.title;
        $("#now-meta").textContent = "Wiedergabe läuft im Broadcaster-Player";
        resetVote();
      }
      renderQueue();
    }
    if (["stopped", "waiting"].includes(state.status)) state.current = null;
  } catch {}
}
setInterval(syncAdminPlayback, 2500);
player.addEventListener("error", async () => {
  if (!state.current) return;
  const failed = state.current;
  if (await retryAdminAtLowerQuality(`Qualitätsstufe nicht verfügbar · Fehler ${player.error?.code || "unbekannt"}`)) return;
  if ((failed.commonsPageId || failed.archiveIdentifier || failed.cccGuid || failed.nasaId || failed.peerTubeUuid) && player.error?.code === MediaError.MEDIA_ERR_NETWORK) {
    $("#vote-status").textContent = "HTTPS-Verbindung unterbrochen · Freigabe bleibt erhalten";
    state.temporarilyFailed.add(failed.id);
    state.queue = state.queue.filter(item => item.id !== failed.id);
    try { await fetch(`/api/media/${encodeURIComponent(failed.id)}/playback-error`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "network", detail: "Direct-Stream-Vorschau wurde während des Abrufs unterbrochen." }) }); } catch {}
    renderQueue();
    state.current = null;
    showIdle("HTTPS-Verbindung unterbrochen", "Dieser Clip wird für diesen Durchlauf übersprungen; die Freigabe bleibt erhalten.");
    await playNext();
    return;
  }
  $("#vote-status").textContent = "Video konnte nicht geladen werden · Eintrag gesperrt";
  state.catalog = state.catalog.map(item => item.id === failed.id ? { ...item, playable: false, status: "blocked" } : item);
  state.queue = state.queue.filter(item => item.id !== failed.id);
  renderLibrary(); renderQueue();
  try { await fetch(`/api/media/${encodeURIComponent(failed.id)}/playback-error`, { method: "POST" }); } catch {}
  setTimeout(playNext, 1200);
});
player.addEventListener("play", () => { screen.classList.add("playing"); });


let ACTIVE_DISCOVERY_SOURCES = ["commons", "commons-cc", "internet-archive", "opensource-movies", "fedflix", "nasa", "prelinger", "ccc-media", "blender-open-movies", "peertube"];
const CC_RESTREAM_PROVIDERS = ["commons-cc", "opensource-movies", "fedflix", "prelinger", "blender-open-movies", "peertube", "ccc-media"];
function selectedDiscoverySources() {
  return [...document.querySelectorAll(".discovery-source:checked")].map(input => input.value).filter(source => ACTIVE_DISCOVERY_SOURCES.includes(source));
}
function sortDiscoveryResults(results) {
  return results.sort((a, b) => {
    const timeA = Date.parse(a.publishedAt || "") || 0;
    const timeB = Date.parse(b.publishedAt || "") || 0;
    return timeB - timeA || String(a.title || "").localeCompare(String(b.title || ""));
  });
}
function uploadDateRange() {
  if ($("#discovery-mode")?.value === "new-content") return { publishedFrom: "", publishedTo: "" };
  const window = $("#upload-window")?.value || "30d";
  if (window === "all") return { publishedFrom: "", publishedTo: "" };
  const days = window === "24h" ? 1 : Number.parseInt(window, 10) || 30;
  const now = new Date();
  return { publishedFrom: new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10), publishedTo: now.toISOString().slice(0, 10) };
}
async function requestDiscovery(query, limit, passes, sources = selectedDiscoverySources(), videoTypeFilter = $("#video-type-filter")?.value || "all", page = Number($("#discovery-start-page")?.value || 1) || 1, applyUploadWindow = $("#discovery-mode")?.value !== "new-content") {
  if (!sources.length) throw new Error("Wähle mindestens eine aktive Quelle aus.");
  const includeShort5To20 = Boolean($("#include-short-window")?.checked);
  const durationWindow = resolveDurationWindow(includeShort5To20);
  if (Array.isArray(sources)) {
    const results = [];
    const errors = [];
    for (let index = 0; index < sources.length; index += 1) {
      if (index) await new Promise(resolve => setTimeout(resolve, 2_100));
      const provider = sources[index];
      try {
        const boundedLimit = ["internet-archive", "opensource-movies", "fedflix", "prelinger", "blender-open-movies", "nasa", "ccc-media", "europeana", "loc"].includes(provider) ? Math.min(10, limit) : limit;
        const found = await requestDiscovery(query, boundedLimit, ["internet-archive", "opensource-movies", "fedflix", "prelinger", "blender-open-movies", "nasa", "ccc-media", "peertube", "europeana", "loc"].includes(provider) ? 1 : passes, provider, videoTypeFilter, page, applyUploadWindow);
        results.push(...found.results);
      } catch (error) { errors.push(`${provider}: ${error.message}`); }
    }
    if (!results.length && errors.length) throw new Error(errors.join(" · "));
    const deduplicated = [...new Map(results.map(item => {
      const hash = String(item.sha1 || "").trim().toLowerCase();
      const url = String(item.directMediaUrl || "").trim().toLowerCase();
      const identity = hash ? `sha1:${hash}` : url ? `media:${url}` : `${item.provider}:${item.pageId}`;
      return [identity, item];
    })).values()];
    const { from, to } = applyUploadWindow ? uploadDateRange() : { from: "", to: "" };
    const bounded = deduplicated.filter(item => {
      if (!from && !to) return true;
      const at = Date.parse(item.publishedAt || "");
      return Number.isFinite(at) && (!from || at >= Date.parse(`${from}T00:00:00Z`)) && (!to || at <= Date.parse(`${to}T23:59:59Z`));
    });
    const requestedType = videoTypeFilter;
    const modeFiltered = $("#discovery-mode")?.value === "new-content" ? bounded.filter(item => !item.alreadyAdded) : bounded;
    const typed = modeFiltered.filter(item => requestedType === "all" || (item.videoType || "unknown") === requestedType);
    const diverse = selectDiverseDiscoveryResults(sortDiscoveryResults(typed));
    const ordered = sortDiscoveryResults(diverse.selected);
    const manualStats = {
      staged: ordered.filter(item => !item.alreadyAdded && item.durationFits).length,
      duplicate: (results.length - deduplicated.length) + ordered.filter(item => item.alreadyAdded).length,
      outside: ordered.filter(item => item.durationSeconds != null && (item.durationSeconds < durationWindow.minSeconds || item.durationSeconds > durationWindow.maxSeconds)).length,
      unknown: ordered.filter(item => item.durationSeconds == null || item.discoveryOnly).length,
      noRightsSignal: ordered.filter(item => !item.rightsSignalEligible).length,
      excluded: ordered.filter(item => item.contentSafety?.state === "exclude").length,
      unsupported: ordered.filter(item => !item.technicallyEligible).length,
      clusterCap: diverse.rejected.clusterCap,
      regionCap: diverse.rejected.regionCap,
      failures: errors.length
    };
    return { query, found: ordered.length, results: ordered, hiddenCount: ordered.filter(item => item.alreadyAdded).length, sources, sourceErrors: errors, durationWindow,
      duplicateCount: results.length - deduplicated.length, diversityRejected: diverse.rejected.clusterCap + diverse.rejected.regionCap, stats: manualStats };
  }
  const source = sources;
  if (["internet-archive", "opensource-movies", "fedflix", "prelinger", "blender-open-movies", "nasa", "ccc-media", "europeana", "loc"].includes(source)) { limit = Math.min(10, limit); passes = 1; }
  const useScrapeCursor = source === "internet-archive" && Boolean($("#discovery-use-cursor")?.checked);
  const categoryCrawl = ["commons", "commons-cc"].includes(source) ? ($("#discovery-category-crawl")?.value || "").trim() : "";
  const categoryDepth = Number($("#discovery-category-depth")?.value || 2) || 2;
  const response = await fetch("/api/discover", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query, limit, passes, page, source, videoType: videoTypeFilter, includeShort5To20, useScrapeCursor, categoryCrawl, categoryDepth, ...(applyUploadWindow ? uploadDateRange() : { publishedFrom: "", publishedTo: "" }) }) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Discovery fehlgeschlagen.");
  state.discoveryQuery = result.query;
  const { publishedFrom, publishedTo } = applyUploadWindow ? uploadDateRange() : { publishedFrom: "", publishedTo: "" };
  const from = publishedFrom ? Date.parse(`${publishedFrom}T00:00:00Z`) : NaN;
  const to = publishedTo ? Date.parse(`${publishedTo}T23:59:59Z`) : NaN;
  const beforeDateFilter = result.results.length;
  result.unknownDateCount = result.results.filter(item => !item.publishedAt).length;
  result.results = result.results.filter(item => {
    if (!Number.isFinite(from) && !Number.isFinite(to)) return true;
    const at = Date.parse(item.publishedAt || "");
    return Number.isFinite(at) && (!Number.isFinite(from) || at >= from) && (!Number.isFinite(to) || at <= to);
  });
  if ($("#discovery-mode")?.value === "new-content") result.results = result.results.filter(item => !item.alreadyAdded);
  result.dateFilteredCount = beforeDateFilter - result.results.length;
  return result;
}

$("#toggle-manual-discovery")?.addEventListener("click", () => {
  const form = $("#discovery-form");
  const toggle = $("#toggle-manual-discovery");
  if (!form || !toggle) return;
  form.hidden = !form.hidden;
  toggle.setAttribute("aria-expanded", String(!form.hidden));
  if (!form.hidden) $("#discovery-query")?.focus();
});

$("#select-cc-sources")?.addEventListener("click", () => {
  document.querySelectorAll(".discovery-source").forEach(input => { input.checked = CC_RESTREAM_PROVIDERS.includes(input.value); });
  document.querySelector(".discovery-source")?.dispatchEvent(new Event("change"));
});

$("#select-all-sources")?.addEventListener("click", () => {
  document.querySelectorAll(".discovery-source").forEach(input => { input.checked = true; });
  document.querySelector(".discovery-source")?.dispatchEvent(new Event("change"));
});

$("#discovery-form").addEventListener("submit", async event => {
  event.preventDefault();
  const button = $("#discovery-button"); const message = $("#discovery-message");
  const sources = selectedDiscoverySources();
  let limit = Number($("#discovery-limit").value);
  let passes = Number($("#discovery-passes").value);
  if (!sources.length) { message.textContent = "Wähle mindestens eine aktive Quelle aus."; message.classList.add("error"); return; }
  if (sources.length === 1 && ["internet-archive", "opensource-movies", "fedflix", "prelinger", "blender-open-movies", "nasa", "ccc-media", "europeana", "loc"].includes(sources[0])) { limit = Math.min(10, limit); passes = 1; $("#discovery-limit").value = String(limit); $("#discovery-passes").value = "1"; }
  state.searchSessionId = crypto.randomUUID(); state.discoveryResults = []; state.discoverySelected.clear(); renderDiscoveryResults();
  button.disabled = true; message.classList.remove("error"); message.textContent = `Suche bei ${sources.length} aktiver Quelle(n) · Adapter nacheinander, mit Suchpause …`;
  try {
    state.chaosActive = false; $("#chaos-continue").hidden = true; $("#chaos-new-session").hidden = true;
    const startPage = Number($("#discovery-start-page")?.value || 1) || 1;
    const result = await requestDiscovery($("#discovery-query").value, limit, passes, sources, $("#video-type-filter")?.value || "all", startPage);
    state.discoveryResults = result.results.map(item => ({ ...item, searchSessionId: state.searchSessionId })); state.discoverySelected.clear();
    state.manualStats = result.stats || null;
    renderDiscoveryFilterStats(state.manualStats, result.durationWindow);
    const newResults = result.results.filter(item => !item.alreadyAdded).length;
    const sourceErrors = result.sourceErrors?.length ? ` Teilfehler: ${result.sourceErrors.join(" · ")}.` : "";
    const unknownDates = result.results.filter(item => !item.publishedAt).length;
    message.textContent = `${newResults} neue Treffer (ab Seite ${startPage} · ${result.durationWindow?.label || "20–150 Min."}) · ${unknownDates} mit Datum unbekannt (nicht als aktuell gewertet) · ${result.duplicateCount || 0} Dubletten entfernt · ${result.diversityRejected || 0} wegen Themen-/Regionsvielfalt zurückgestellt · ${result.hiddenCount || 0} bereits übernommene/verwendete Treffer ausgeblendet · neueste belegte Uploads zuerst.${sourceErrors} „Überrasch mich!“ schließt ältere unbekannte Archivfunde nicht aus. NASA-Treffer mit direkter MP4-Quelle lassen sich zur technischen und rechtlichen Einzelprüfung übernehmen; Treffer ohne MP4 bleiben informativ. Keine Videodateien heruntergeladen; höchstens 25 Videos übernehmen.`;
    renderDiscoveryResults();
  } catch (error) { message.textContent = error.message; message.classList.add("error"); }
  finally { button.disabled = false; }
});

document.querySelectorAll(".discovery-source").forEach(input => input.addEventListener("change", () => {
  const sources = selectedDiscoverySources();
  $("#source-limit-note").textContent = sources.length > 1 ? "Aktivierte Adapter nacheinander, mit Suchpause" : sources[0] === "internet-archive" ? "Internet Archive: begrenzte Seitensuche oder Scrape-Cursor" : sources[0] === "opensource-movies" ? "Open Source Movies: CC/PD-Sammlung · Rechte pro Film prüfen" : sources[0] === "fedflix" ? "FedFlix / NARA: US-Public-Domain-Sammlung · Rechte/Drittmaterial prüfen" : sources[0] === "commons-cc" ? "Wikimedia Commons CC-Filter: nur CC BY, CC BY-SA & CC0 (ohne NC)" : sources[0] === "prelinger" ? "Prelinger: eigene Sammlungssuche · Rechtebestätigung pro Film, Link optional" : sources[0] === "blender-open-movies" ? "Blender Open Movies: 3 offizielle Filme · unter 20 Minuten, Ausnahme nötig" : sources[0] === "nasa" ? "NASA: höchstens 10 Treffer · MP4 & Rechte für jedes Asset prüfen, Upload-Zeitraum auf „Alle Uploads“ gestellt" : sources[0] === "ccc-media" ? "CCC: mehrseitige Suche · Rechte für das Video prüfen, Link optional" : sources[0] === "peertube" ? `PeerTube CC-Netzwerk: ${PEERTUBE_INSTANCES.length} Instanzen · CC BY/SA/CC0 (ohne NC)` : sources[0] === "europeana" ? "Europeana: Open-Access-Videofilter (ohne NC) · EUROPEANA_API_KEY erforderlich" : sources[0] === "loc" ? "Library of Congress: Archiv-Videos · Rechte und Drittmaterial pro Film prüfen" : sources[0] === "commons" ? "Commons: begrenzte Seitensuche oder Kategorie-Crawl" : "Mindestens eine aktive Quelle auswählen";
  const archiveOnly = sources.length === 1 && ["internet-archive", "opensource-movies", "fedflix", "prelinger", "blender-open-movies", "nasa", "ccc-media", "europeana", "loc"].includes(sources[0]);
  for (const option of $("#discovery-limit").options) option.disabled = archiveOnly && Number(option.value) > 10;
  for (const option of $("#discovery-passes").options) option.disabled = archiveOnly && option.value !== "1";
  if (archiveOnly) { $("#discovery-limit").value = "10"; $("#discovery-passes").value = "1"; }
  if (sources.length === 1 && sources[0] === "nasa" && $("#discovery-mode")?.value === "recent" && $("#upload-window")?.value !== "all") {
    $("#upload-window").value = "all";
  }
}));
$("#discovery-mode").addEventListener("change", () => {
  const newContent = $("#discovery-mode").value === "new-content";
  $("#upload-window").disabled = newContent;
  $("#upload-window-label").title = newContent ? "Bei Überrasch mich! wird kein Altersfilter angewandt." : "Filtert nach dem verfügbaren Upload- oder Veröffentlichungsdatum.";
  $("#upload-window").setAttribute("aria-describedby", "discovery-mode-help");
});

async function runChaosBatch() {
  const button = $("#chaos-button"); const resume = $("#chaos-continue"); const message = $("#chaos-progress");
  $("#chaos-all-uploads").hidden = true;
  $("#discovery-mode").value = "new-content";
  $("#upload-window").disabled = true;
  const durationWindow = activeDurationWindow();
  updateDurationWindowStatus();
  if (state.chaosActive && (state.chaosPlanIndex >= state.chaosPlan.length || state.chaosQualified.size >= 50)) {
    archiveChaosRun("completed-and-restarted");
    state.chaosActive = false; state.chaosPaused = false; state.chaosPlan = []; state.chaosPlanIndex = 0;
    state.chaosPages = new Set(); state.chaosQualified.clear(); state.chaosRunLog = [];
  }
  button.hidden = false;
  if (!state.chaosActive) {
    if (!selectedDiscoverySources().length) { message.textContent = "Wähle mindestens eine aktive Quelle aus."; message.classList.add("error"); return; }
    archiveChaosRun("restarted");
    state.searchSessionId = crypto.randomUUID(); state.discoveryResults = []; state.discoverySelected.clear(); renderDiscoveryResults();
    state.chaosActive = true;
    state.chaosPages = new Set(); state.chaosQualified.clear();
    for (const oldPageId of state.chaosHistory.pageIds || []) rememberKnownDiscoveryPage(state.chaosPages, oldPageId);
    state.chaosPlan = buildChaosBatchPlan([], selectedDiscoverySources(), { videoType: "all", surpriseRotation: true, maxPageDepth: 5, recentTopics: state.chaosHistory.topics, knownPages: state.chaosQueriedPages });
    state.chaosPlanIndex = 0;
    state.chaosStats = { unknown: 0, outside: 0, excluded: 0, noRightsSignal: 0, unsupported: 0, duplicate: 0, failures: 0, staged: 0, irrelevant: 0, clusterCap: 0, regionCap: 0 }; state.chaosLastError = "";
    state.chaosBatches = 0; state.chaosRunId = crypto.randomUUID(); state.chaosRunLog = []; state.discoverySelected.clear(); state.discoveryResults = [];
    renderDiscoveryFilterStats(state.chaosStats, durationWindow);
  }
  button.disabled = true; resume.disabled = true; message.classList.remove("error");
  document.querySelectorAll("#discovery-form input, #discovery-form select, #discovery-form button").forEach(control => { control.disabled = true; });
  state.chaosPaused = false;
  const plannedSources = [...new Set(state.chaosPlan.map(batch => batch.source))];
  const allSourcesSampled = () => plannedSources.every(source => state.chaosRunLog.some(row => row.source === source));
  $("#chaos-pause").hidden = false;
  message.textContent = `Suche läuft · ${state.chaosPlanIndex}/${state.chaosPlan.length} Suchläufe (${durationWindow.label}) · alle aktiven Quellen werden automatisch rotiert …`;
  try {
    for (let offset = 0; state.chaosPlanIndex < state.chaosPlan.length && (state.chaosQualified.size < 50 || !allSourcesSampled()); offset += 1) {
      if (offset > 0) await new Promise(resolve => setTimeout(resolve, 12_000));
      if (state.chaosPaused) break;
      const batch = state.chaosPlan[state.chaosPlanIndex];
      const batchPageKey = discoveryPageQueryKey(batch.source, batch.query, batch.page || 1);
      const priorTierYield = state.chaosRunLog.filter(row => row.source === batch.source && row.tier < batch.tier).reduce((sum, row) => sum + row.relevant, 0);
      if ((batch.tier > 0 && priorTierYield >= 5) || state.chaosQueriedPages.has(batchPageKey)) {
        state.chaosRunLog.push({ topic: batch.topic, query: batch.query, source: batch.source, page: batch.page || 1, tier: batch.tier, tierLabel: batch.tierLabel, received: 0, relevant: priorTierYield, staged: 0, rejectedIrrelevant: 0, clusterCap: 0, regionCap: 0, error: "", skipped: true });
        state.chaosRunLog = state.chaosRunLog.slice(-500); renderChaosDiagnostics();
        state.chaosPlanIndex += 1; persistChaosSession(); continue;
      }
      rememberKnownDiscoveryPage(state.chaosQueriedPages, batchPageKey);
      message.textContent = `Suche läuft · ${state.chaosPlanIndex + 1}/${state.chaosPlan.length} · ${batch.tierLabel} · ${batch.source} (Seite ${batch.page || 1}) · ${state.chaosQualified.size}/50 Kandidaten im Prüfworkflow`;
      persistChaosSession();
      const dateModeLabel = $("#discovery-mode").value === "new-content" ? "Neuer Content für Night-TV · unabhängig vom Uploadalter" : `Neue Uploads · ${$("#upload-window").selectedOptions[0]?.textContent || "30 Tage"}`;
      const batchDiagnostic = { topic: batch.topic, query: batch.query, source: batch.source, page: batch.page || 1, tier: batch.tier, tierLabel: batch.tierLabel, dateMode: dateModeLabel, received: 0, apiPages: 0, qualifiedBeforeDate: 0, relevant: 0, staged: 0, rejectedIrrelevant: 0, clusterCap: 0, regionCap: 0, unknownDate: 0, unknownDuration: 0, outsideDuration: 0, unsafeMetadata: 0, unsupportedFormat: 0, missingLicenseSignal: 0, duplicate: 0, error: "" };
      try {
        const result = await requestDiscovery(batch.query, ["internet-archive", "opensource-movies", "fedflix", "prelinger", "blender-open-movies", "nasa", "ccc-media"].includes(batch.source) ? 10 : 25, ["commons", "commons-cc"].includes(batch.source) ? 4 : 1, batch.source, batch.videoType, batch.page || 1, false);
        batchDiagnostic.received = Number(result.funnel?.raw ?? result.found ?? result.results.length);
        batchDiagnostic.apiPages = Number(result.funnel?.pages) || 0;
        batchDiagnostic.qualifiedBeforeDate = Number(result.funnel?.runtimeAndFormatQualified ?? result.funnel?.durationFormatQualified) || 0;
        batchDiagnostic.dateFiltered = Number(result.dateFilteredCount) || 0;
        batchDiagnostic.unknownDate = Number(result.unknownDateCount) || 0;
        const stageable = [];
        for (const item of result.results) {
          const id = String(item.pageId);
          item.discoveryTopic = batch.topic;
          if (item.alreadyAdded || isKnownDiscoveryPage(state.chaosPages, id, item.sha1 || "")) { state.chaosStats.duplicate += 1; batchDiagnostic.duplicate += 1; continue; }
          rememberKnownDiscoveryPage(state.chaosPages, id, item.sha1 || "");
          if (item.provider === "nasa" && !item.directMediaUrl) { state.discoveryResults.push({ ...item, searchSessionId: state.searchSessionId }); state.chaosStats.unknown += 1; batchDiagnostic.unknownDuration += 1; continue; }
          if (item.discoveryOnly && item.provider !== "nasa") { state.discoveryResults.push({ ...item, searchSessionId: state.searchSessionId }); state.chaosStats.unknown += 1; batchDiagnostic.unknownDuration += 1; continue; }
          if (item.contentSafety?.state === "exclude") { state.chaosStats.excluded += 1; batchDiagnostic.unsafeMetadata += 1; continue; }
          if (item.durationSeconds == null && item.provider !== "nasa") { state.chaosStats.unknown += 1; batchDiagnostic.unknownDuration += 1; continue; }
          if (item.provider !== "nasa" && item.durationSeconds != null && (item.durationSeconds < durationWindow.minSeconds || item.durationSeconds > durationWindow.maxSeconds)) { state.chaosStats.outside += 1; batchDiagnostic.outsideDuration += 1; continue; }
          if (!item.technicallyEligible) { state.chaosStats.unsupported += 1; batchDiagnostic.unsupportedFormat += 1; continue; }
          if (!item.rightsSignalEligible) batchDiagnostic.missingLicenseSignal += 1;
          if (!item.rightsSignalEligible) state.chaosStats.noRightsSignal += 1;
          batchDiagnostic.relevant += 1;
          stageable.push(item);
        }
        state.chaosHistory = rememberChaosBatch(state.chaosHistory, batch.topic, result.results.map(item => String(item.pageId)));
        saveDiscoveryHistory();
        // "Lass dich überraschen" is a broad discovery pass. Keep every technically
        // eligible result until the 50-candidate session cap; diversity is applied
        // later when building the playback queue, not by dropping finds here.
        const diversity = selectDiverseDiscoveryResults(stageable, state.discoveryResults, { maxPerCluster: 50, maxPerRegion: 50 });
        batchDiagnostic.clusterCap = diversity.rejected.clusterCap; batchDiagnostic.regionCap = diversity.rejected.regionCap;
        state.chaosStats.clusterCap += diversity.rejected.clusterCap; state.chaosStats.regionCap += diversity.rejected.regionCap;
        stageable.splice(0, stageable.length, ...diversity.selected);
        const fresh = new Map(state.discoveryResults.map(item => [String(item.pageId), item]));
        for (let start = 0; start < stageable.length; start += 25) {
          const group = stageable.slice(start, start + 25);
          state.discoveryQuery = batch.topic;
          const shortExceptions = durationWindow.includeShort5To20
            ? group.filter(item => Number.isFinite(Number(item.durationSeconds)) && Number(item.durationSeconds) >= 300 && Number(item.durationSeconds) < 1_200).map(item => String(item.pageId))
            : [];
          try {
            const staged = await fetch("/api/discover/stage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pageIds: group.map(item => item.pageId), shortExceptions, query: batch.topic, searchSessionId: state.searchSessionId }) });
            const stagedResult = await staged.json();
            if (!staged.ok) throw new Error(stagedResult.error || "Videos konnten nicht unter „Gefundene Videos“ übernommen werden.");
            const savedIds = new Set(stagedResult.results.filter(item => item.id).map(item => String(item.pageId)));
            for (const item of group) if (savedIds.has(String(item.pageId))) {
              state.chaosQualified.add(String(item.pageId)); state.chaosStats.staged += 1;
              batchDiagnostic.staged += 1;
              fresh.set(String(item.pageId), { ...item, discoveryTopic: batch.topic, alreadyAdded: true });
            }
          } catch (error) {
            state.chaosStats.failures += 1;
            state.chaosLastError = error.message;
            message.classList.add("error"); message.textContent = `Videosübernahme für „${batch.topic}“ fehlgeschlagen: ${error.message}. Die übrigen Themenläufe werden fortgesetzt.`;
          }
        }
        state.discoveryResults = [...fresh.values()].map(item => ({ ...item, searchSessionId: state.searchSessionId })); renderDiscoveryResults();
        if (stageable.length) {
          const reviewJump = $("#review-bin-link"); reviewJump.hidden = false; reviewJump.textContent = `Zu den gefundenen Videos · ${state.chaosStats.staged} Funde`;
          await loadCatalog();
        }
      } catch (error) {
        state.chaosStats.failures += 1;
        state.chaosLastError = error.message;
        batchDiagnostic.error = error.message;
        message.classList.add("error");
        message.textContent = `Lauf ${state.chaosPlanIndex + 1} fehlgeschlagen (${batch.topic} · ${batch.source}): ${error.message}. Die nächste Quelle/Thema-Kombination wird versucht.`;
      }
      state.chaosRunLog.push(batchDiagnostic);
      state.chaosRunLog = state.chaosRunLog.slice(-500);
      renderChaosDiagnostics();
      state.chaosBatches += 1; state.chaosPlanIndex += 1;
      persistChaosSession();
      if (state.chaosQualified.size >= 50 && allSourcesSampled()) break;
    }
    const done = state.chaosPlanIndex >= state.chaosPlan.length || state.chaosQualified.size >= 50;
    const windowShortLabel = durationWindow.includeShort5To20 ? "5–150 Min." : "20–150 Min.";
    const summary = `${state.chaosQualified.size}/50 Kandidaten im Prüfworkflow · ${state.chaosStats.staged} übernommen · ${state.chaosStats.clusterCap} wegen Themenlimit und ${state.chaosStats.regionCap} wegen Regionslimit zurückgestellt · ${state.chaosStats.unknown} ohne verlässliche Laufzeit/Discovery-only · ${state.chaosStats.outside} außerhalb ${windowShortLabel} · ${state.chaosStats.noRightsSignal} ohne Lizenzsignal · ${state.chaosStats.unsupported} technisch ungeeignet · ${state.chaosStats.excluded} Inhaltsfilter-Ausschlüsse · ${state.chaosStats.duplicate} bekannte Treffer · ${state.chaosStats.failures} Suchfehler.`;
    const queriedRuns = state.chaosRunLog.filter(row => !row.skipped).length;
    const skippedRuns = state.chaosRunLog.filter(row => row.skipped).length;
    const diagnostic = `Suchläufe: ${queriedRuns} abgefragt, ${skippedRuns} nach ausreichenden Treffern übersprungen (von ${state.chaosPlan.length}); Themenwahl automatisch; Quellen: ${[...new Set(state.chaosRunLog.map(row => row.source))].join(", ") || "keine"}.`;
    message.classList.remove("error");
    const errorDetail = state.chaosLastError ? ` Letzter Fehler: ${state.chaosLastError}` : "";
    message.textContent = done ? `Alle ${state.chaosBatches} Suchläufe abgeschlossen. ${$("#discovery-mode").value === "new-content" ? "Suchmodus: Neuer Content für Night-TV, unabhängig vom Uploadalter." : `Upload-Zeitraum: ${$("#upload-window").selectedOptions[0]?.textContent || "30 Tage"}.`} ${diagnostic} ${summary}${errorDetail}${state.chaosStats.staged === 0 && $("#discovery-mode").value === "recent" && $("#upload-window").value !== "all" ? " Keine neuen Kandidaten im gewählten Zeitraum. Du kannst ausdrücklich alle Uploads durchsuchen." : ""}` : state.chaosPaused
      ? `Suche pausiert · ${state.chaosPlanIndex}/${state.chaosPlan.length} Suchstufen. ${diagnostic} ${summary}${errorDetail} Du kannst fortsetzen oder eine Neue Suche starten.`
      : `Runde abgeschlossen · ${state.chaosPlanIndex}/${state.chaosPlan.length} Suchstufen. ${diagnostic} ${summary}${errorDetail} Fortsetzung folgt mit dem gespeicherten Stand.`;
    resume.hidden = done || !state.chaosPaused; $("#chaos-pause").hidden = done || state.chaosPaused; $("#chaos-new-session").hidden = !done && !state.chaosPaused; button.disabled = done; button.hidden = state.chaosActive;
    $("#chaos-all-uploads").hidden = !done || state.chaosStats.staged > 0 || $("#upload-window").value === "all" || $("#discovery-mode").value === "new-content";
    renderDiscoveryFilterStats(state.chaosStats, durationWindow);
    persistChaosSession();
  } catch (error) { message.textContent = `Suche abgebrochen: ${error.message}. Der gespeicherte Fortschritt bleibt erhalten.`; message.classList.add("error"); resume.hidden = false; $("#chaos-pause").hidden = true; $("#chaos-new-session").hidden = false; button.hidden = true; }
  finally {
    button.disabled = state.chaosPlanIndex >= state.chaosPlan.length || state.chaosQualified.size >= 50;
    document.querySelectorAll("#discovery-form input, #discovery-form select, #discovery-form button").forEach(control => { control.disabled = false; });
    resume.disabled = false;
  }
}
$("#chaos-continue").addEventListener("click", () => { state.chaosPaused = false; persistChaosSession(); runChaosBatch(); });
$("#chaos-pause").addEventListener("click", () => {
  state.chaosPaused = true; persistChaosSession();
  $("#chaos-pause").disabled = true; $("#chaos-pause").textContent = "Pausiert nach aktuellem Suchlauf …";
  $("#chaos-progress").textContent = "Die laufende Themen-/Quellensuche und gefundene Videos werden noch abgeschlossen, danach pausiert Chaos-Discovery.";
});
$("#chaos-new-session").addEventListener("click", () => {
  archiveChaosRun(state.chaosPaused ? "paused-and-replaced" : "completed-and-replaced");
  state.searchSessionId = crypto.randomUUID();
  state.chaosActive = false; state.chaosPaused = false; state.chaosPlan = []; state.chaosPlanIndex = 0; state.chaosPages = new Set(); state.chaosQualified.clear(); state.chaosStats = { unknown: 0, outside: 0, excluded: 0, noRightsSignal: 0, unsupported: 0, duplicate: 0, failures: 0, staged: 0, irrelevant: 0, clusterCap: 0, regionCap: 0 }; state.chaosLastError = ""; state.chaosBatches = 0; state.chaosRunId = crypto.randomUUID(); state.chaosRunLog = []; state.discoverySelected.clear(); state.discoveryResults = [];
  persistChaosSession();
  $("#chaos-new-session").hidden = true; $("#chaos-continue").hidden = true; $("#chaos-button").hidden = false; $("#chaos-button").disabled = false; $("#chaos-pause").disabled = false; $("#chaos-pause").textContent = "Suche pausieren"; renderChaosDiagnostics(); renderDiscoveryResults(); runChaosBatch();
});
$("#chaos-all-uploads").addEventListener("click", () => {
  $("#upload-window").value = "all";
  archiveChaosRun("explicit-all-uploads-fallback");
  state.searchSessionId = crypto.randomUUID(); state.chaosActive = false; state.chaosPaused = false; state.chaosPlan = []; state.chaosPlanIndex = 0;
  state.chaosPages = new Set(); state.chaosQualified.clear(); state.chaosStats = { unknown: 0, outside: 0, excluded: 0, noRightsSignal: 0, unsupported: 0, duplicate: 0, failures: 0, staged: 0, irrelevant: 0, clusterCap: 0, regionCap: 0 };
  state.chaosLastError = ""; state.chaosBatches = 0; state.chaosRunId = crypto.randomUUID(); state.chaosRunLog = []; state.discoverySelected.clear(); state.discoveryResults = [];
  $("#chaos-all-uploads").hidden = true; $("#chaos-new-session").hidden = true; $("#chaos-button").hidden = false; $("#chaos-button").disabled = false;
  renderChaosDiagnostics(); renderDiscoveryResults(); persistChaosSession(); runChaosBatch();
});
$("#review-bin-link").addEventListener("click", () => { const bin = $("#review-bin"); bin.scrollIntoView({ behavior: "smooth", block: "start" }); });
document.querySelectorAll(".suggestion-chip").forEach(button => button.addEventListener("click", () => {
  $("#discovery-query").value = button.dataset.query || "";
  $("#discovery-query").focus();
}));
setInterval(() => {
  if (state.current && !player.paused) $("#elapsed").textContent = formatDuration(player.currentTime || 0);
}, 1000);
async function initialize() {
  const sectionStateKey = "night-tv-main-sections-v1";
  let savedSectionState = {};
  try { savedSectionState = JSON.parse(localStorage.getItem(sectionStateKey) || "{}"); } catch {}
  document.querySelectorAll(".main-section[data-section-id]").forEach(section => {
    if (typeof savedSectionState[section.dataset.sectionId] === "boolean") section.open = savedSectionState[section.dataset.sectionId];
    section.addEventListener("toggle", () => {
      const current = Object.fromEntries([...document.querySelectorAll(".main-section[data-section-id]")].map(entry => [entry.dataset.sectionId, entry.open]));
      localStorage.setItem(sectionStateKey, JSON.stringify(current));
    });
  });
  renderChaosTopicCatalog();
  updateDurationWindowStatus();
  $("#include-short-window")?.addEventListener("change", () => {
    updateDurationWindowStatus();
    renderDiscoveryResults();
    renderDiscoveryFilterStats();
  });
  $("#review-sort-by-ranking")?.addEventListener("change", event => {
    state.reviewSortByRanking = Boolean(event.target.checked);
    reviewPage = 0;
    renderCandidates();
  });
  renderChaosDiagnostics();
  renderDiscoveryFilterStats();
  renderChaosArchive();
  try {
    const response = await fetch("/api/discovery-sources", { cache: "no-store" });
    const discovery = await response.json();
    if (!response.ok) throw new Error(discovery.error || "Quellenstatus konnte nicht geladen werden.");
    state.additionalAdapters = Array.isArray(discovery.additionalAdapters) ? discovery.additionalAdapters : [];
    const extraEnabled = state.additionalAdapters.filter(a => a.enabled).map(a => a.provider);
    ACTIVE_DISCOVERY_SOURCES = [...new Set([...discovery.sources.map(source => source.provider), ...extraEnabled])];
    const europeanaAdapter = state.additionalAdapters.find(a => a.provider === "europeana");
    const europeanaBox = document.querySelector('.discovery-source[value="europeana"]');
    if (europeanaBox && europeanaAdapter && !europeanaAdapter.enabled) {
      europeanaBox.disabled = true;
      europeanaBox.checked = false;
      europeanaBox.parentElement.title = europeanaAdapter.note || "EUROPEANA_API_KEY nicht konfiguriert";
    }
    const openImgAdapter = state.additionalAdapters.find(a => a.provider === "open-images");
    if (openImgAdapter && $("#open-images-status")) {
      $("#open-images-status").textContent = `${openImgAdapter.name} · ${openImgAdapter.statusLabel || "vorbereitet (deaktiviert)"}`;
    }
    const names = discovery.sources.map(source => source.provider === "nasa" ? `${source.name} (MP4 & Rechteprüfung je Asset)` : source.discoveryOnly ? `${source.name} (Discovery-only, Ausstrahlung gesperrt)` : source.provider === "ccc-media" ? `${source.name} (Lizenz je Video nachweisen)` : source.provider === "peertube" ? `${source.name} (CC-Adapter, Rechte einzeln prüfen)` : source.name).join(" · ") || "keine";
    $("#discovery-source-status").textContent = `${discovery.verifiedSourceCount} funktionale Suchadapter im Night-TV-Prüfworkflow: ${names}. ${discovery.cataloguedLeads} weitere Katalogeinträge sind ungeprüfte Leads.`;
  } catch (error) { $("#discovery-source-status").textContent = `Quellenstatus nicht verfügbar: ${error.message}.` ; }
  if (state.chaosActive && (state.chaosPlanIndex >= state.chaosPlan.length || state.chaosQualified.size >= 50)) {
    archiveChaosRun("completed-and-restarted");
    state.chaosActive = false; state.chaosPaused = false; state.chaosPlan = []; state.chaosPlanIndex = 0;
    state.chaosPages = new Set(); state.chaosQualified.clear(); state.chaosRunLog = [];
    state.chaosStats = { unknown: 0, outside: 0, excluded: 0, noRightsSignal: 0, unsupported: 0, duplicate: 0, failures: 0, staged: 0, irrelevant: 0, clusterCap: 0, regionCap: 0 };
    persistChaosSession();
    $("#chaos-button").hidden = false; $("#chaos-button").disabled = false;
    $("#chaos-continue").hidden = true; $("#chaos-pause").hidden = true; $("#chaos-new-session").hidden = true;
    $("#chaos-progress").textContent = "Bereit für einen neuen Suchlauf durch alle aktiven Quellen.";
  }
  if (state.chaosActive) {
    $("#chaos-button").hidden = true;
    $("#chaos-continue").hidden = state.chaosPlanIndex >= state.chaosPlan.length || state.chaosQualified.size >= 50;
    $("#chaos-pause").hidden = true;
    $("#chaos-new-session").hidden = false;
    $("#chaos-progress").textContent = `Gespeicherter Stand wiederhergestellt · ${state.chaosPlanIndex}/${state.chaosPlan.length} Suchläufe · ${state.chaosQualified.size}/50 technisch passende Videos · bisher ${[...new Set(state.chaosRunLog.map(row => row.source))].join(", ") || "keine Quelle"}.`;
    if (state.chaosStats.staged > 0) { $("#review-bin-link").hidden = false; $("#review-bin-link").textContent = `Zu den gefundenen Videos · ${state.chaosStats.staged} Funde`; }
  }
  try {
    const response = await fetch("/api/playback", { cache: "no-store" });
    const playback = await response.json();
    if (!response.ok) throw new Error(playback.error || "Status konnte nicht geladen werden.");
    state.sessionId = playback.sessionId || "";
    state.restoredPlayback = playback;
    state.status = playback.status; state.error = playback.error || ""; renderPlaybackState();
    await loadCatalog(); renderQueue();
  } catch (error) {
    state.status = "error"; state.error = error.message; renderPlaybackState();
    $("#discovery-message").textContent = "Der lokale Server ist nicht erreichbar."; $("#discovery-message").classList.add("error");
  }
  setupNavigation();
  await Promise.all([loadWatchlist(), loadHistory(), loadSourceTuv(), loadNightSchedule(), loadChatPoll()]);
}

function setupNavigation() {
  const buttons = document.querySelectorAll(".v2-nav-btn[data-jump-section]");
  buttons.forEach(button => {
    button.addEventListener("click", () => {
      buttons.forEach(btn => btn.classList.remove("is-active"));
      button.classList.add("is-active");
      const targetKey = button.dataset.jumpSection;
      if (targetKey === "surprise") {
        const discover = document.querySelector('.main-section[data-section-id="discover"]');
        if (discover) discover.open = true;
        $("#chaos-title")?.scrollIntoView({ behavior: "smooth", block: "start" });
        $("#chaos-button")?.focus();
        return;
      }
      const section = document.querySelector(`.main-section[data-section-id="${targetKey}"]`);
      if (section) {
        section.open = true;
        section.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  });
}

async function loadWatchlist() {
  try {
    const response = await fetch("/api/watchlist", { cache: "no-store" });
    if (!response.ok) throw new Error("Merkliste nicht ladbar");
    const payload = await response.json();
    state.watchlist = Array.isArray(payload.items) ? payload.items : [];
    saveWatchlistBackup(state.watchlist);
  } catch {
    state.watchlist = loadWatchlistBackup();
  }
  state.watchlistKeys = new Set(state.watchlist.map(entry => entry.itemKey));
  updateAllStarButtons();
  renderWatchlist();
}

function renderWatchlist() {
  const root = $("#watchlist-list");
  const countEl = $("#watchlist-count");
  if (!root || !countEl) return;
  countEl.textContent = `${state.watchlist.length} gemerkt`;
  root.replaceChildren();
  if (!state.watchlist.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "Noch keine Fundstücke gemerkt. Tippe bei einem Video auf „☆ Merken“.";
    root.append(empty);
    return;
  }
  for (const entry of state.watchlist) {
    const card = document.createElement("article");
    card.className = "watchlist-card";
    const head = document.createElement("div");
    head.className = "watchlist-card-head";
    if (entry.thumbnailUrl) {
      const thumb = document.createElement("img");
      thumb.className = "watchlist-thumb";
      thumb.src = entry.thumbnailUrl;
      thumb.alt = `Vorschaubild: ${entry.title}`;
      thumb.loading = "lazy";
      head.append(thumb);
    }
    const copy = document.createElement("div");
    copy.className = "watchlist-card-copy";
    const title = entry.pageUrl ? document.createElement("a") : document.createElement("strong");
    if (entry.pageUrl) {
      title.href = entry.pageUrl;
      title.target = "_blank";
      title.rel = "noopener noreferrer";
    }
    title.textContent = entry.title;
    const meta = document.createElement("small");
    meta.className = "muted";
    const savedAtLabel = entry.savedAt ? new Date(entry.savedAt).toLocaleString("de-DE") : "unbekannt";
    meta.textContent = [
      `Quelle: ${entry.source || "Unbekannt"}`,
      `Länge: ${formatDuration(entry.durationSeconds)}`,
      entry.publishedAt ? `Datum: ${entry.publishedAt}` : "Datum unbekannt",
      `Lizenz: ${entry.licenseName || "Nicht angegeben"}`,
      `Gemerkt: ${savedAtLabel}`
    ].join(" · ");
    copy.append(title, meta);
    if (entry.licenseUrl) {
      const lic = document.createElement("a");
      lic.href = entry.licenseUrl;
      lic.target = "_blank";
      lic.rel = "noopener noreferrer";
      lic.textContent = "Lizenzhinweis öffnen";
      copy.append(lic);
    }
    head.append(copy);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "button button-quiet star-button";
    remove.setAttribute("aria-pressed", "true");
    remove.textContent = "★ Aus Merkliste entfernen";
    remove.addEventListener("click", async () => {
      remove.disabled = true;
      try {
        const res = await fetch("/api/watchlist/toggle", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ item: entry })
        });
        const payload = await res.json();
        if (res.ok) {
          state.watchlist = Array.isArray(payload.items) ? payload.items : [];
          state.watchlistKeys = new Set(state.watchlist.map(item => item.itemKey));
          saveWatchlistBackup(state.watchlist);
          updateAllStarButtons();
          renderWatchlist();
        }
      } finally {
        remove.disabled = false;
      }
    });
    card.append(head, remove);
    root.append(card);
  }
}

async function loadHistory(kind = state.historyKind) {
  state.historyKind = kind || "all";
  try {
    const response = await fetch(`/api/history?kind=${encodeURIComponent(state.historyKind)}`, { cache: "no-store" });
    if (!response.ok) return;
    const payload = await response.json();
    state.historyEntries = Array.isArray(payload.entries) ? payload.entries : [];
    state.historyCounts = payload.counts || state.historyCounts;
    renderHistory();
  } catch {}
}

function renderHistory() {
  const root = $("#history-list");
  const countEl = $("#history-count");
  if (!root || !countEl) return;
  const counts = state.historyCounts || {};
  countEl.textContent = `${counts.all || 0} Einträge`;
  const labels = {
    all: `Alle (${counts.all || 0})`,
    played: `Abgespielt (${counts.played || 0})`,
    discovered: `Gefunden (${counts.discovered || 0})`,
    saved: `Gespeichert (${counts.saved || 0})`,
    skipped: `Übersprungen (${counts.skipped || 0})`
  };
  document.querySelectorAll(".history-tab[data-history-kind]").forEach(tab => {
    const kind = tab.dataset.historyKind;
    tab.textContent = labels[kind] || kind;
    tab.classList.toggle("is-active", kind === state.historyKind);
  });
  root.replaceChildren();
  if (!state.historyEntries.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "Für diesen Filter liegen noch keine Verlaufseinträge vor.";
    root.append(empty);
    return;
  }
  const kindNames = { played: "Abgespielt", discovered: "Gefunden", saved: "Gespeichert", skipped: "Übersprungen" };
  for (const entry of state.historyEntries) {
    const card = document.createElement("article");
    card.className = "history-card";
    const kindLabel = document.createElement("span");
    kindLabel.className = "history-kind-label";
    kindLabel.textContent = `${kindNames[entry.kind] || entry.kind} · ${entry.timestamp ? new Date(entry.timestamp).toLocaleString("de-DE") : ""}`;
    const title = entry.pageUrl ? document.createElement("a") : document.createElement("strong");
    if (entry.pageUrl) {
      title.href = entry.pageUrl;
      title.target = "_blank";
      title.rel = "noopener noreferrer";
    }
    title.textContent = entry.title;
    const meta = document.createElement("small");
    meta.className = "muted";
    meta.textContent = `${entry.source || "Unbekannte Quelle"} · ${formatDuration(entry.durationSeconds)}${entry.licenseName ? ` · Lizenz: ${entry.licenseName}` : ""}`;
    card.append(kindLabel, title, meta);
    root.append(card);
  }
}

document.querySelectorAll(".history-tab[data-history-kind]").forEach(tab => {
  tab.addEventListener("click", () => loadHistory(tab.dataset.historyKind));
});

async function loadNightProgram() {
  try {
    const response = await fetch("/api/night-program", { cache: "no-store" });
    if (!response.ok) return;
    const payload = await response.json();
    state.nightProgram = payload.program || null;
    state.nightProgramSkipped = Array.isArray(payload.skippedIds) ? payload.skippedIds : [];
    renderNightProgram();
  } catch {}
}

function renderNightProgram() {
  const list = $("#night-program-list");
  const countChip = $("#night-program-count");
  const summaryEl = $("#night-program-summary");
  const categoriesEl = $("#night-program-categories");
  const prepareBtn = $("#night-program-prepare");
  const resetSkipsBtn = $("#night-program-reset-skips");
  if (!list || !countChip || !summaryEl || !categoriesEl) return;

  const program = state.nightProgram;
  const skippedCount = state.nightProgramSkipped?.length || 0;
  if (resetSkipsBtn) resetSkipsBtn.hidden = skippedCount === 0;

  list.replaceChildren();
  if (!program || !program.items?.length) {
    countChip.textContent = "0 Videos · 0 Min.";
    if (prepareBtn) prepareBtn.disabled = true;
    summaryEl.textContent = program?.reviewCandidatesCount
      ? `Noch kein Video rechtlich freigegeben (${program.reviewCandidatesCount} Kandidat(en) warten unter „Gefundene Videos“).`
      : "Noch keine freigegebenen Videos für das Nachtprogramm vorhanden.";
    categoriesEl.textContent = "";
    const li = document.createElement("li");
    li.className = "queue-empty";
    li.textContent = "Sobald Videos in „Gefundene Videos“ vollständig geprüft und freigegeben wurden, stellt das Nachtprogramm hier eine gemischte Reihenfolge zusammen.";
    list.append(li);
    return;
  }

  if (prepareBtn) prepareBtn.disabled = false;
  countChip.textContent = `${program.items.length} Videos · ${program.totalDurationFormatted}`;
  summaryEl.textContent = `Gesamtlaufzeit: ${program.totalDurationFormatted} · Nächstes Video: ${program.nextItem?.title || "–"}${program.preparedNext ? ` · Danach vorbereitet: ${program.preparedNext.title}` : ""}`;
  categoriesEl.textContent = `Kategorien-Mix: ${(program.categorySummary || []).map(c => `${c.category} (${c.count})`).join(" · ")}`;

  for (const item of program.items) {
    const li = document.createElement("li");
    li.className = "night-program-item";
    const top = document.createElement("div");
    top.className = "night-program-item-top";
    const left = document.createElement("div");
    const order = document.createElement("span");
    order.className = "night-program-order";
    order.textContent = `#${item.programOrder} · ${item.programCategory}`;
    const title = document.createElement("strong");
    title.textContent = item.title;
    left.append(order, document.createElement("br"), title);

    const status = document.createElement("span");
    status.className = "approved";
    status.textContent = `${formatRuntimeLabel(item.durationSeconds)} · ${item.unseen ? "Ungesehen" : "Bereits gesehen"}`;
    top.append(left, status);

    const meta = document.createElement("small");
    meta.className = "muted";
    meta.textContent = `${item.source || item.provider}${item.publishedAt ? ` · Datum: ${item.publishedAt}` : ""} · ${item.quality?.shortLabel || "Ampel"}`;

    const actions = document.createElement("div");
    actions.className = "card-action-row";
    const skipBtn = document.createElement("button");
    skipBtn.type = "button";
    skipBtn.className = "button button-quiet";
    skipBtn.textContent = "Überspringen / Entfernen";
    skipBtn.addEventListener("click", async () => {
      skipBtn.disabled = true;
      try {
        const res = await fetch("/api/night-program/skip", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: item.id })
        });
        const payload = await res.json();
        if (res.ok) {
          state.nightProgram = payload.program;
          state.nightProgramSkipped = payload.skippedIds || [];
          renderNightProgram();
          await loadHistory();
        }
      } finally {
        skipBtn.disabled = false;
      }
    });
    actions.append(createStarButton(item), skipBtn);
    li.append(top, meta, actions);
    list.append(li);
  }
}

$("#night-program-refresh")?.addEventListener("click", () => loadNightProgram());
$("#night-program-reset-skips")?.addEventListener("click", async () => {
  const res = await fetch("/api/night-program/skip", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "reset", reset: true })
  });
  if (res.ok) {
    const payload = await res.json();
    state.nightProgram = payload.program;
    state.nightProgramSkipped = payload.skippedIds || [];
    renderNightProgram();
  }
});
$("#night-program-prepare")?.addEventListener("click", async () => {
  const btn = $("#night-program-prepare");
  const summaryEl = $("#night-program-summary");
  if (!btn) return;
  btn.disabled = true;
  try {
    const res = await fetch("/api/night-program/prepare-next", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const payload = await res.json();
    if (!res.ok) throw new Error(payload.error || "Nachtprogramm konnte nicht geladen werden.");
    await loadCatalog();
    if (summaryEl) summaryEl.textContent = `Nachtprogramm in die Playlist geladen (${payload.order?.length || 0} freigegebene Videos). Starte über „Start“ in der Streamsteuerung.`;
  } catch (error) {
    if (summaryEl) summaryEl.textContent = error.message;
  } finally {
    btn.disabled = false;
  }
});

async function loadSourceTuv() {
  try {
    const res = await fetch("/api/source-tuv", { cache: "no-store" });
    if (!res.ok) return;
    state.sourceTuv = await res.json();
    renderSourceTuv();
  } catch {}
}

function renderSourceTuv() {
  const root = $("#source-tuv-list");
  const summaryChip = $("#source-tuv-summary");
  if (!root || !summaryChip) return;
  const sources = state.sourceTuv?.sources || [];
  const workingCount = sources.filter(s => s.status === "working").length;
  const partialCount = sources.filter(s => s.status === "partial").length;
  const failingCount = sources.filter(s => s.status === "failing").length;
  summaryChip.textContent = state.sourceTuv?.updatedAt
    ? `${workingCount} OK · ${partialCount} Teilweise · ${failingCount} Fehler`
    : "Noch nicht geprüft";

  root.replaceChildren();
  const checkLabels = {
    connection: "Verbindung",
    search: "Suche",
    usableResults: "Brauchbare Treffer",
    mediaLinksReachable: "Videolink erreichbar",
    metadataComplete: "Metadaten",
    datesPresent: "Veröffentlichungsdatum",
    licenseInfoPresent: "Lizenzinformationen",
    directPlaybackPossible: "Direktwiedergabe"
  };

  for (const src of sources) {
    const card = document.createElement("article");
    card.className = "tuv-card";
    const head = document.createElement("div");
    head.className = "tuv-card-head";
    const titleWrap = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = src.name;
    const cat = document.createElement("small");
    cat.className = "muted";
    cat.textContent = ` · ${src.category || ""}`;
    titleWrap.append(name, cat);
    const status = document.createElement("span");
    status.className = "tuv-status";
    status.dataset.status = src.status;
    status.textContent = src.statusLabel;
    head.append(titleWrap, status);

    const checklist = document.createElement("ul");
    checklist.className = "tuv-checks";
    for (const [key, label] of Object.entries(checkLabels)) {
      const li = document.createElement("li");
      const val = src.checks?.[key];
      li.dataset.check = val === true ? "true" : val === false ? "false" : "pending";
      li.textContent = `${val === true ? "✓" : val === false ? "✗" : "·"} ${label}`;
      checklist.append(li);
    }

    const meta = document.createElement("small");
    meta.className = "muted";
    meta.textContent = src.checkedAt
      ? `Geprüft: ${new Date(src.checkedAt).toLocaleString("de-DE")} (${src.durationMs || 0} ms)${src.sampleTitle ? ` · Stichprobe: „${src.sampleTitle}“` : ""}`
      : "Noch kein Prüflauf ausgeführt.";

    const notes = document.createElement("small");
    notes.className = "muted";
    notes.textContent = (src.notes || []).join(" · ");

    const testBtn = document.createElement("button");
    testBtn.type = "button";
    testBtn.className = "button button-quiet";
    testBtn.disabled = state.tuvBusy;
    testBtn.textContent = "Quelle einzeln prüfen";
    testBtn.addEventListener("click", () => runTuvCheck(src.id));

    card.append(head, checklist, meta, notes, testBtn);
    root.append(card);
  }
}

async function runTuvCheck(sourceId = "all") {
  const msg = $("#tuv-status-message");
  const allBtn = $("#tuv-check-all");
  state.tuvBusy = true;
  if (allBtn) allBtn.disabled = true;
  renderSourceTuv();
  if (msg) {
    msg.classList.remove("error");
    msg.textContent = sourceId === "all"
      ? "Quellen-TÜV prüft alle Videoquellen nacheinander (bitte kurz warten) …"
      : `Quellen-TÜV prüft ${sourceId} …`;
  }
  try {
    const res = await fetch("/api/source-tuv/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: sourceId, probeMedia: true })
    });
    const payload = await res.json();
    if (!res.ok) throw new Error(payload.error || "Quellen-TÜV fehlgeschlagen.");
    state.sourceTuv = payload;
    if (msg) msg.textContent = sourceId === "all" ? "Alle Quellen wurden geprüft." : `Prüfung für ${sourceId} abgeschlossen.`;
  } catch (error) {
    if (msg) {
      msg.classList.add("error");
      msg.textContent = error.message;
    }
  } finally {
    state.tuvBusy = false;
    if (allBtn) allBtn.disabled = false;
    renderSourceTuv();
  }
}

$("#tuv-check-all")?.addEventListener("click", () => runTuvCheck("all"));

async function loadNightSchedule() {
  try {
    const res = await fetch("/api/discovery-schedule", { cache: "no-store" });
    if (!res.ok) return;
    const payload = await res.json();
    state.nightSchedule = payload.config || payload;
    renderNightSchedule();
  } catch {}
}

function renderNightSchedule() {
  const cfg = state.nightSchedule;
  if (!cfg) return;
  const badge = $("#schedule-badge");
  const enabledEl = $("#schedule-enabled");
  const timeEl = $("#schedule-time");
  const queryEl = $("#schedule-query");
  const shortEl = $("#schedule-short-window");
  const statusEl = $("#schedule-status");
  const statsEl = $("#schedule-stats");
  const hh = String(cfg.hour ?? 3).padStart(2, "0");
  const mm = String(cfg.minute ?? 0).padStart(2, "0");
  const timeStr = `${hh}:${mm}`;
  if (badge) badge.textContent = cfg.enabled ? `Aktiv · ${timeStr}` : "Aus";
  if (enabledEl) enabledEl.checked = cfg.enabled === true;
  if (timeEl) timeEl.value = timeStr;
  if (queryEl && cfg.query) queryEl.value = cfg.query;
  if (shortEl) shortEl.checked = cfg.includeShort5To20 === true;
  const lastRun = Array.isArray(cfg.runs) && cfg.runs.length ? cfg.runs[cfg.runs.length - 1] : null;
  if (statusEl) {
    statusEl.classList.remove("error");
    statusEl.textContent = cfg.lastRunAt
      ? `Letzter Lauf: ${new Date(cfg.lastRunAt).toLocaleString("de-DE")} · ${lastRun ? `${lastRun.stagedCount || 0} Kandidaten übernommen (gesperrt)` : "abgeschlossen"}`
      : cfg.enabled ? `Geplant täglich um ${timeStr} Uhr (nur gesperrte Kandidaten).` : "Hintergrund-Planer ist ausgeschaltet.";
  }
  if (statsEl) {
    const fs = lastRun?.filterStats;
    statsEl.textContent = fs
      ? `Letzte Filterstatistik: ${lastRun?.stagedCount || 0} übernommen (gesperrt), ${lastRun?.skippedDuplicates || fs.duplicate || 0} Dubletten, ${fs.outside || 0} außerhalb Längenfenster, ${fs.unknown || 0} ohne Laufzeit, ${fs.noRightsSignal || 0} ohne Lizenzsignal, ${fs.excluded || 0} ausgeschlossen.`
      : "";
  }
}

$("#schedule-save")?.addEventListener("click", async () => {
  const statusEl = $("#schedule-status");
  try {
    const [hhRaw, mmRaw] = ($("#schedule-time")?.value || "02:30").split(":");
    const res = await fetch("/api/discovery-schedule", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        enabled: $("#schedule-enabled")?.checked === true,
        hour: Number.parseInt(hhRaw, 10) || 0,
        minute: Number.parseInt(mmRaw, 10) || 0,
        query: $("#schedule-query")?.value || "science documentary",
        includeShort5To20: $("#schedule-short-window")?.checked === true
      })
    });
    const payload = await res.json();
    if (!res.ok) throw new Error(payload.error || "Plan konnte nicht gespeichert werden.");
    state.nightSchedule = payload.config || payload;
    renderNightSchedule();
  } catch (error) {
    if (statusEl) { statusEl.classList.add("error"); statusEl.textContent = error.message; }
  }
});

$("#schedule-run-now")?.addEventListener("click", async () => {
  const btn = $("#schedule-run-now");
  const statusEl = $("#schedule-status");
  if (btn) btn.disabled = true;
  if (statusEl) { statusEl.classList.remove("error"); statusEl.textContent = "Nächtliche Hintergrund-Suche wird einmalig ausgeführt …"; }
  try {
    const res = await fetch("/api/discovery-schedule/run-now", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const payload = await res.json();
    if (!res.ok) throw new Error(payload.error || "Lauf fehlgeschlagen.");
    state.nightSchedule = payload.config || payload.status || state.nightSchedule;
    renderNightSchedule();
    await loadCatalog();
  } catch (error) {
    if (statusEl) { statusEl.classList.add("error"); statusEl.textContent = error.message; }
  } finally {
    if (btn) btn.disabled = false;
  }
});

async function loadChatPoll() {
  try {
    const res = await fetch("/api/chat-poll", { cache: "no-store" });
    if (!res.ok) return;
    state.chatPoll = await res.json();
    renderChatPoll();
    syncChatPollPolling();
  } catch {}
}

function syncChatPollPolling() {
  clearInterval(state.chatPollTimer);
  if (state.chatPoll?.enabled) {
    state.chatPollTimer = setInterval(async () => {
      if (document.hidden) return;
      try {
        const res = await fetch("/api/chat-poll", { cache: "no-store" });
        if (res.ok) {
          state.chatPoll = await res.json();
          renderChatPoll();
        }
      } catch {}
    }, 4000);
  }
}

function renderChatPoll() {
  const poll = state.chatPoll;
  if (!poll) return;
  const badge = $("#poll-badge");
  const statusEl = $("#poll-status");
  const startBtn = $("#poll-start");
  const stopBtn = $("#poll-stop");
  const applyBtn = $("#poll-apply");
  const talliesRoot = $("#poll-tallies");
  if (badge) badge.textContent = poll.enabled ? `Aktiv · ${poll.totalVotes || 0} Stimmen` : "Aus";
  if (startBtn) startBtn.disabled = poll.enabled === true;
  if (stopBtn) stopBtn.disabled = poll.enabled !== true;
  if (applyBtn) applyBtn.disabled = !(poll.topics?.length);
  if ($("#poll-twitch-channel") && poll.twitchChannel && !$("#poll-twitch-channel").value) {
    $("#poll-twitch-channel").value = poll.twitchChannel;
  }
  if (statusEl) {
    statusEl.classList.toggle("error", Boolean(poll.lastError));
    statusEl.textContent = poll.lastError
      ? `Twitch-Hinweis: ${poll.lastError}`
      : poll.enabled
        ? `Abstimmung läuft${poll.connected ? ` (Twitch IRC #${poll.twitchChannel} verbunden, read-only)` : poll.twitchChannel ? ` (lokal bereit für #${poll.twitchChannel})` : " (lokaler Modus ohne IRC)"}. Gewinner aktuell: ${poll.winnerTopic || "–"}`
        : "Abstimmung ist ausgeschaltet (Kick vorbereitet/inaktiv).";
  }
  if (!talliesRoot) return;
  talliesRoot.replaceChildren();
  const total = Math.max(1, Number(poll.totalVotes || 0));
  for (const topic of poll.topics || []) {
    const row = document.createElement("div"); row.className = "poll-topic-row";
    const head = document.createElement("div"); head.className = "poll-topic-head";
    const title = document.createElement("strong"); title.textContent = `!vote ${topic.index} · ${topic.label}`;
    const count = document.createElement("span"); count.className = "muted"; count.textContent = `${topic.votes || 0} Stimmen`;
    if (poll.enabled) {
      const voteBtn = document.createElement("button");
      voteBtn.type = "button";
      voteBtn.className = "button button-quiet";
      voteBtn.textContent = `+1 (${topic.index})`;
      voteBtn.addEventListener("click", async () => {
        voteBtn.disabled = true;
        try {
          const r = await fetch("/api/chat-poll/vote", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ choice: topic.index, user: `local-ui-${Date.now()}-${Math.random()}` })
          });
          if (r.ok) {
            const voteRes = await r.json();
            state.chatPoll = voteRes.status || voteRes;
            renderChatPoll();
          }
        } finally { voteBtn.disabled = false; }
      });
      head.append(title, count, voteBtn);
    } else {
      head.append(title, count);
    }
    const bar = document.createElement("div"); bar.className = "poll-bar";
    const fill = document.createElement("div"); fill.className = "poll-bar-fill";
    fill.style.width = `${Math.round(((topic.votes || 0) / total) * 100)}%`;
    bar.append(fill);
    row.append(head, bar);
    talliesRoot.append(row);
  }
}

$("#poll-start")?.addEventListener("click", async () => {
  const statusEl = $("#poll-status");
  try {
    const topics = [
      $("#poll-topic-1")?.value.trim() || "Wissenschaft",
      $("#poll-topic-2")?.value.trim() || "Archivfilm",
      $("#poll-topic-3")?.value.trim() || "Musik & Kunst"
    ];
    const res = await fetch("/api/chat-poll/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        twitchChannel: ($("#poll-twitch-channel")?.value || "").trim(),
        connectIrc: $("#poll-connect-irc")?.checked === true,
        topics
      })
    });
    const payload = await res.json();
    if (!res.ok) throw new Error(payload.error || "Abstimmung konnte nicht gestartet werden.");
    state.chatPoll = payload;
    renderChatPoll();
    syncChatPollPolling();
  } catch (error) {
    if (statusEl) { statusEl.classList.add("error"); statusEl.textContent = error.message; }
  }
});

$("#poll-stop")?.addEventListener("click", async () => {
  try {
    const res = await fetch("/api/chat-poll/stop", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    if (res.ok) {
      state.chatPoll = await res.json();
      renderChatPoll();
      syncChatPollPolling();
    }
  } catch {}
});

$("#poll-apply")?.addEventListener("click", async () => {
  const statusEl = $("#poll-status");
  try {
    const res = await fetch("/api/chat-poll/apply-queue", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const payload = await res.json();
    if (!res.ok) throw new Error(payload.error || "Sieger-Thema konnte nicht angewendet werden.");
    if (payload.winnerTopic && $("#discovery-query")) {
      $("#discovery-query").value = payload.winnerTopic;
    }
    if (payload.status) state.chatPoll = payload.status;
    renderChatPoll();
    if (statusEl) {
      statusEl.classList.remove("error");
      statusEl.textContent = `Sieger „${payload.winnerTopic || "–"}“ für nächste Suche vorgemerkt und auf ${payload.order?.length || 0} bereits freigegebene Sendelisten-Clips angewendet.`;
    }
    await loadCatalog();
  } catch (error) {
    if (statusEl) { statusEl.classList.add("error"); statusEl.textContent = error.message; }
  }
});

initialize();


