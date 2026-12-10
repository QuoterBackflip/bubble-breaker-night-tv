import { getBroadcastSeekTarget } from "/playback-sync.mjs";

const player = document.querySelector("#player");
const broadcastTitle = document.querySelector("#broadcast-title");
const broadcastSkip = document.querySelector("#broadcast-skip");
const standby = document.querySelector("#standby");
const title = document.querySelector("#standby-title");
const copy = document.querySelector("#standby-copy");
const credit = document.querySelector("#credit");
const connection = document.querySelector("#connection");
const reconnect = document.querySelector("#reconnect");
const audioEnable = document.querySelector("#audio-enable");
const bubbleBumper = document.querySelector("#bubble-bumper");
const bumperTopics = document.querySelector("#bumper-topics");
const toggleLowerThird = document.querySelector("#toggle-lower-third");
const toggleBumper = document.querySelector("#toggle-bumper");
const state = { items: [], itemMeta: {}, lowerThirdEnabled: true, bumperEnabled: true, lastTopic: "", played: new Set(), networkFailed: new Set(), triedSources: new Set(), current: null, transition: false, advancePending: false, status: "stopped", retryMs: 2000, stallTimer: null, bumperTimer: null, audioEnabled: false, mediaTrace: [], lastTraceTime: 0, alternativeCache: new Map(), shuffle: false, sessionId: "", lastSharedPosition: 0, overlayTimer: null };

function syncOverlayButtons() {
  if (toggleLowerThird) {
    toggleLowerThird.setAttribute("aria-pressed", String(state.lowerThirdEnabled));
    toggleLowerThird.textContent = `Bauchbinde: ${state.lowerThirdEnabled ? "An" : "Aus"}`;
  }
  if (toggleBumper) {
    toggleBumper.setAttribute("aria-pressed", String(state.bumperEnabled));
    toggleBumper.textContent = `Bumper: ${state.bumperEnabled ? "An" : "Aus"}`;
  }
  if (!state.lowerThirdEnabled || !state.current || state.status !== "playing") {
    credit.hidden = true;
    credit.textContent = "";
  } else {
    renderLowerThird(state.current);
  }
}

function renderLowerThird(item) {
  if (!item || !state.lowerThirdEnabled || state.status !== "playing") {
    credit.hidden = true;
    credit.textContent = "";
    return;
  }
  const meta = state.itemMeta?.[item.id] || {};
  const parts = [
    item.title ? `Titel: ${item.title}` : "",
    meta.source ? `Quelle: ${meta.source}` : "",
    (meta.creator || item.creator) ? `Urheber: ${meta.creator || item.creator}` : "",
    (meta.license || item.license) ? `Lizenz: ${meta.license || item.license}` : "",
    meta.attribution && meta.attribution !== meta.creator ? `Attribution: ${meta.attribution}` : ""
  ].filter(Boolean);
  credit.textContent = parts.join("  ·  ");
  credit.hidden = parts.length === 0;
}

function hideBumper() {
  clearTimeout(state.bumperTimer);
  if (bubbleBumper) bubbleBumper.hidden = true;
}

function showTopicBumper(oldTopic, newTopic) {
  if (!state.bumperEnabled || !bubbleBumper || !bumperTopics) return;
  const fromTopic = String(oldTopic || "").trim();
  const toTopic = String(newTopic || "").trim();
  if (!fromTopic || !toTopic || fromTopic === toTopic) return;
  clearTimeout(state.bumperTimer);
  bumperTopics.textContent = `${fromTopic} → ${toTopic}`;
  const barSpan = bubbleBumper.querySelector(".bumper-bar span");
  if (barSpan) {
    barSpan.style.animation = "none";
    void barSpan.offsetWidth;
    barSpan.style.animation = "";
  }
  bubbleBumper.hidden = false;
  state.bumperTimer = setTimeout(() => { bubbleBumper.hidden = true; }, 6_000);
}

function displayStandby(heading, detail) {
  clearTimeout(state.stallTimer);
  hideBumper();
  player.pause();
  player.removeAttribute("src");
  player.load();
  state.current = null;
  credit.textContent = "";
  credit.hidden = true;
  title.textContent = heading;
  copy.textContent = detail;
  standby.hidden = false;
  audioEnable.hidden = true;
}

function nextItem() {
  const pending = state.items.filter(item => !state.played.has(item.id) && !state.networkFailed.has(item.id));
  if (!pending.length && state.items.some(item => !state.networkFailed.has(item.id))) state.played.clear();
  const pool = state.items.filter(item => !state.played.has(item.id) && !state.networkFailed.has(item.id));
  return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
}

function bufferedAhead() {
  for (let i = 0; i < player.buffered.length; i += 1) {
    if (player.buffered.start(i) <= player.currentTime + 0.5 && player.buffered.end(i) >= player.currentTime) {
      return Math.max(0, player.buffered.end(i) - player.currentTime);
    }
  }
  return 0;
}

function directStatus(prefix) {
  if (state.current?.streamMode !== "direct-https") return prefix;
  const rate = Number(state.current.estimatedBitrate);
  const rateText = Number.isFinite(rate) && rate > 0 ? ` · Variante ca. ${(rate / 1_000_000).toFixed(2)} Mbit/s` : " · Bitrate unbekannt";
  return `${prefix}${rateText}`;
}

function monitorBuffer() {
  if (state.current?.streamMode !== "direct-https" || state.status !== "playing") return;
  const ahead = bufferedAhead();
  connection.textContent = directStatus(ahead < 3 ? `PUFFER · ${ahead.toFixed(1)} s` : `HTTPS · Puffer ${ahead.toFixed(0)} s`);
}

function mediaDiagnostic() {
  const error = player.error;
  const code = error?.code;
  const errorText = code === 2 ? "Netzwerkfehler" : code === 3 ? "Video konnte nicht dekodiert werden" : code === 4 ? "Videoformat oder Quelle wird nicht unterstützt" : "";
  return [errorText, `readyState ${player.readyState}/4`, `Puffer ${bufferedAhead().toFixed(1)} s`, `${player.videoWidth || 0}×${player.videoHeight || 0}`].filter(Boolean).join(" · ");
}

function recordMediaEvent(event) {
  const now = performance.now();
  if (event.type === "timeupdate" && now - state.lastTraceTime < 5_000) return;
  if (event.type === "timeupdate") state.lastTraceTime = now;
  state.mediaTrace.push({ event: event.type, currentTime: Number(player.currentTime.toFixed(2)), readyState: player.readyState, networkState: player.networkState,
    bufferedAhead: Number(bufferedAhead().toFixed(2)), videoWidth: player.videoWidth, videoHeight: player.videoHeight, error: player.error?.code || null });
  state.mediaTrace = state.mediaTrace.slice(-40);
  connection.dataset.mediaTrace = JSON.stringify(state.mediaTrace);
}

function isSafeLowerSource(source, item) {
  if (!source?.url || !Number.isFinite(Number(source.bitrate)) || Number(source.bitrate) <= 0 || Number(source.bitrate) > 5_000_000 || Number(source.bitrate) >= Number(item.estimatedBitrate)) return false;
  try {
    const url = new URL(source.url);
    if (url.protocol !== "https:" || url.username || url.password || url.port || !/\.(?:mp4|webm|ogv|ogg|m4v)$/i.test(url.pathname)) return false;
    return item.mediaUrl?.includes("upload.wikimedia.org")
      ? url.hostname === "upload.wikimedia.org"
      : item.mediaUrl?.includes("archive.org") ? url.hostname === "archive.org" && /^\/download\/[A-Za-z0-9._-]{1,120}\//.test(url.pathname) : false;
  } catch { return false; }
}

async function attachLowerQualitySources(items) {
  const missing = items.filter(item => item.streamMode === "direct-https" && !Array.isArray(item.playbackAlternatives) && !state.alternativeCache.has(item.id));
  if (missing.length) {
    const response = await fetch("/api/catalog", { cache: "no-store" });
    if (!response.ok) throw new Error(`Qualitätsstufen konnten nicht geladen werden (HTTP ${response.status}).`);
    const catalog = await response.json();
    const byId = new Map(catalog.map(item => [item.id, item]));
    for (const item of missing) {
      const record = byId.get(item.id);
      const alternatives = (record?.directSources || []).filter(source => isSafeLowerSource(source, item) && source.url !== item.mediaUrl)
        .sort((a, b) => Number(a.bitrate) - Number(b.bitrate))
        .map(source => ({ url: source.url, label: source.label || "niedrigere Qualität", bitrate: Number(source.bitrate) }));
      state.alternativeCache.set(item.id, alternatives);
    }
  }
  return items.map(item => Array.isArray(item.playbackAlternatives) ? item : { ...item, playbackAlternatives: state.alternativeCache.get(item.id) || [] });
}

async function startCurrentPlayer() {
  player.muted = !state.audioEnabled;
  try {
    await player.play();
    standby.hidden = true;
    audioEnable.hidden = state.audioEnabled;
    if (!state.audioEnabled) {
      title.textContent = "Video läuft · Ton aus";
      copy.textContent = "Der Browser blockiert automatische Wiedergabe mit Ton. Klicke einmal auf „Ton einschalten“; das Video läuft bereits weiter.";
      audioEnable.textContent = "Ton einschalten";
      audioEnable.hidden = false;
    }
    return true;
  } catch (error) {
    if (!player.muted && error?.name === "NotAllowedError") {
      state.audioEnabled = false;
      player.muted = true;
      try {
        await player.play();
        standby.hidden = true;
        title.textContent = "Video läuft · Ton aus";
        copy.textContent = "Chromium hat Autoplay mit Ton blockiert. Das Video läuft stumm; klicke einmal auf „Ton einschalten“.";
        audioEnable.textContent = "Ton einschalten";
        audioEnable.hidden = false;
        connection.textContent = directStatus("VIDEO LÄUFT · TON AUS");
        return true;
      } catch (mutedError) { error = mutedError; }
    }
    standby.hidden = false;
    copy.textContent = `Wiedergabe konnte nicht starten (${error?.name || "Fehler"}). ${mediaDiagnostic()}`;
    audioEnable.textContent = "Erneut versuchen";
    audioEnable.hidden = false;
    return false;
  }
}

async function retryAtLowerQuality(reason) {
  const alternatives = state.current?.playbackAlternatives || [];
  const alternative = alternatives.find(source => source?.url && !state.triedSources.has(source.url));
  if (!alternative) return false;
  state.triedSources.add(alternative.url);
  state.current.estimatedBitrate = Number(alternative.bitrate);
  state.current.sourceLabel = alternative.label || "niedrigere Qualität";
  clearTimeout(state.stallTimer);
  title.textContent = "Niedrigere Qualität wird versucht";
  copy.textContent = `${reason} · wechsle zu ${alternative.label || "einer niedrigeren Qualitätsstufe"} (${(Number(alternative.bitrate) / 1_000_000).toFixed(2)} Mbit/s).`;
  player.src = alternative.url;
  player.load();
  const started = await startCurrentPlayer();
  if (started) connection.textContent = directStatus(`HTTPS · ${alternative.label || "niedrigere Qualität"}`);
  return started;
}

async function playNext() {
  if (state.status !== "playing" || state.transition || state.advancePending) return;
  state.transition = true;
  try {
    const next = state.items.find(item => item.id === state.sharedItemId);
    if (!next) {
      displayStandby("Nachtstream im Standby", state.networkFailed.size ? "Commons-Verbindung instabil. Prüfe Netzwerk und Qualitätsstufe, bevor der Stream neu gestartet wird." : "Warte auf freigegebene Videos.");
      connection.textContent = "STANDBY · KEINE FREIGEGEBENEN QUELLEN";
      return;
    }
    const previousTopic = state.lastTopic;
    const nextTopic = next.genre || next.videoTypeLabel || "Freigegebenes Programm";
    state.current = next;
    state.lastTopic = nextTopic;
    state.lastSharedPosition = 0;
    clearTimeout(state.overlayTimer);
    state.triedSources = new Set([next.mediaUrl]);
    state.played.add(next.id);
    title.textContent = next.title || "Freigegebener Clip";
    broadcastTitle.textContent = next.title || "Freigegebener Clip";
    broadcastTitle.hidden = false;
    state.overlayTimer = setTimeout(() => { broadcastTitle.hidden = true; }, 10_000);
    copy.textContent = next.streamMode === "direct-https" ? `Direkter HTTPS-Medienstrom · ${next.videoTypeLabel || "Videoart unbekannt"} · keine dauerhafte Videodatei` : "Automatische lokale Wiedergabe";
    standby.hidden = true;
    renderLowerThird(next);
    showTopicBumper(previousTopic, nextTopic);
    player.querySelector("track[kind='subtitles']")?.remove();
    if (next.captionsUrl) {
      const track = document.createElement("track");
      track.kind = "subtitles"; track.srclang = "en"; track.label = "English"; track.default = true; track.src = next.captionsUrl;
      player.append(track);
      track.track.mode = "showing";
      track.addEventListener("load", () => { if (player.textTracks[0]) player.textTracks[0].mode = "showing"; });
    }
    player.src = next.mediaUrl;
    player.load();
    const started = await startCurrentPlayer();
    if (started) connection.textContent = directStatus(state.audioEnabled ? "HTTPS-DIREKTSTREAM" : "VIDEO LÄUFT · TON AUS");
  } finally {
    state.transition = false;
  }
}

async function advanceSharedPlayback() {
  if (state.status !== "playing" || state.advancePending) return;
  state.advancePending = true;
  let nextId = null;
  try {
    const response = await fetch("/api/playback/next", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shuffle: state.shuffle, eventId: crypto.randomUUID(), sessionId: state.sessionId })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
    state.sessionId = result.sessionId || state.sessionId;
    nextId = result.item?.id || null;
    state.sharedItemId = nextId;
    state.current = null;
  } finally {
    state.advancePending = false;
  }
  if (nextId) await playNext();
  else {
    displayStandby("Nachtstream im Standby", "Es ist kein weiterer freigegebener Clip in der Playlist.");
    connection.textContent = "STANDBY · WARTET AUF NÄCHSTEN CLIP";
  }
}

async function refresh() {
  try {
    const response = await fetch("/api/broadcast", { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const result = await response.json();
    if (!Array.isArray(result.items)) throw new Error("Ungültige Antwort");
    state.items = await attachLowerQualitySources(result.items);
    state.itemMeta = result.itemMeta && typeof result.itemMeta === "object" ? result.itemMeta : {};
    if (typeof result.lowerThirdEnabled === "boolean") state.lowerThirdEnabled = result.lowerThirdEnabled;
    if (typeof result.bumperEnabled === "boolean") state.bumperEnabled = result.bumperEnabled;
    syncOverlayButtons();
    state.shuffle = result.playback?.shuffle === true;
    state.sessionId = result.playback?.sessionId || state.sessionId;
    const sharedId = result.playback?.itemId || null;
    if (sharedId !== state.sharedItemId) {
      state.sharedItemId = sharedId;
      state.current = null;
      if (state.status === "playing" && sharedId) await playNext();
    } else if (sharedId && state.current?.id === sharedId && player.readyState >= HTMLMediaElement.HAVE_METADATA) {
      const seekTarget = getBroadcastSeekTarget(player.currentTime, result.playback?.currentTime);
      if (seekTarget !== null) player.currentTime = seekTarget;
    }
    const oldStatus = state.status;
    state.status = result.playback?.status || "stopped";
    broadcastSkip.hidden = state.status !== "playing";
    if (state.status !== "playing") broadcastTitle.hidden = true;
    if (state.status === "stopped" && oldStatus !== "stopped") { state.played.clear(); state.networkFailed.clear(); }
    connection.textContent = ({ stopped: "GESTOPPT · LOKAL", paused: "PAUSIERT · LOKAL", waiting: "STANDBY · WARTET AUF MEDIEN", playing: "SENDESIGNAL · LOKAL", error: "FEHLER · LOKAL" })[state.status] || "STANDBY · LOKAL";
    if (state.status === "stopped") {
      if (oldStatus !== "stopped" || state.current) displayStandby("Nachtstream gestoppt", "Die Wiedergabe wurde in der Verwaltung gestoppt.");
    } else if (state.status === "paused") {
      clearTimeout(state.stallTimer); player.pause(); title.textContent = "Nachtstream pausiert"; copy.textContent = "Die Wiedergabe wurde in der Verwaltung pausiert."; standby.hidden = false;
    } else if (state.status === "error") {
      player.pause(); title.textContent = "Wiedergabefehler"; copy.textContent = result.playback?.error || "Prüfe die Wiedergabe in der Verwaltung."; standby.hidden = false;
    } else if (state.status === "waiting") {
      if (state.current) displayStandby("Nachtstream im Standby", "Warte auf freigegebene Videos.");
    } else if (state.status === "playing" && oldStatus === "paused" && state.current) {
      try { await player.play(); standby.hidden = true; }
      catch { standby.hidden = false; title.textContent = "Wiedergabe benötigt einen Klick"; copy.textContent = "Aktiviere die Wiedergabe hier einmal."; audioEnable.hidden = false; }
    }
    state.retryMs = 2000;
    reconnect.hidden = true;
    connection.hidden = false;
    if (state.status === "playing" && !state.current && !state.transition && !state.advancePending && sharedId) await playNext();
    if (state.status === "playing" && state.current && !state.items.some(item => item.id === state.current.id)) { state.current = null; await playNext(); }
    if (state.status === "playing") monitorBuffer();
    setTimeout(refresh, 2500);
  } catch {
    connection.hidden = true;
    reconnect.hidden = false;
    setTimeout(refresh, state.retryMs);
    state.retryMs = Math.min(state.retryMs * 2, 30000);
  }
}

player.addEventListener("ended", async () => {
  clearTimeout(state.stallTimer);
  const ended = state.current;
  if (ended?.streamMode === "direct-https") fetch(`/api/media/${encodeURIComponent(ended.id)}/played`, { method: "POST" }).catch(() => {});
  state.current = null;
  try { await advanceSharedPlayback(); }
  catch (error) {
    displayStandby("Nächster Clip konnte nicht geladen werden", error.message || "Die Wiedergabesynchronisierung ist fehlgeschlagen.");
    connection.textContent = "ÜBERGANGSFEHLER · VERBINDUNG PRÜFEN";
  }
});
broadcastSkip.addEventListener("click", async () => {
  if (state.status !== "playing" || broadcastSkip.disabled) return;
  broadcastSkip.disabled = true;
  const previousLabel = broadcastSkip.textContent;
  broadcastSkip.textContent = "Nächster Clip …";
  try {
    await advanceSharedPlayback();
  } catch (error) {
    copy.textContent = `Überspringen fehlgeschlagen: ${error.message}`;
    standby.hidden = false;
  } finally {
    broadcastSkip.disabled = false;
    broadcastSkip.textContent = previousLabel;
  }
});
player.addEventListener("error", async () => {
  if (!state.current) return;
  const failed = state.current;
  if (await retryAtLowerQuality(`Streamfehler · ${mediaDiagnostic()}`)) return;
  const transient = failed.streamMode === "direct-https" && player.error?.code === MediaError.MEDIA_ERR_NETWORK;
  if (transient) {
    state.networkFailed.add(failed.id);
    displayStandby("HTTPS-Verbindung unterbrochen", "Der Clip wird für diesen Durchlauf übersprungen; geprüfte Rechtefreigabe bleibt gespeichert.");
    connection.textContent = "NETZWERKFEHLER · CLIP VORÜBERGEHEND ÜBERSPRUNGEN";
    fetch(`/api/media/${encodeURIComponent(failed.id)}/playback-error`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "network", detail: "Direkter Commons-Stream wurde während des Abrufs unterbrochen." }) }).catch(() => {});
    setTimeout(playNext, 800);
    return;
  }
  state.played.add(failed.id);
  state.items = state.items.filter(item => item.id !== failed.id);
  displayStandby("Clip konnte nicht wiedergegeben werden", "Der Eintrag wird gesperrt; der Player versucht den nächsten freigegebenen Clip.");
  fetch(`/api/media/${encodeURIComponent(failed.id)}/playback-error`, { method: "POST" }).catch(() => {});
  setTimeout(playNext, 800);
});
player.addEventListener("waiting", () => {
  if (!state.current) return;
  connection.textContent = directStatus(state.current.streamMode === "direct-https" ? `PUFFERN · ${bufferedAhead().toFixed(1)} s verfügbar` : "PUFFERN …");
  clearTimeout(state.stallTimer);
  if (state.current.streamMode === "direct-https") state.stallTimer = setTimeout(async () => {
    if (state.current && state.status === "playing" && player.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) {
      if (await retryAtLowerQuality(`Der Puffer war 12 Sekunden leer · ${mediaDiagnostic()}`)) return;
      const failed = state.current;
      state.networkFailed.add(failed.id);
      fetch(`/api/media/${encodeURIComponent(failed.id)}/playback-error`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "network", detail: "HTTPS-Stream blieb länger als 25 Sekunden ohne abspielbare Daten." }) }).catch(() => {});
      displayStandby("Pufferung abgebrochen", `Die Verbindung blieb stehen (${mediaDiagnostic()}). Dieser Clip wird vorübergehend übersprungen; die Freigabe bleibt erhalten.`);
      setTimeout(playNext, 800);
    }
  }, 12000);
});
player.addEventListener("playing", () => { clearTimeout(state.stallTimer); if (state.current) connection.textContent = directStatus(player.muted ? "VIDEO LÄUFT · TON AUS" : state.current.streamMode === "direct-https" ? "HTTPS-DIREKTSTREAM" : "SENDESIGNAL · LOKAL"); });
player.addEventListener("timeupdate", monitorBuffer);
player.addEventListener("timeupdate", () => {
  if (!state.current || state.status !== "playing" || player.currentTime - state.lastSharedPosition < 3) return;
  state.lastSharedPosition = player.currentTime;
  fetch("/api/playback", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "playing", itemId: state.current.id, currentTime: player.currentTime }) }).catch(() => {});
});
player.addEventListener("stalled", () => { if (state.current) connection.textContent = directStatus(`Datenstrom stockt · ${mediaDiagnostic()}`); });
player.addEventListener("suspend", () => { if (state.current && player.paused && player.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) connection.textContent = directStatus(`Browser hat den Stream angehalten · ${mediaDiagnostic()}`); });
for (const eventName of ["play", "playing", "waiting", "stalled", "suspend", "error", "loadedmetadata", "canplay", "timeupdate", "pause"]) player.addEventListener(eventName, recordMediaEvent);
audioEnable.addEventListener("click", async () => {
  if (player.paused && state.triedSources.size) {
    state.audioEnabled = false;
    if (await startCurrentPlayer()) { standby.hidden = true; return; }
    if (await retryAtLowerQuality("Erneuter Wiedergabeversuch")) { standby.hidden = true; return; }
    return;
  }
  try {
    state.audioEnabled = true;
    player.muted = false;
    await player.play();
    standby.hidden = true;
    audioEnable.hidden = true;
    connection.textContent = directStatus(state.current?.streamMode === "direct-https" ? "HTTPS-DIREKTSTREAM · TON AN" : "SENDESIGNAL · LOKAL · TON AN");
  } catch {
    state.audioEnabled = false;
    player.muted = true;
    copy.textContent = "Wiedergabe blockiert. Prüfe die Autoplay-/Audioeinstellung der Browserquelle in Meld Studio.";
  }
});

toggleLowerThird?.addEventListener("click", async () => {
  state.lowerThirdEnabled = !state.lowerThirdEnabled;
  syncOverlayButtons();
  try {
    await fetch("/api/broadcast/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lowerThirdEnabled: state.lowerThirdEnabled, bumperEnabled: state.bumperEnabled })
    });
  } catch {}
});

toggleBumper?.addEventListener("click", async () => {
  state.bumperEnabled = !state.bumperEnabled;
  if (!state.bumperEnabled) hideBumper();
  syncOverlayButtons();
  try {
    await fetch("/api/broadcast/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lowerThirdEnabled: state.lowerThirdEnabled, bumperEnabled: state.bumperEnabled })
    });
  } catch {}
});

displayStandby("Sendebereit", "Warte auf einen freigegebenen Clip.");
syncOverlayButtons();
refresh();
