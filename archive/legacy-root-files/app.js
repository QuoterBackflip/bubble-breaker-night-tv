import { buildQueue, decideVote, isSafeCommonsMediaUrl, isSafeInternetArchiveMediaUrl } from "/stream-logic.mjs";
import { buildChaosBatchPlan, filterCurrentSearchResults, filterUnmanagedDiscoveryResults, normalizeChaosSession, normalizeDiscoveryHistory, selectDiverseDiscoveryResults } from "/discovery-state.mjs";
import { paginateReviewCandidates } from "/review-performance.mjs";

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
const state = { catalog: [], queue: [], current: null, sessionId: "", triedPlaybackSources: new Set(), status: "stopped", error: "", temporarilyFailed: new Set(), votes: { skip: 0, keep: 0 }, minimumVotes: 3, voteTimer: null, ticker: null, startedAt: 0, discoveryResults: [], discoveryQuery: "", searchSessionId: restoredChaos?.searchSessionId || crypto.randomUUID(), discoverySelected: new Set(), chaosActive: restoredChaos?.active === true, chaosPaused: restoredChaos?.paused === true, chaosPlan: restoredChaos?.plan || [], chaosPlanIndex: restoredChaos?.index || 0, chaosPages: new Set(restoredChaos?.pageIds || []), chaosQualified: new Set(restoredChaos?.qualifiedIds || []), chaosStats: restoredChaos?.stats || { unknown: 0, outside: 0, excluded: 0, noRightsSignal: 0, unsupported: 0, duplicate: 0, failures: 0, staged: 0, irrelevant: 0, clusterCap: 0, regionCap: 0 }, chaosLastError: restoredChaos?.lastError || "", chaosBatches: restoredChaos?.batches || 0, chaosRunId: restoredChaos?.runId || crypto.randomUUID(), chaosRunLog: restoredChaos?.runLog || [], chaosHistory: loadDiscoveryHistory() };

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

function renderChaosDiagnostics() {
  const list = $("#chaos-run-log");
  if (!list) return;
  list.replaceChildren();
  if (!state.chaosRunLog.length) {
    const item = document.createElement("li"); item.textContent = "In diesem Suchlauf wurden noch keine Themen oder Quellen abgefragt."; list.append(item); return;
  }
  for (const row of state.chaosRunLog) {
    const item = document.createElement("li");
    const sourceName = row.source === "commons" ? "Wikimedia Commons" : row.source === "nasa" ? "NASA · Asset-Rechteprüfung" : row.source === "ccc-media" ? "CCC media.ccc.de" : "Internet Archive";
    item.textContent = row.skipped
      ? `${sourceName} · Stufe ${row.tier}: ${row.tierLabel || row.topic} · übersprungen; vorherige Stufe lieferte ${row.relevant} verwertbare Treffer`
      : `${sourceName} · Stufe ${row.tier}: ${row.tierLabel || row.topic} · „${row.query}“, Seite ${row.page || 1} · ${row.received} API-Treffer, ${row.dateFiltered} außerhalb „${row.dateMode || "Zeitraum"}" (davon ${row.unknownDate} ohne Upload-Datum), ${row.unknownDuration} ohne Laufzeit, ${row.outsideDuration} außerhalb 20–150 Min., ${row.unsupportedFormat} Format/URL ungeeignet, ${row.missingLicenseSignal} ohne Lizenzsignal, ${row.unsafeMetadata} Safety-Ausschlüsse, ${row.duplicate} bekannte oder wiederholte IDs, ${row.relevant} prüfbar, ${row.staged} neu übernommen${row.clusterCap || row.regionCap ? `, ${row.clusterCap} Themenlimit, ${row.regionCap} Regionslimit` : ""}${row.error ? ` · Fehler: ${row.error}` : ""}`;
    list.append(item);
  }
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
  const persistedQueue = state.catalog.filter(item => item.workflowArea === "send-list" && item.playable);
  const queuedIds = new Set([...state.queue.map(item => item.id), state.current?.id].filter(Boolean));
  state.queue.push(...persistedQueue.filter(item => !queuedIds.has(item.id)));
  renderLibrary();
  updateCandidateCounts();
  renderCandidates();
  renderQueue();
  if (["playing", "waiting"].includes(state.status)) {
    refillQueue();
    if (!state.current && state.queue.length) playNext();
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
    const hasDirectNasaMedia = item.provider !== "nasa" || Boolean(item.directMediaUrl);
    const label = document.createElement("label"); label.className = "discovery-select";
    const checkbox = hasDirectNasaMedia ? document.createElement("input") : null;
    if (checkbox) { checkbox.type = "checkbox"; checkbox.className = "discovery-select-item"; checkbox.value = String(item.pageId); checkbox.checked = state.discoverySelected.has(String(item.pageId)); }
    const title = document.createElement("a"); title.href = item.pageUrl; title.target = "_blank"; title.rel = "noopener noreferrer"; title.textContent = item.title;
    if (checkbox) label.append(checkbox);
    label.append(title); card.append(label);
    let shortException = null;
    if (item.durationState === "short" && !state.chaosActive) {
      const exceptionLabel = document.createElement("label"); exceptionLabel.className = "check-row short-exception-row";
      shortException = document.createElement("input"); shortException.type = "checkbox"; shortException.className = "short-exception"; shortException.value = String(item.pageId);
      exceptionLabel.append(shortException, document.createTextNode("Kurzvideo ausnahmsweise übernehmen (unter 20 Minuten)")); card.append(exceptionLabel);
    }
    const refreshEligibility = () => {
      const ineligibleDuration = item.provider !== "nasa" && (["unknown", "long"].includes(item.durationState) || (item.durationState === "short" && (!shortException?.checked || state.chaosActive)));
      if (checkbox) checkbox.disabled = item.discoveryOnly === true || item.contentSafety?.state === "exclude" || (state.chaosActive && item.provider !== "nasa" && !item.durationFits) || ineligibleDuration;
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
      `Sprache: ${item.language || "Nicht angegeben"}`, `Quelle: ${item.provider === "internet-archive" ? "Internet Archive" : item.provider === "nasa" ? "NASA Image and Video Library" : item.provider === "ccc-media" ? "CCC media.ccc.de" : "Wikimedia Commons"} · ${item.pageId}`,
      `Videoart: ${{ documentary: "Dokumentation", film: "Film", "music-video": "Musikvideo", reportage: "Reportage", lecture: "Vortrag", animation: "Animation", "live-recording": "Live-Mitschnitt", other: "Sonstiges", unknown: "Unbekannt" }[item.videoType || "unknown"] || "Unbekannt"}`,
      `Lizenz: ${item.licenseName}`, item.licenseUrl ? `Lizenzlink: ${item.licenseUrl}` : "Lizenzlink nicht angegeben",
      `Attribution: ${item.attribution}`, `Laufzeit: ${formatDuration(item.durationSeconds)}`, item.durationState === "unknown" ? "Laufzeit nicht belegt" : item.durationState === "short" ? "Kürzer als 20 Minuten · nur mit Ausnahme übernehmbar" : item.durationState === "long" ? "Länger als 150 Minuten" : "Dauer im Zielbereich",
      `Größe: ${formatBytes(item.size)}`, item.mime || "Format nicht angegeben",
      `Inhaltsfilter: ${item.contentSafety?.label || "Prüfung erforderlich"}`,
      ...(item.categories?.length ? [`Kategorien: ${item.categories.join(", ")}`] : ["Commons-Kategorien fehlen"]),
      item.provider === "nasa" && !item.directMediaUrl ? "Keine direkte Videovorschau verfügbar · informativ, außerhalb der Freigabewarteschlange" : item.provider === "nasa" ? "Direkte NASA-MP4 gefunden · technische Vorschau nach Übernahme · Rechteprüfung bleibt gesperrt" : !item.technicallyEligible ? "Format nicht abspielbar" : !item.rightsSignalEligible ? "Freigabe unklar · Kandidat bleibt gesperrt" : "Nur Metadaten geladen"
    ].join(" · ");
    card.append(meta);
    if (item.provider === "nasa") {
      const sourceLink = document.createElement("a"); sourceLink.href = item.pageUrl; sourceLink.target = "_blank"; sourceLink.rel = "noopener noreferrer";
      sourceLink.textContent = "Originalquelle öffnen"; card.append(sourceLink);
      if (!item.directMediaUrl) { const unavailable = document.createElement("p"); unavailable.className = "legal-note"; unavailable.textContent = "Keine direkte Videovorschau verfügbar. Dieser Fund bleibt ein informativer Discovery-Eintrag und kann nicht übernommen oder freigegeben werden."; card.append(unavailable); }
    }
    const contentNote = document.createElement("p"); contentNote.className = item.contentSafety?.state === "exclude" ? "legal-note error" : "legal-note";
    contentNote.textContent = `${item.contentSafety?.label || "Prüfung erforderlich"}: ${(item.contentSafety?.reasons || ["Zu wenige aussagekräftige Metadaten."]).join(" · ")} Unauffällige Metadaten sind keine Garantie für unbedenkliche Szenen.`; card.append(contentNote);
    const warning = document.createElement("p"); warning.className = "legal-note"; warning.textContent = item.provider === "nasa"
      ? "NASA-Herkunft allein ist kein Rechtebeleg. Drittmaterial, Musik, Marken- und Persönlichkeitsrechte sowie die konkreten kommerziellen Twitch-/Kick-Ausstrahlungsrechte müssen je Asset geprüft werden. Treffer ohne direkte MP4-Quelle bleiben außerhalb der Freigabewarteschlange."
      : item.provider === "ccc-media"
      ? "CCC-Treffer dürfen in die individuelle Prüfung übernommen werden. Die API enthält keine Lizenzangabe: Belege die Lizenz im konkreten Video oder beim Veranstalter. Musik, Personen- und sonstige Drittrechte sowie die Twitch-/Kick-Nutzung müssen separat geprüft werden."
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
      } catch (error) { $("#discovery-message").textContent = error.message; dismiss.disabled = false; }
    });
    card.append(dismiss);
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
  const isReviewCandidate = item => item.workflowArea === "review" && (item.youtubeId || item.commonsPageId || item.archiveIdentifier || item.cccGuid || item.peerTubeUuid || item.nasaId || item.hasLocalFile) || item.workflowArea === "library" && item.hasLocalFile && !item.playable;
  const candidates = state.catalog.filter(isReviewCandidate);
  $("#candidate-count").textContent = `${candidates.filter(item => !item.playable).length} nicht spielbereit · ${candidates.length} gesamt`;
}

function releaseReviewPreview() {
  if (!activeReviewPreview) return;
  const preview = activeReviewPreview;
  preview.pause(); preview.removeAttribute("src"); preview.load(); preview.remove();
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
  const isReviewCandidate = item => item.workflowArea === "review" && (item.youtubeId || item.commonsPageId || item.archiveIdentifier || item.cccGuid || item.peerTubeUuid || item.nasaId || item.hasLocalFile) || item.workflowArea === "library" && item.hasLocalFile && !item.playable;
  const candidates = state.catalog.filter(isReviewCandidate);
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
    heading.append(title, badge);
    const details = item.youtubeMetadata || {};
    const meta = document.createElement("p"); meta.className = "muted";
    meta.textContent = item.commonsPageId || item.archiveIdentifier || item.cccGuid || item.peerTubeUuid || item.nasaId
      ? [item.archiveIdentifier ? "Internet Archive" : item.cccGuid ? "CCC media.ccc.de" : item.nasaId ? "NASA Image and Video Library" : item.peerTubeUuid ? "PeerTube" : "Wikimedia Commons", item.genre, `Videoart: ${{ documentary: "Dokumentation", film: "Film", "music-video": "Musikvideo", reportage: "Reportage", lecture: "Vortrag", animation: "Animation", "live-recording": "Live-Mitschnitt", other: "Sonstiges", unknown: "Unbekannt" }[item.videoType || "unknown"] || "Unbekannt"}`, item.publishedAt ? `${item.publishedDateKind || "Upload-Datum"}: ${item.publishedAt}` : "Datum unbekannt · nicht als aktueller Upload gewertet", item.workDate ? `Werkdatum laut Quelle: ${item.workDate}` : "", `Urheber: ${item.creator || "nicht angegeben"}`, `Herkunftsland/Ort: ${item.country || "nicht angegeben"}`, `Sprache: ${item.descriptionLanguage || "nicht angegeben"}`, `Lizenz: ${item.licenseName || "nicht erkannt"}`, item.licenseUrl ? `Lizenzlink: ${item.licenseUrl}` : "Lizenzlink fehlt · im konkreten Video oder beim Veranstalter nachsehen", `Attribution: ${item.attribution || item.credit || "nicht angegeben"}`, "Direktstream · kein Videodownload", formatBytes(item.size || item.originalSize), formatDuration(item.technicalMetadata?.durationSeconds ?? item.browserTechnicalMetadata?.durationSeconds ?? item.durationSeconds), item.browserTechnicalMetadata ? `${item.browserTechnicalMetadata.width}×${item.browserTechnicalMetadata.height} · Browserprüfung` : item.directSources?.length ? `${item.directSources.length} HTTPS-Qualitätsstufe(n)` : "Technik noch nicht geprüft", item.blockedReason].filter(Boolean).join(" · ")
      : [item.channel || "Kanal unbekannt", item.genre || "Thema unbekannt", item.discoverySource || "Quelle unbekannt", item.discoveryQuery ? "Suche: " + item.discoveryQuery : "", "ID " + item.youtubeId, "Aufrufe " + (details.views ?? "unbekannt"), "Länge " + (details.durationMinutes == null ? "unbekannt" : details.durationMinutes + " Min.")].filter(Boolean).join(" · ");
    card.append(heading, meta);
    const safety = item.contentSafety || assessMetadataFallback(item);
    const safetyNote = document.createElement("p"); safetyNote.className = safety.state === "exclude" ? "legal-note error" : "legal-note";
    safetyNote.textContent = `Inhaltsfilter: ${safety.label || "Prüfung erforderlich"}. ${(safety.reasons || []).join(" · ")} Metadaten prüfen nur Text und Kategorien, keine Video- oder Tonszenen.`; card.append(safetyNote);
    const previewSource = item.directSources?.find(source => source.url === item.selectedDirectSourceUrl && Number(source.bitrate) > 0 && Number(source.bitrate) <= 5_000_000)
      || [...(item.directSources || [])].filter(source => Number(source.bitrate) > 0 && Number(source.bitrate) <= 5_000_000).sort((a, b) => Number(a.bitrate) - Number(b.bitrate))[0];
    const previewUrl = item.hasLocalFile ? `/review-media/${encodeURIComponent(item.id)}` : (item.commonsPageId || item.archiveIdentifier) ? previewSource?.url || "" : item.directMediaUrl;
    if ((item.cccGuid || item.nasaId) && item.originalPageUrl) {
      const sourceLink = document.createElement("a"); sourceLink.href = item.originalPageUrl; sourceLink.target = "_blank"; sourceLink.rel = "noopener noreferrer"; sourceLink.textContent = "Quelle öffnen"; card.append(sourceLink);
    }
    let preview = null;
    let previewError = null;
    if ((item.commonsPageId || item.archiveIdentifier) && item.directSources?.length && ["candidate", "blocked"].includes(item.status)) {
      const sourceLabel = document.createElement("label"); sourceLabel.textContent = "Direkte HTTPS-Qualität · Auswahl wirkt nur auf die Vorschau";
      const sourceSelect = document.createElement("select"); sourceSelect.className = "direct-source-select";
      const eligibleSources = item.directSources.filter(source => Number.isFinite(Number(source.bitrate)) && Number(source.bitrate) > 0 && Number(source.bitrate) <= 5_000_000);
      const defaultPreviewSource = eligibleSources.find(source => source.url === item.selectedDirectSourceUrl) || [...eligibleSources].sort((a, b) => Number(a.bitrate) - Number(b.bitrate))[0];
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
          await loadCatalog();
        } catch (error) { result.textContent = error.message; result.classList.add("error"); safe.disabled = false; exclude.disabled = false; }
      };
      contentForm.addEventListener("submit", event => { event.preventDefault(); if (confirm.checked) submitContentDecision("safe"); });
      exclude.addEventListener("click", () => submitContentDecision("exclude"));
      previewButton.addEventListener("click", () => {
        if (activeReviewPreview && activeReviewPreview !== preview) releaseReviewPreview();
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
          const showPreviewError = message => { previewError.textContent = message; previewError.hidden = false; };
          let previewStartedAt = 0;
          const previewTrace = [];
          const previewDiagnostic = () => `readyState ${preview.readyState}/4 · networkState ${preview.networkState} · ${preview.currentTime.toFixed(1)} s · ${preview.videoWidth || 0}×${preview.videoHeight || 0} · Codec ${preview.canPlayType(preview.currentSrc?.includes(".webm") ? "video/webm" : "video/mp4") || "unbekannt"}`;
          for (const eventName of ["play", "playing", "waiting", "stalled", "suspend", "error", "loadedmetadata", "canplay", "timeupdate", "pause"]) preview.addEventListener(eventName, event => {
            if (event.type === "timeupdate" && previewTrace.at(-1)?.event === "timeupdate" && preview.currentTime - previewTrace.at(-1).currentTime < 5) return;
            previewTrace.push({ event: event.type, currentTime: Number(preview.currentTime.toFixed(2)), readyState: preview.readyState, networkState: preview.networkState,
              bufferedAhead: preview.buffered.length ? Number(Math.max(0, preview.buffered.end(preview.buffered.length - 1) - preview.currentTime).toFixed(2)) : 0,
              videoWidth: preview.videoWidth, videoHeight: preview.videoHeight, error: preview.error?.code || null });
            preview.dataset.mediaTrace = JSON.stringify(previewTrace.slice(-40));
          });
          preview.addEventListener("loadstart", () => { previewStartedAt = performance.now(); });
          preview.addEventListener("play", () => showPreviewError(`Wiedergabe angefordert · ${previewDiagnostic()}`));
          preview.addEventListener("playing", () => { previewError.hidden = true; previewError.textContent = ""; });
          preview.addEventListener("timeupdate", () => { if (preview.currentTime > 0) previewError.hidden = true; });
          preview.addEventListener("stalled", () => showPreviewError(`Datenstrom stockt; prüfe Verbindung und Range-Unterstützung.${previewDiagnostic()}`));
          preview.addEventListener("suspend", () => { if (preview.paused && preview.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) showPreviewError(`Der Browser hat den Stream angehalten, bevor abspielbare Daten bereitstanden. ${previewDiagnostic()}`); });
          preview.addEventListener("error", () => {
            const code = preview.error?.code;
            const messages = {
              1: "Die Vorschau wurde abgebrochen. Drücke auf Wiedergabe, um es erneut zu versuchen.",
              2: "Die Videoquelle oder Verbindung ist nicht erreichbar. Prüfe deine Internetverbindung und versuche es erneut. Bei externen Quellen kann die Quelle den Browserzugriff sperren.",
              3: "Der Browser kann Bild oder Ton dieser Datei nicht decodieren. Möglicherweise wird der Codec nicht unterstützt oder die Datei ist beschädigt.",
              4: "Diese Quelle wird nicht unterstützt. Prüfe das Videoformat, den MIME-Typ oder die gewählte Qualitätsstufe."
            };
            showPreviewError(`${messages[code] || "Die Vorschau konnte nicht geöffnet werden. Prüfe Quelle, Verbindung und Videoformat."} ${previewDiagnostic()}`);
          });
          preview.addEventListener("canplay", () => { previewError.hidden = true; });
          preview.addEventListener("waiting", () => showPreviewError(`Wiedergabe puffert. Ladezeit ${((performance.now() - previewStartedAt) / 1000).toFixed(1)} s. ${previewDiagnostic()}`));
          preview.addEventListener("stalled", () => showPreviewError(`Quellstream sendet gerade keine Daten. ${previewDiagnostic()}`));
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
          showPreviewError(`Wiedergabe konnte nicht starten (${error.name}). Drücke im Videoplayer auf Wiedergabe. ${previewDiagnostic()}`);
        });
      });
      card.append(previewButton, contentForm);
    } else if (item.contentReview?.outcome === "safe") {
      const reviewed = document.createElement("p"); reviewed.className = "rights-record"; reviewed.textContent = `Inhaltsprüfung: vollständig gesichtet und als unbedenklich bestätigt · ${item.contentReview.reviewedAt ? new Date(item.contentReview.reviewedAt).toLocaleString("de-DE") : "Zeit unbekannt"}${item.contentReview.note ? ` · Notiz: ${item.contentReview.note}` : ""}`; card.append(reviewed);
    } else if (item.contentReview?.outcome === "excluded") {
      const reviewed = document.createElement("p"); reviewed.className = "legal-note error"; reviewed.textContent = `Bei der manuellen Inhaltsprüfung ausgeschlossen · ${item.contentReview.reviewedAt ? new Date(item.contentReview.reviewedAt).toLocaleString("de-DE") : "Zeit unbekannt"}${item.contentReview.note ? ` · Notiz: ${item.contentReview.note}` : ""}`; card.append(reviewed);
    } else if (!previewUrl) {
      const noPreview = document.createElement("p"); noPreview.className = "legal-note"; noPreview.textContent = "Keine prüfbare Videoquelle vorhanden. Inhaltsprüfung und Ausstrahlung bleiben gesperrt."; card.append(noPreview);
    }
    if ((item.status === "candidate" || item.status === "blocked") && item.contentReview?.outcome === "safe" && (item.hasLocalFile || ((item.commonsPageId || item.archiveIdentifier || item.cccGuid || item.peerTubeUuid || item.nasaId) && item.directMediaUrl)) && safety.state !== "exclude") {
      const form = document.createElement("form"); form.className = "candidate-rights-form";
      const sourceLabel = document.createElement("label"); sourceLabel.textContent = "Originalquellen-URL (keine Lizenz-/Rechteaussage)";
      const sourceUrl = document.createElement("input"); sourceUrl.type = "url"; sourceUrl.maxLength = 1000; sourceUrl.value = item.originalPageUrl || item.commonsPageUrl || item.archivePageUrl || ""; sourceUrl.placeholder = "https://media.ccc.de/v/..."; sourceLabel.append(sourceUrl);
      const evidenceLabel = document.createElement("label"); evidenceLabel.textContent = "Rechtenachweis-URL (konkrete Lizenz oder Erlaubnis)";
      const evidence = document.createElement("input"); evidence.type = "url"; evidence.required = true; evidence.maxLength = 1000; evidence.placeholder = "https://… Lizenz oder konkrete Erlaubnis"; evidence.value = item.rightsEvidenceUrl || (item.rightsEvidence !== (item.originalPageUrl || item.archivePageUrl || item.commonsPageUrl) ? item.rightsEvidence || "" : ""); evidenceLabel.append(evidence);
      const holderLabel = document.createElement("label"); holderLabel.textContent = "Rechteinhaber oder zuständige Quelle";
      const holder = document.createElement("input"); holder.maxLength = 300; holder.placeholder = "z. B. Rechteinhaber, Lizenzgeber oder Veranstalter"; holder.value = item.rightsHolder || ""; holderLabel.append(holder);
      const noteLabel = document.createElement("label"); noteLabel.textContent = "Rechtenotiz (optional)";
      const note = document.createElement("input"); note.maxLength = 1000; note.placeholder = "Umfang, konkrete Bild-/Tonrechte, Musik oder Drittrechte"; note.value = item.rightsNote || ""; noteLabel.append(note);
      const checkbox = (text) => { const label = document.createElement("label"); label.className = "check-row"; const input = document.createElement("input"); input.type = "checkbox"; label.append(input, document.createTextNode(text)); return { label, input }; };
      const twitch = checkbox("Weiterübertragung auf Twitch ausdrücklich abgedeckt");
      const kick = checkbox("Weiterübertragung auf Kick ausdrücklich abgedeckt");
      const attest = checkbox("Ich habe Rechte einschließlich Musik und eingebettetem Fremdmaterial geprüft; Nachweis und Plattformfreigaben stimmen.");
      const thirdParty = checkbox("Urheber, Lizenzbedingungen, Musik, Bild/Ton-Bestandteile, Personen- und sonstige Dritt-Rechte habe ich für genau diese Datei geprüft.");
      const visualRights = ["music-video", "film"].includes(item.videoType) ? checkbox("Bildrechte für diese Film-/Musikvideo-Ausstrahlung sind ausdrücklich geklärt.") : null;
      const musicRights = item.videoType === "music-video" ? checkbox("Kompositions-/Verlagsrechte und Tonaufnahme-/Tonträgerrechte sind für diese Nutzung ausdrücklich geklärt.") : null;
      const filmRights = item.videoType === "film" ? checkbox("Film- und Auswertungsrechte sind für diese Live-Ausstrahlung ausdrücklich geklärt.") : null;
      const button = document.createElement("button"); button.type = "submit"; button.className = "button button-quiet"; button.textContent = "Prüfung dokumentieren und freigeben";
      const saveEvidence = document.createElement("button"); saveEvidence.type = "button"; saveEvidence.className = "button button-quiet"; saveEvidence.textContent = "Rechtenachweis speichern";
      saveEvidence.addEventListener("click", async () => {
        saveEvidence.disabled = true; status.textContent = "Rechtenachweis wird gespeichert …";
        try {
          const response = await fetch(`/api/candidates/${encodeURIComponent(item.id)}/rights-evidence`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ originalPageUrl: sourceUrl.value, rightsEvidenceUrl: evidence.value, rightsHolder: holder.value, rightsNote: note.value }) });
          const result = await response.json(); if (!response.ok) throw new Error(result.error || "Rechtenachweis konnte nicht gespeichert werden.");
          status.textContent = "Quelllink und Rechteangaben gespeichert. Es wurde nichts freigegeben."; status.classList.remove("error");
        } catch (error) { status.textContent = error.message; status.classList.add("error"); }
        finally { saveEvidence.disabled = false; }
      });
      const status = document.createElement("p"); status.className = "form-message"; status.setAttribute("role", "status");
      form.append(sourceLabel, evidenceLabel, holderLabel, noteLabel, twitch.label, kick.label, attest.label);
      form.append(thirdParty.label);
      if (visualRights) form.append(visualRights.label);
      if (musicRights) form.append(musicRights.label);
      if (filmRights) form.append(filmRights.label);
      form.append(saveEvidence, button, status);
      form.addEventListener("submit", async event => {
        event.preventDefault(); button.disabled = true; status.textContent = "Prüfung wird gespeichert …";
        try {
          const response = await fetch("/api/candidates/" + encodeURIComponent(item.id) + "/review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rightsEvidenceUrl: evidence.value, rightsHolder: holder.value, rightsNote: note.value, originalPageUrl: sourceUrl.value, reviewNote: note.value, twitch: twitch.input.checked, kick: kick.input.checked, confirmChecked: attest.input.checked, confirmThirdPartyRights: thirdParty?.input.checked === true, confirmVisualRights: visualRights?.input.checked === true, confirmMusicAndMasterRights: musicRights?.input.checked === true, confirmFilmRights: filmRights?.input.checked === true }) });
          const result = await response.json(); if (!response.ok) throw new Error(result.error || "Prüfung konnte nicht gespeichert werden.");
          await loadCatalog();
        } catch (error) { status.textContent = error.message; status.classList.add("error"); }
        finally { button.disabled = false; }
      });
      card.append(form);
    } else if (item.status === "approved" && (item.hasLocalFile || item.commonsPageId || item.archiveIdentifier || item.cccGuid) && item.contentReview?.outcome === "safe") {
      const rights = document.createElement("p"); rights.className = "rights-record"; rights.textContent = `Rechtebeleg: ${item.rightsEvidence || item.source || "nicht angegeben"} · Twitch/Kick: ${item.rightsReview ? "dokumentiert" : "bitte prüfen"}`; card.append(rights);
    } else {
      const reviewed = document.createElement("p"); reviewed.className = "rights-record";
      reviewed.textContent = "Individuelle Prüfung: " + (item.rightsEvidence || item.source) + " · Twitch " + (item.rightsReview?.twitch ? "bestätigt" : "nicht bestätigt") + " · Kick " + (item.rightsReview?.kick ? "bestätigt" : "nicht bestätigt") + (item.commonsPageId || item.archiveIdentifier || item.cccGuid ? ` · Musik/Drittrechte geprüft: ${item.rightsReview?.creatorAndEmbeddedRightsChecked ? "ja" : "nein"}` : "") + " · geprüft " + (item.rightsReview?.reviewedAt ? new Date(item.rightsReview.reviewedAt).toLocaleString("de-DE") : "Zeit unbekannt") + (item.rightsReview?.note ? ` · Notiz: ${item.rightsReview.note}` : "");
      const limitation = document.createElement("p"); limitation.className = "legal-note";
      limitation.textContent = item.hasLocalFile
        ? `Lokale Videodatei importiert · Quelle/Rechtebeleg: ${item.rightsEvidence || item.source || "nicht angegeben"}. Inhaltsprüfung und Twitch-/Kick-Rechtefreigabe bleiben getrennte Schritte.`
        : item.commonsPageId || item.archiveIdentifier || item.cccGuid
          ? `Rechtebeleg: ${item.rightsEvidence || item.licenseUrl || item.commonsPageUrl || item.archivePageUrl}. Urheber: ${item.creator || "nicht angegeben"}. ${item.attribution || item.credit || "Attributionsangabe fehlt"}. ${item.usageTerms || "Lizenzbedingungen am konkreten Video oder beim Veranstalter prüfen."} · Wiedergabe: direkt von ${item.archiveIdentifier ? "Internet Archive" : item.cccGuid ? "CCC media.ccc.de" : "Wikimedia Commons"} per HTTPS; nicht dauerhaft gespeichert`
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
      if (!item.hasLocalFile && !item.cccGuid && !(item.commonsPageId && item.directSources?.some(source => source.url === item.selectedDirectSourceUrl && Number(source.bitrate) > 0 && Number(source.bitrate) <= 5_000_000)) && !(item.archiveIdentifier && item.directSources?.some(source => source.url === item.selectedDirectSourceUrl && Number(source.bitrate) > 0 && Number(source.bitrate) <= 5_000_000))) reasons.push("keine validierte direkte HTTPS-Quelle bis 5 Mbit/s");
      blocker.textContent = `Sendeliste gesperrt: ${reasons.length ? reasons.join(" · ") : item.blockedReason || "technische Abspielbarkeit nicht bestätigt"}.`;
      card.append(blocker);
      if (Number.isFinite(knownDuration) && knownDuration > 0 && knownDuration < 1_200 && !item.shortDurationExceptionReviewedAt) {
        const exception = document.createElement("button"); exception.type = "button"; exception.className = "button button-quiet"; exception.textContent = "Ausnahme für Laufzeit unter 20 Minuten ausdrücklich bestätigen";
        exception.addEventListener("click", async () => { exception.disabled = true; try { await postWorkflow(item.id, "duration-exception", { confirmed: true }); await loadCatalog(); } catch (error) { blocker.textContent = error.message; exception.disabled = false; } });
        card.append(exception);
      }
    }
    const reject = document.createElement("button"); reject.type = "button"; reject.className = "button button-quiet"; reject.textContent = "Verwerfen";
    reject.addEventListener("click", async () => {
      if (!window.confirm(`„${item.title}“ verwerfen? Der Eintrag wird aus der Ansicht genommen; seine ID bleibt zur Deduplizierung gespeichert.`)) return;
      reject.disabled = true;
      try { await postWorkflow(item.id, "reject"); await loadCatalog(); }
      catch (error) { reject.disabled = false; if (actionNotice) actionNotice.textContent = error.message; }
    });
    const remove = document.createElement("button"); remove.type = "button"; remove.className = "button button-quiet"; remove.textContent = "Löschen";
    remove.addEventListener("click", async () => {
      const details = item.rightsEvidence || item.rightsReview ? " Freigaben, Rechtebelege und Prüfnotizen werden ebenfalls gelöscht." : "";
      if (!window.confirm(`„${item.title}“ endgültig aus Gefundenen Videos löschen?${details} Dieser Schritt kann nicht rückgängig gemacht werden.`)) return;
      remove.disabled = true;
      try { await postWorkflow(item.id, "delete", { confirmed: true }); await loadCatalog(); }
      catch (error) { remove.disabled = false; if (actionNotice) actionNotice.textContent = error.message; }
    });
    card.append(reject, remove);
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
    : next.commonsPageId || next.archiveIdentifier
      ? next.directSources?.find(source => source.url === next.selectedDirectSourceUrl) || next.directSources?.[0]
      : null;
  const directPlayback = Boolean(directSource?.url);
  state.triedPlaybackSources = new Set(directSource?.url ? [directSource.url] : []);
  $("#now-meta").textContent = `${next.genre} · ${directPlayback ? `HTTPS direkt · ${directSource.label || "Commons"} · ${formatBitrate(directSource.bitrate)}` : "lokales Video"} · Rechte bestätigt`;
  $("#vote-note").textContent = "Abstimmung: je Video bis zu 30 Sekunden. Die angezeigten Stimmen sind simuliert.";
  player.src = directPlayback ? directSource.url : `/media/${encodeURIComponent(next.file)}`;
  player.querySelector("track[kind='subtitles']")?.remove();
  if (next.archiveIdentifier && Array.isArray(next.captions) && next.captions.some(caption => caption.language === "en")) {
    const track = document.createElement("track"); track.kind = "subtitles"; track.srclang = "en"; track.label = "English"; track.default = true;
    track.src = `/api/captions/${encodeURIComponent(next.id)}/en`; player.append(track);
    track.track.mode = "showing";
    track.addEventListener("load", () => { if (player.textTracks[0]) player.textTracks[0].mode = "showing"; });
  }
  const credit = [next.attribution || next.credit || next.creator || "", next.licenseId || "", next.licenseUrl || ""].filter(Boolean).join(" · ");
  $("#credit-line").textContent = credit ? `Urheber / Lizenz: ${credit}` : "";
  player.load();
  screen.classList.add("playing");
  try { await player.play(); } catch (error) {
    if (error?.name === "NotAllowedError") {
      player.muted = true;
      try {
        await player.play();
        $("#vote-status").textContent = "Video läuft stumm · Ton über die Playersteuerung einschalten";
      } catch (mutedError) { error = mutedError; }
    }
    if (player.paused && !(await retryAdminAtLowerQuality("Die gewählte Qualitätsstufe ist nicht abspielbar"))) {
      $("#vote-status").textContent = `Wiedergabe blockiert (${error.name || "Fehler"}) · ${player.readyState}/4 bereit · ${player.videoWidth || 0}×${player.videoHeight || 0}`;
      await setPlayback("error", error.message || "Autoplay wurde blockiert.");
    }
  }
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
      if (state.current) await player.play(); else await playNext();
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
player.addEventListener("ended", () => {
  const ended = state.current;
  if (ended?.id) fetch(`/api/media/${encodeURIComponent(ended.id)}/played`, { method: "POST" }).then(() => loadCatalog()).catch(() => {});
  if (state.status === "playing") playNext();
});
player.addEventListener("loadedmetadata", () => {
  if (!state.current || !Number.isFinite(player.videoWidth) || !player.videoWidth) return;
  const metadata = { width: player.videoWidth, height: player.videoHeight, durationSeconds: Number.isFinite(player.duration) ? player.duration : 0 };
  state.current.browserTechnicalMetadata = metadata;
  fetch(`/api/media/${encodeURIComponent(state.current.id)}/technical-check`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(metadata) }).catch(() => {});
});
player.addEventListener("timeupdate", () => { $("#elapsed").textContent = formatDuration(player.currentTime || 0); });
player.muted = true;
let lastSharedPosition = 0;
player.addEventListener("timeupdate", () => {
  if (!state.current || state.status !== "playing" || player.currentTime - lastSharedPosition < 3) return;
  lastSharedPosition = player.currentTime;
  fetch("/api/playback", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "playing", itemId: state.current.id, currentTime: player.currentTime }) }).catch(() => {});
});
player.addEventListener("error", async () => {
  if (!state.current) return;
  const failed = state.current;
  if (await retryAdminAtLowerQuality(`Qualitätsstufe nicht verfügbar · Fehler ${player.error?.code || "unbekannt"}`)) return;
  if ((failed.commonsPageId || failed.archiveIdentifier || failed.cccGuid) && player.error?.code === MediaError.MEDIA_ERR_NETWORK) {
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


let ACTIVE_DISCOVERY_SOURCES = ["commons", "internet-archive", "nasa", "ccc-media"];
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
  const window = $("#upload-window")?.value || "30d";
  if (window === "all") return { publishedFrom: "", publishedTo: "" };
  const days = window === "24h" ? 1 : Number.parseInt(window, 10) || 30;
  const now = new Date();
  return { publishedFrom: new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10), publishedTo: now.toISOString().slice(0, 10) };
}
async function requestDiscovery(query, limit, passes, sources = selectedDiscoverySources(), videoTypeFilter = $("#video-type-filter")?.value || "all", page = 1, applyUploadWindow = true) {
  if (!sources.length) throw new Error("Wähle mindestens eine aktive Quelle aus.");
  if (Array.isArray(sources)) {
    const results = [];
    const errors = [];
    for (let index = 0; index < sources.length; index += 1) {
      if (index) await new Promise(resolve => setTimeout(resolve, 2_100));
      const provider = sources[index];
      try {
        const boundedLimit = ["internet-archive", "nasa", "ccc-media"].includes(provider) ? Math.min(10, limit) : limit;
        const found = await requestDiscovery(query, boundedLimit, ["internet-archive", "nasa", "ccc-media"].includes(provider) ? 1 : passes, provider, videoTypeFilter, page, applyUploadWindow);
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
    const typed = bounded.filter(item => requestedType === "all" || (item.videoType || "unknown") === requestedType);
    const diverse = selectDiverseDiscoveryResults(sortDiscoveryResults(typed));
    const ordered = sortDiscoveryResults(diverse.selected);
    return { query, found: ordered.length, results: ordered, hiddenCount: ordered.filter(item => item.alreadyAdded).length, sources, sourceErrors: errors,
      duplicateCount: results.length - deduplicated.length, diversityRejected: diverse.rejected.clusterCap + diverse.rejected.regionCap };
  }
  const source = sources;
  if (["internet-archive", "nasa", "ccc-media"].includes(source)) { limit = Math.min(10, limit); passes = 1; }
  const response = await fetch("/api/discover", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query, limit, passes, page, source, videoType: videoTypeFilter, ...(applyUploadWindow ? uploadDateRange() : { publishedFrom: "", publishedTo: "" }) }) });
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
  result.dateFilteredCount = beforeDateFilter - result.results.length;
  return result;
}

$("#discovery-form").addEventListener("submit", async event => {
  event.preventDefault();
  const button = $("#discovery-button"); const message = $("#discovery-message");
  const sources = selectedDiscoverySources();
  let limit = Number($("#discovery-limit").value);
  let passes = Number($("#discovery-passes").value);
  if (!sources.length) { message.textContent = "Wähle mindestens eine aktive Quelle aus."; message.classList.add("error"); return; }
  if (sources.length === 1 && ["internet-archive", "nasa", "ccc-media"].includes(sources[0])) { limit = Math.min(10, limit); passes = 1; $("#discovery-limit").value = String(limit); $("#discovery-passes").value = "1"; }
  state.searchSessionId = crypto.randomUUID(); state.discoveryResults = []; state.discoverySelected.clear(); renderDiscoveryResults();
  button.disabled = true; message.classList.remove("error"); message.textContent = `Suche bei ${sources.length} aktiver Quelle(n) · Adapter nacheinander, mit Suchpause …`;
  try {
    state.chaosActive = false; $("#chaos-continue").hidden = true; $("#chaos-new-session").hidden = true;
    const result = await requestDiscovery($("#discovery-query").value, limit, passes, sources);
    state.discoveryResults = result.results.map(item => ({ ...item, searchSessionId: state.searchSessionId })); state.discoverySelected.clear();
    const newResults = result.results.filter(item => !item.alreadyAdded).length;
    const sourceErrors = result.sourceErrors?.length ? ` Teilfehler: ${result.sourceErrors.join(" · ")}.` : "";
    const unknownDates = result.results.filter(item => !item.publishedAt).length;
    message.textContent = `${newResults} neue Treffer · ${unknownDates} mit Datum unbekannt · ${result.duplicateCount || 0} Dubletten entfernt · ${result.diversityRejected || 0} wegen Themen-/Regionsvielfalt zurückgestellt · ${result.hiddenCount || 0} bereits übernommene/verwendete Treffer ausgeblendet · neueste belegte Uploads zuerst.${sourceErrors} Keine Videodateien heruntergeladen; höchstens 25 Videos übernehmen.`;
    renderDiscoveryResults();
  } catch (error) { message.textContent = error.message; message.classList.add("error"); }
  finally { button.disabled = false; }
});

document.querySelectorAll(".discovery-source").forEach(input => input.addEventListener("change", () => {
  const sources = selectedDiscoverySources();
  $("#source-limit-note").textContent = sources.length > 1 ? "Aktivierte Adapter nacheinander, mit mindestens 2,1 s Abstand" : sources[0] === "internet-archive" ? "Internet Archive: höchstens 10 geprüfte Items je Start" : sources[0] === "nasa" ? "NASA: höchstens 10 Treffer · direkte MP4-Vorschau falls verfügbar, Rechte einzeln prüfen" : sources[0] === "ccc-media" ? "CCC: höchstens 10 Treffer · Lizenz im Video oder beim Veranstalter prüfen" : sources[0] === "commons" ? "Commons: höchstens 100 Metadaten je Start" : "Mindestens eine aktive Quelle auswählen";
  const archiveOnly = sources.length === 1 && sources[0] === "internet-archive";
  for (const option of $("#discovery-limit").options) option.disabled = archiveOnly && Number(option.value) > 10;
  for (const option of $("#discovery-passes").options) option.disabled = archiveOnly && option.value !== "1";
  if (archiveOnly) { $("#discovery-limit").value = "10"; $("#discovery-passes").value = "1"; }
}));

async function runChaosBatch() {
  const button = $("#chaos-button"); const resume = $("#chaos-continue"); const message = $("#chaos-progress");
  $("#chaos-all-uploads").hidden = true;
  if (state.chaosActive && (state.chaosPlanIndex >= state.chaosPlan.length || state.chaosQualified.size >= 50)) return;
  button.hidden = false;
  if (!state.chaosActive) {
    if (!selectedDiscoverySources().length) { message.textContent = "Wähle mindestens eine aktive Quelle aus."; message.classList.add("error"); return; }
    archiveChaosRun("restarted");
    state.searchSessionId = crypto.randomUUID(); state.discoveryResults = []; state.discoverySelected.clear(); renderDiscoveryResults();
    state.chaosActive = true;
    state.chaosPlan = buildChaosBatchPlan([], selectedDiscoverySources(), { theme: $("#chaos-theme").value, videoType: $("#chaos-video-type").value });
    state.chaosPlanIndex = 0; state.chaosPages = new Set(); state.chaosQualified.clear();
    state.chaosStats = { unknown: 0, outside: 0, excluded: 0, noRightsSignal: 0, unsupported: 0, duplicate: 0, failures: 0, staged: 0, irrelevant: 0, clusterCap: 0, regionCap: 0 }; state.chaosLastError = "";
    state.chaosBatches = 0; state.chaosRunId = crypto.randomUUID(); state.chaosRunLog = []; state.discoverySelected.clear(); state.discoveryResults = [];
  }
  button.disabled = true; resume.disabled = true; message.classList.remove("error");
  document.querySelectorAll("#discovery-form input, #discovery-form select, #discovery-form button").forEach(control => { control.disabled = true; });
  state.chaosPaused = false;
  const plannedSources = [...new Set(state.chaosPlan.map(batch => batch.source))];
  const allSourcesSampled = () => plannedSources.every(source => state.chaosRunLog.some(row => row.source === source));
  $("#chaos-pause").hidden = false;
  message.textContent = `Suche läuft · ${state.chaosPlanIndex}/${state.chaosPlan.length} Suchstufen · Fortschritt wird lokal gespeichert …`;
  try {
    for (let offset = 0; state.chaosPlanIndex < state.chaosPlan.length && (state.chaosQualified.size < 50 || !allSourcesSampled()); offset += 1) {
      if (offset > 0) await new Promise(resolve => setTimeout(resolve, 12_000));
      if (state.chaosPaused) break;
      const batch = state.chaosPlan[state.chaosPlanIndex];
      const priorTierYield = state.chaosRunLog.filter(row => row.source === batch.source && row.tier < batch.tier).reduce((sum, row) => sum + row.relevant, 0);
      if (batch.tier > 0 && priorTierYield >= 5) {
        state.chaosRunLog.push({ topic: batch.topic, query: batch.query, source: batch.source, tier: batch.tier, tierLabel: batch.tierLabel, received: 0, relevant: priorTierYield, staged: 0, rejectedIrrelevant: 0, clusterCap: 0, regionCap: 0, error: "", skipped: true });
        state.chaosRunLog = state.chaosRunLog.slice(-500); renderChaosDiagnostics();
        state.chaosPlanIndex += 1; persistChaosSession(); continue;
      }
      message.textContent = `Suche läuft · ${state.chaosPlanIndex + 1}/${state.chaosPlan.length} · ${batch.tierLabel} · ${batch.source} · ${state.chaosQualified.size}/50 Kandidaten im Prüfworkflow`;
      persistChaosSession();
  const batchDiagnostic = { topic: batch.topic, query: batch.query, source: batch.source, page: batch.page || 1, tier: batch.tier, tierLabel: batch.tierLabel, dateMode: "alle Altersgruppen · belegte frische Uploads bevorzugt", received: 0, relevant: 0, staged: 0, rejectedIrrelevant: 0, clusterCap: 0, regionCap: 0, unknownDate: 0, unknownDuration: 0, outsideDuration: 0, unsafeMetadata: 0, unsupportedFormat: 0, missingLicenseSignal: 0, duplicate: 0, error: "" };
      try {
        const result = await requestDiscovery(batch.query, ["internet-archive", "nasa", "ccc-media"].includes(batch.source) ? 10 : 25, batch.source === "commons" ? 4 : 1, batch.source, batch.videoType, batch.page || 1, false);
        batchDiagnostic.received = Number(result.found ?? result.results.length);
        batchDiagnostic.dateFiltered = Number(result.dateFilteredCount) || 0;
        batchDiagnostic.unknownDate = Number(result.unknownDateCount) || 0;
        const stageable = [];
        for (const item of result.results) {
          const id = String(item.pageId);
          item.discoveryTopic = batch.topic;
          if (item.alreadyAdded || state.chaosPages.has(id)) { state.chaosStats.duplicate += 1; batchDiagnostic.duplicate += 1; continue; }
          state.chaosPages.add(id);
          if (item.provider === "nasa" && !item.directMediaUrl) { state.discoveryResults.push({ ...item, searchSessionId: state.searchSessionId }); state.chaosStats.unknown += 1; batchDiagnostic.unknownDuration += 1; continue; }
          if (item.contentSafety?.state === "exclude") { state.chaosStats.excluded += 1; batchDiagnostic.unsafeMetadata += 1; continue; }
          if (item.durationSeconds == null && item.provider !== "nasa") { state.chaosStats.unknown += 1; batchDiagnostic.unknownDuration += 1; continue; }
          if (item.provider !== "nasa" && (item.durationSeconds < 1_200 || item.durationSeconds > 9_000)) { state.chaosStats.outside += 1; batchDiagnostic.outsideDuration += 1; continue; }
          if (!item.technicallyEligible) { state.chaosStats.unsupported += 1; batchDiagnostic.unsupportedFormat += 1; continue; }
          if (!item.rightsSignalEligible) batchDiagnostic.missingLicenseSignal += 1;
          if (!item.rightsSignalEligible && !["ccc-media", "nasa"].includes(item.provider)) { state.chaosStats.noRightsSignal += 1; continue; }
          batchDiagnostic.relevant += 1;
          stageable.push(item);
        }
        state.chaosHistory = rememberChaosBatch(state.chaosHistory, batch.topic, result.results.map(item => String(item.pageId)));
        saveDiscoveryHistory();
        const diversity = selectDiverseDiscoveryResults(stageable, state.discoveryResults);
        batchDiagnostic.clusterCap = diversity.rejected.clusterCap; batchDiagnostic.regionCap = diversity.rejected.regionCap;
        state.chaosStats.clusterCap += diversity.rejected.clusterCap; state.chaosStats.regionCap += diversity.rejected.regionCap;
        stageable.splice(0, stageable.length, ...diversity.selected);
        const fresh = new Map(state.discoveryResults.map(item => [String(item.pageId), item]));
        for (let start = 0; start < stageable.length; start += 25) {
          const group = stageable.slice(start, start + 25);
          state.discoveryQuery = batch.topic;
          try {
            const staged = await fetch("/api/discover/stage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pageIds: group.map(item => item.pageId), query: batch.topic, searchSessionId: state.searchSessionId }) });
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
    const summary = `${state.chaosQualified.size}/50 Kandidaten im Prüfworkflow · ${state.chaosStats.staged} übernommen · ${state.chaosStats.clusterCap} wegen Themenlimit und ${state.chaosStats.regionCap} wegen Regionslimit zurückgestellt · ${state.chaosStats.unknown} ohne verlässliche Laufzeit/Discovery-only · ${state.chaosStats.outside} außerhalb 20–150 Min. · ${state.chaosStats.noRightsSignal} ohne Lizenzsignal · ${state.chaosStats.unsupported} technisch ungeeignet · ${state.chaosStats.excluded} Inhaltsfilter-Ausschlüsse · ${state.chaosStats.duplicate} bekannte Treffer · ${state.chaosStats.failures} Suchfehler.`;
    const diagnostic = `Themen durchlaufen: ${[...new Set(state.chaosRunLog.map(row => row.topic))].length}/${[...new Set(state.chaosPlan.map(row => row.topic))].length}; Quellen: ${[...new Set(state.chaosRunLog.map(row => row.source))].join(", ") || "keine"}.`;
    message.classList.remove("error");
    const errorDetail = state.chaosLastError ? ` Letzter Fehler: ${state.chaosLastError}` : "";
    message.textContent = done ? `Alle ${state.chaosBatches} Suchläufe abgeschlossen. „Überrasch mich!“ durchsucht unbekannte Inhalte aller Altersgruppen; frische belegte Uploads werden bevorzugt sortiert. ${diagnostic} ${summary}${errorDetail}` : state.chaosPaused
      ? `Suche pausiert · ${state.chaosPlanIndex}/${state.chaosPlan.length} Suchstufen. ${diagnostic} ${summary}${errorDetail} Du kannst fortsetzen oder eine Neue Suche starten.`
      : `Runde abgeschlossen · ${state.chaosPlanIndex}/${state.chaosPlan.length} Suchstufen. ${diagnostic} ${summary}${errorDetail} Fortsetzung folgt mit dem gespeicherten Stand.`;
    resume.hidden = done || !state.chaosPaused; $("#chaos-pause").hidden = done || state.chaosPaused; $("#chaos-new-session").hidden = !done && !state.chaosPaused; button.disabled = done; button.hidden = state.chaosActive;
    $("#chaos-all-uploads").hidden = true;
    persistChaosSession();
  } catch (error) { message.textContent = `Suche abgebrochen: ${error.message}. Der gespeicherte Fortschritt bleibt erhalten.`; message.classList.add("error"); resume.hidden = false; $("#chaos-pause").hidden = true; $("#chaos-new-session").hidden = false; button.hidden = true; }
  finally {
    button.disabled = state.chaosPlanIndex >= state.chaosPlan.length || state.chaosQualified.size >= 50;
    document.querySelectorAll("#discovery-form input, #discovery-form select, #discovery-form button").forEach(control => { control.disabled = false; });
    resume.disabled = false;
  }
}
$("#chaos-button").addEventListener("click", runChaosBatch);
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
  let savedSections = {};
  try { savedSections = JSON.parse(localStorage.getItem(sectionStateKey) || "{}"); } catch {}
  document.querySelectorAll(".main-section[data-section-id]").forEach(section => {
    const id = section.dataset.sectionId;
    if (typeof savedSections[id] === "boolean") section.open = savedSections[id];
    section.addEventListener("toggle", () => {
      savedSections[id] = section.open;
      try { localStorage.setItem(sectionStateKey, JSON.stringify(savedSections)); } catch {}
    });
  });
  renderChaosTopicCatalog();
  renderChaosDiagnostics();
  renderChaosArchive();
  try {
    const response = await fetch("/api/discovery-sources", { cache: "no-store" });
    const discovery = await response.json();
    if (!response.ok) throw new Error(discovery.error || "Quellenstatus konnte nicht geladen werden.");
    ACTIVE_DISCOVERY_SOURCES = discovery.sources.map(source => source.provider);
    const names = discovery.sources.map(source => source.provider === "nasa" ? `${source.name} (direkte MP4-Vorschau falls verfügbar; Rechte je Asset prüfen)` : source.discoveryOnly ? `${source.name} (Discovery-only, Ausstrahlung gesperrt)` : source.provider === "ccc-media" ? `${source.name} (Lizenz je Video nachweisen)` : source.name).join(" · ") || "keine";
    $("#discovery-source-status").textContent = `${discovery.verifiedSourceCount} funktionale Suchadapter (${discovery.broadcastReadyAdapters} im Kandidatenprüfworkflow; übrige Discovery-only): ${names}. ${discovery.cataloguedLeads} weitere Katalogeinträge sind ungeprüfte Leads.`;
  } catch (error) { $("#discovery-source-status").textContent = `Quellenstatus nicht verfügbar: ${error.message}.` ; }
  if (state.chaosActive) {
    $("#chaos-button").hidden = true;
    $("#chaos-continue").hidden = state.chaosPlanIndex >= state.chaosPlan.length || state.chaosQualified.size >= 50;
    $("#chaos-pause").hidden = true;
    $("#chaos-new-session").hidden = false;
    $("#chaos-progress").textContent = `Gespeicherter Stand wiederhergestellt · ${state.chaosPlanIndex}/${state.chaosPlan.length} Themen-/Quellenläufe · ${state.chaosQualified.size}/50 technisch passende Videos · bisher ${[...new Set(state.chaosRunLog.map(row => row.source))].join(", ") || "keine Quelle"}.`;
    if (state.chaosStats.staged > 0) { $("#review-bin-link").hidden = false; $("#review-bin-link").textContent = `Zu den gefundenen Videos · ${state.chaosStats.staged} Funde`; }
  }
  try {
    const response = await fetch("/api/playback", { cache: "no-store" });
    const playback = await response.json();
    if (!response.ok) throw new Error(playback.error || "Status konnte nicht geladen werden.");
    state.status = playback.status; state.error = playback.error || ""; renderPlaybackState();
    await loadCatalog(); renderQueue();
  } catch (error) {
    state.status = "error"; state.error = error.message; renderPlaybackState();
    $("#discovery-message").textContent = "Der lokale Server ist nicht erreichbar."; $("#discovery-message").classList.add("error");
  }
}
initialize();
