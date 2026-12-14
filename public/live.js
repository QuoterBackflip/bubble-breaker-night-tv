// Bereich „Live senden“: Ziele verwalten, Live-Sendung starten/stoppen, Status anzeigen.
const $ = selector => document.querySelector(selector);
const form = $("#live-settings-form");
const statusLine = $("#live-status");
const badge = $("#live-badge");
const startButton = $("#live-start");
const stopButton = $("#live-stop");
const skipButton = $("#live-skip");
const confirmRights = $("#live-confirm-rights");
let pollTimer = null;
let lastStatus = "idle";
let twitchPending = false;

async function api(path, body) {
  const response = await fetch(path, body === undefined ? { cache: "no-store" } : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `Fehler ${response.status}`);
  return payload;
}

function fieldset(id) { return form.querySelector(`[data-destination="${id}"]`); }

function renderSettings(settings) {
  for (const [id, entry] of Object.entries(settings.destinations)) {
    const box = fieldset(id);
    if (!box) continue;
    box.querySelector('[name="enabled"]').checked = entry.enabled;
    box.querySelector('[name="ingestUrl"]').value = entry.ingestUrl || "";
    box.querySelector('[name="streamKey"]').value = "";
    box.querySelector(".live-key-state").textContent = entry.hasStreamKey ? `· gespeichert ${entry.streamKeyMasked}` : "· nicht hinterlegt";
    box.querySelector(".live-clear-key").hidden = !entry.hasStreamKey;
  }
  $("#live-video-kbps").value = settings.videoKbps;
}

function formatDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60, s = total % 60;
  return `${h ? `${h}:` : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(s).padStart(2, "0")}`;
}

function renderStatus(status) {
  const live = status.status === "live" || status.status === "starting";
  lastStatus = status.status;
  badge.textContent = live ? "● LIVE" : status.status === "error" ? "Fehler" : "Offline";
  badge.classList.toggle("live-on", live);
  startButton.disabled = live;
  stopButton.disabled = !live;
  skipButton.disabled = !live;
  form.querySelectorAll("input, button").forEach(element => { element.disabled = live; });
  if (live) {
    const targets = status.destinations.map(destination => destination.label).join(" + ");
    const since = status.startedAt ? formatDuration(Date.now() - Date.parse(status.startedAt)) : "";
    const current = status.current ? ` · Jetzt: ${status.current.title}` : " · Clip wird geladen …";
    statusLine.textContent = `Live an ${targets} seit ${since}${current}`;
    statusLine.classList.remove("error");
  } else {
    statusLine.textContent = status.lastError || "Nicht live.";
    statusLine.classList.toggle("error", status.status === "error");
  }
  const log = $("#live-log");
  log.replaceChildren(...(status.log || []).slice(-30).reverse().map(line => { const li = document.createElement("li"); li.textContent = line; return li; }));
}

function renderTwitchAccount(account) {
  if (!account) return;
  const state = $("#twitch-account-state");
  const clientInput = $("#twitch-client-id");
  if (document.activeElement !== clientInput) clientInput.value = account.clientId || "";
  state.classList.toggle("linked", account.linked);
  state.classList.toggle("error", Boolean(account.error));
  state.textContent = account.error ? account.error
    : account.linked ? `Verknüpft mit Twitch-Konto „${account.displayName || account.login}“. Der Streamschlüssel wird automatisch geholt.`
    : account.clientId ? "Kein Twitch-Konto verknüpft. Du kannst verbinden oder den Schlüssel unten selbst eintragen."
    : "Kein Twitch-Konto verknüpft. Für die Verknüpfung brauchst du eine Client-ID (siehe Anleitung).";
  $("#twitch-connect").hidden = account.linked || Boolean(account.pending);
  $("#twitch-disconnect").hidden = !account.linked;
  const device = $("#twitch-device");
  device.hidden = !account.pending;
  if (account.pending) {
    $("#twitch-user-code").textContent = account.pending.userCode;
    $("#twitch-verify-link").href = account.pending.verificationUri || "https://www.twitch.tv/activate";
  }
  const wasPending = twitchPending;
  twitchPending = Boolean(account.pending);
  if (wasPending && !twitchPending) schedule();
}

async function refresh() {
  try {
    const payload = await api("/api/live");
    const linkFinished = twitchPending && !payload.twitchAccount?.pending;
    if (!pollTimer || lastStatus !== payload.status.status || linkFinished) renderSettings(payload.settings);
    renderTwitchAccount(payload.twitchAccount);
    renderStatus(payload.status);
    const ffmpegNote = $("#live-ffmpeg");
    ffmpegNote.textContent = payload.ffmpeg.available
      ? `ffmpeg ${payload.ffmpeg.version || ""} gefunden.${payload.status.fontFound ? "" : " Hinweis: keine Schriftdatei gefunden, ffmpeg nutzt die Systemschrift."}`
      : "ffmpeg fehlt. Installiere es (macOS: „brew install ffmpeg“) oder setze FFMPEG_PATH, um live zu gehen.";
    ffmpegNote.classList.toggle("error", !payload.ffmpeg.available);
  } catch (error) {
    statusLine.textContent = error.message; statusLine.classList.add("error");
  }
}

function schedule() {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(async () => { await refresh(); schedule(); }, twitchPending ? 2000 : ["live", "starting"].includes(lastStatus) ? 3000 : 15000);
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  const destinations = {};
  for (const box of form.querySelectorAll("[data-destination]")) {
    const entry = { enabled: box.querySelector('[name="enabled"]').checked, ingestUrl: box.querySelector('[name="ingestUrl"]').value };
    const key = box.querySelector('[name="streamKey"]').value.trim();
    if (key) entry.streamKey = key;
    destinations[box.dataset.destination] = entry;
  }
  try {
    const payload = await api("/api/live/settings", { videoKbps: Number($("#live-video-kbps").value), destinations });
    renderSettings(payload.settings);
    statusLine.textContent = "Ziele gespeichert."; statusLine.classList.remove("error");
  } catch (error) { statusLine.textContent = error.message; statusLine.classList.add("error"); }
});

form.querySelectorAll(".live-clear-key").forEach(button => button.addEventListener("click", async () => {
  const id = button.closest("[data-destination]").dataset.destination;
  if (!confirm(`Streamschlüssel für ${id === "kick" ? "Kick" : "Twitch"} löschen?`)) return;
  try {
    const payload = await api("/api/live/settings", { destinations: { [id]: { clearStreamKey: true } } });
    renderSettings(payload.settings);
  } catch (error) { statusLine.textContent = error.message; statusLine.classList.add("error"); }
}));

async function twitchAction(path, body = {}) {
  try {
    const payload = await api(path, body);
    if (payload.settings) renderSettings(payload.settings);
    renderTwitchAccount(payload.twitchAccount);
    schedule();
    return payload;
  } catch (error) { statusLine.textContent = error.message; statusLine.classList.add("error"); return null; }
}
$("#twitch-client-save").addEventListener("click", () => twitchAction("/api/live/twitch/client-id", { clientId: $("#twitch-client-id").value }));
$("#twitch-connect").addEventListener("click", async () => {
  const clientId = $("#twitch-client-id").value.trim();
  if (clientId) { const saved = await twitchAction("/api/live/twitch/client-id", { clientId }); if (!saved) return; }
  const payload = await twitchAction("/api/live/twitch/connect");
  if (payload?.twitchAccount?.pending?.verificationUri) window.open(payload.twitchAccount.pending.verificationUri, "_blank", "noopener");
});
$("#twitch-cancel").addEventListener("click", () => twitchAction("/api/live/twitch/cancel"));
$("#twitch-disconnect").addEventListener("click", () => {
  if (confirm("Twitch-Konto trennen? Der Zugriff wird widerrufen und der gespeicherte Twitch-Schlüssel gelöscht.")) twitchAction("/api/live/twitch/disconnect");
});

startButton.addEventListener("click", async () => {
  if (!confirmRights.checked) { statusLine.textContent = "Bitte bestätige zuerst die Senderechte."; statusLine.classList.add("error"); confirmRights.focus(); return; }
  startButton.disabled = true; statusLine.textContent = "Live-Sendung startet …"; statusLine.classList.remove("error");
  try { const payload = await api("/api/live/start", { confirmRights: true }); renderStatus(payload.status); }
  catch (error) { statusLine.textContent = error.message; statusLine.classList.add("error"); startButton.disabled = false; }
  schedule();
});

stopButton.addEventListener("click", async () => {
  if (!confirm("Live-Sendung wirklich beenden?")) return;
  try { const payload = await api("/api/live/stop", {}); renderStatus(payload.status); confirmRights.checked = false; }
  catch (error) { statusLine.textContent = error.message; statusLine.classList.add("error"); }
  schedule();
});

skipButton.addEventListener("click", async () => {
  try { const payload = await api("/api/live/skip", {}); renderStatus(payload.status); }
  catch (error) { statusLine.textContent = error.message; statusLine.classList.add("error"); }
});

await refresh();
schedule();
