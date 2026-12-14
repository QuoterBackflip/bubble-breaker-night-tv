// Live-Sendung: schickt das Sendebild (freigegebene Sendeliste + Bauchbinde + Bumper)
// per ffmpeg an Twitch und/oder Kick. Nur nach ausdrücklichem „Live gehen“.
//
// Aufbau: Pro Clip rendert ein ffmpeg-Prozess Bild und Ton in Echtzeit (-re) mit
// Einblendungen als MPEG-TS. Ein durchgehend laufender zweiter ffmpeg-Prozess
// nimmt diese Teile auf und reicht sie ohne neue Kodierung an alle Ziele weiter.
import { spawn as nodeSpawn } from "node:child_process";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const LIVE_DESTINATIONS = {
  twitch: { label: "Twitch", defaultIngestUrl: "rtmp://live.twitch.tv/app" },
  kick: { label: "Kick", defaultIngestUrl: "" }
};

export const LIVE_LIMITS = Object.freeze({
  width: 1280, height: 720, fps: 30,
  minVideoKbps: 1000, maxVideoKbps: 6000, defaultVideoKbps: 3000,
  audioKbps: 160, bumperSeconds: 6, titleSeconds: 10
});

const FONT_CANDIDATES = [
  "/System/Library/Fonts/Supplemental/Arial.ttf",
  "/System/Library/Fonts/Helvetica.ttc",
  "/Library/Fonts/Arial.ttf",
  "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  "/usr/share/fonts/TTF/DejaVuSans.ttf",
  "/usr/share/fonts/dejavu/DejaVuSans.ttf",
  "C:\\Windows\\Fonts\\arial.ttf"
];

/** Prüft eine Ingest-Adresse. Nur rtmp:// und rtmps://, keine Zugangsdaten in der URL. */
export function normalizeIngestUrl(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  let url;
  try { url = new URL(text); } catch { throw new Error("Die Server-Adresse ist keine gültige URL."); }
  if (!["rtmp:", "rtmps:"].includes(url.protocol)) throw new Error("Die Server-Adresse muss mit rtmp:// oder rtmps:// beginnen.");
  if (url.username || url.password || url.search || url.hash) throw new Error("Die Server-Adresse darf keine Zugangsdaten, Parameter oder Anker enthalten.");
  if (!url.hostname) throw new Error("Die Server-Adresse braucht einen Hostnamen.");
  return text.replace(/\/+$/, "");
}

/** Streamschlüssel: nur unauffällige Zeichen, damit nichts in die ffmpeg-Ausgabe-Syntax rutscht. */
export function normalizeStreamKey(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  if (!/^[A-Za-z0-9_\-.?=&]{8,256}$/.test(text)) throw new Error("Der Streamschlüssel enthält unerwartete Zeichen oder ist zu kurz.");
  return text;
}

export function maskStreamKey(key) {
  return key ? `••••${String(key).slice(-4)}` : "";
}

export function defaultLiveSettings() {
  return {
    videoKbps: LIVE_LIMITS.defaultVideoKbps,
    destinations: Object.fromEntries(Object.entries(LIVE_DESTINATIONS).map(([id, info]) => [id, { enabled: false, ingestUrl: info.defaultIngestUrl, streamKey: "" }]))
  };
}

export function normalizeLiveSettings(raw, previous = defaultLiveSettings()) {
  const next = { videoKbps: previous.videoKbps, destinations: {} };
  const kbps = Number(raw?.videoKbps);
  if (raw?.videoKbps !== undefined) {
    if (!Number.isFinite(kbps)) throw new Error("Ungültige Videobitrate.");
    next.videoKbps = Math.round(Math.min(LIVE_LIMITS.maxVideoKbps, Math.max(LIVE_LIMITS.minVideoKbps, kbps)));
  }
  for (const id of Object.keys(LIVE_DESTINATIONS)) {
    const before = previous.destinations?.[id] || defaultLiveSettings().destinations[id];
    const input = raw?.destinations?.[id] || {};
    const entry = { ...before };
    if (input.enabled !== undefined) entry.enabled = input.enabled === true;
    if (input.ingestUrl !== undefined) entry.ingestUrl = normalizeIngestUrl(input.ingestUrl);
    if (input.clearStreamKey === true) entry.streamKey = "";
    else if (typeof input.streamKey === "string" && input.streamKey.trim()) entry.streamKey = normalizeStreamKey(input.streamKey);
    next.destinations[id] = entry;
  }
  return next;
}

/** Was der Browser sehen darf: Schlüssel nur maskiert. */
export function publicLiveSettings(settings) {
  return {
    videoKbps: settings.videoKbps,
    destinations: Object.fromEntries(Object.entries(settings.destinations).map(([id, entry]) => [id, {
      label: LIVE_DESTINATIONS[id].label, enabled: entry.enabled, ingestUrl: entry.ingestUrl,
      hasStreamKey: Boolean(entry.streamKey), streamKeyMasked: maskStreamKey(entry.streamKey)
    }]))
  };
}

export function readyDestinations(settings) {
  return Object.entries(settings.destinations)
    .filter(([, entry]) => entry.enabled && entry.ingestUrl && entry.streamKey)
    .map(([id, entry]) => ({ id, label: LIVE_DESTINATIONS[id].label, url: `${entry.ingestUrl}/${entry.streamKey}`, key: entry.streamKey }));
}

export function redactSecrets(text, secrets) {
  let out = String(text ?? "");
  for (const secret of secrets) if (secret && secret.length >= 4) out = out.split(secret).join(maskStreamKey(secret));
  return out;
}

/**
 * Pfade landen als Option im ffmpeg-Filtergraphen. Statt mehrstufig zu maskieren,
 * werden nur Pfade aus unkritischen Zeichen akzeptiert; sonst leerer String.
 */
export function safeFilterPath(value) {
  const text = String(value ?? "");
  return /^[A-Za-z0-9_\/.\- ]+$/.test(text) && !text.includes(" ") ? text : "";
}

export function wrapText(text, maxLine = 100, maxLines = 2) {
  const words = String(text ?? "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines = [];
  let line = "";
  for (const word of words) {
    if (!line) line = word;
    else if ((line + " " + word).length <= maxLine) line += " " + word;
    else { lines.push(line); line = word; }
    if (lines.length === maxLines) break;
  }
  if (line && lines.length < maxLines) lines.push(line);
  const used = lines.join(" ").length;
  if (used < words.join(" ").length && lines.length) lines[lines.length - 1] = lines[lines.length - 1].slice(0, maxLine - 1).replace(/\s+\S*$/, "") + " …";
  return lines.map(entry => entry.slice(0, maxLine)).join("\n");
}

export function lowerThirdText(entry) {
  return [
    entry.title ? `Titel: ${entry.title}` : "",
    entry.source ? `Quelle: ${entry.source}` : "",
    entry.creator ? `Urheber: ${entry.creator}` : "",
    entry.license ? `Lizenz: ${entry.license}` : "",
    entry.attribution && entry.attribution !== entry.creator ? `Attribution: ${entry.attribution}` : ""
  ].filter(Boolean).join("  ·  ");
}

export function findFontFile(candidates = FONT_CANDIDATES) {
  return candidates.find(candidate => { try { return existsSync(candidate); } catch { return false; } }) || "";
}

function drawText({ textFile, fontFile, size, x, y, box = false, enable = "" }) {
  const parts = [
    safeFilterPath(fontFile) ? `fontfile=${safeFilterPath(fontFile)}` : "",
    `textfile=${safeFilterPath(textFile)}`, "expansion=none", "fontcolor=white", `fontsize=${size}`,
    `x=${x}`, `y=${y}`, "line_spacing=6",
    box ? "box=1:boxcolor=black@0.62:boxborderw=14" : "shadowcolor=black@0.8:shadowx=2:shadowy=2",
    enable ? `enable='${enable}'` : ""
  ].filter(Boolean);
  return `drawtext=${parts.join(":")}`;
}

/** ffmpeg-Argumente für einen Clip mit Einblendungen. */
export function buildClipArgs({ input, isRemote, hasAudio, offsetSeconds, videoKbps, fontFile, titleFile, creditFile }) {
  const { width, height, fps, audioKbps, titleSeconds } = LIVE_LIMITS;
  const filters = [
    `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
    `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black`, `fps=${fps}`, "format=yuv420p"
  ];
  if (titleFile) filters.push(drawText({ textFile: titleFile, fontFile, size: 34, x: 40, y: 36, box: true, enable: `lt(t,${titleSeconds})` }));
  if (creditFile) filters.push(drawText({ textFile: creditFile, fontFile, size: 22, x: 40, y: "h-th-40", box: true }));
  const args = ["-hide_banner", "-nostdin", "-loglevel", "error"];
  if (isRemote) args.push("-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "5", "-rw_timeout", "20000000");
  args.push("-re", "-i", input);
  if (!hasAudio) args.push("-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo");
  args.push("-filter_complex", `[0:v:0]${filters.join(",")}[v]`, "-map", "[v]", "-map", hasAudio ? "0:a:0" : "1:a:0");
  if (!hasAudio) args.push("-shortest");
  args.push(...encoderArgs(videoKbps), "-output_ts_offset", offsetSeconds.toFixed(3), "-muxdelay", "0", "-muxpreload", "0", "-mpegts_flags", "+initial_discontinuity", "-f", "mpegts", "pipe:1");
  return args;
}

/** ffmpeg-Argumente für den Themenwechsel-Bumper „Blase gebrochen: alt → neu“. */
export function buildBumperArgs({ offsetSeconds, videoKbps, fontFile, headlineFile, topicsFile }) {
  const { width, height, fps, bumperSeconds } = LIVE_LIMITS;
  const filters = [
    drawText({ textFile: headlineFile, fontFile, size: 56, x: "(w-tw)/2", y: "h/2-90" }),
    drawText({ textFile: topicsFile, fontFile, size: 34, x: "(w-tw)/2", y: "h/2+10" }),
    `drawbox=x=(iw-600)/2:y=ih/2+90:w=600*t/${bumperSeconds}:h=6:color=white@0.9:t=fill`
  ];
  return ["-hide_banner", "-nostdin", "-loglevel", "error",
    "-re", "-f", "lavfi", "-i", `color=c=0x0d1220:s=${width}x${height}:r=${fps}:d=${bumperSeconds}`,
    "-f", "lavfi", "-i", `anullsrc=r=44100:cl=stereo`,
    "-filter_complex", `[0:v]${filters.join(",")},format=yuv420p[v]`, "-map", "[v]", "-map", "1:a", "-t", String(bumperSeconds),
    ...encoderArgs(videoKbps), "-output_ts_offset", offsetSeconds.toFixed(3), "-muxdelay", "0", "-muxpreload", "0", "-mpegts_flags", "+initial_discontinuity", "-f", "mpegts", "pipe:1"];
}

function encoderArgs(videoKbps) {
  const { fps, audioKbps } = LIVE_LIMITS;
  return ["-c:v", "libx264", "-preset", "veryfast", "-tune", "zerolatency", "-profile:v", "main", "-pix_fmt", "yuv420p",
    "-b:v", `${videoKbps}k`, "-maxrate", `${videoKbps}k`, "-bufsize", `${videoKbps * 2}k`,
    "-g", String(fps * 2), "-keyint_min", String(fps * 2), "-sc_threshold", "0",
    "-c:a", "aac", "-b:a", `${audioKbps}k`, "-ar", "44100", "-ac", "2"];
}

/** Weiterleitung an alle Ziele ohne neue Kodierung; ein ausfallendes Ziel stoppt die anderen nicht. */
export function buildRelayArgs(destinations) {
  const targets = destinations.map(destination => `[f=flv:onfail=ignore:flvflags=no_duration_filesize]${destination.url.replace(/[|\[\]]/g, "")}`).join("|");
  return ["-hide_banner", "-nostdin", "-loglevel", "warning", "-fflags", "+genpts+igndts", "-f", "mpegts", "-i", "pipe:0",
    "-map", "0:v", "-map", "0:a", "-c", "copy", "-tag:v", "7", "-tag:a", "10", "-bsf:a", "aac_adtstoasc", "-f", "tee", targets];
}

/**
 * Steuert eine Live-Sendung.
 * deps.nextEntry(previousId) → { id, title, topic, input, isRemote, source, creator, license, attribution } | null
 * deps.overlays() → { lowerThirdEnabled, bumperEnabled }
 */
export function createLiveStreamManager(deps) {
  const spawn = deps.spawn || nodeSpawn;
  const ffmpegPath = deps.ffmpegPath || process.env.FFMPEG_PATH || "ffmpeg";
  const ffprobePath = deps.ffprobePath || process.env.FFPROBE_PATH || (ffmpegPath.endsWith("ffmpeg") ? ffmpegPath.replace(/ffmpeg$/, "ffprobe") : "ffprobe");
  const fontFile = deps.fontFile ?? findFontFile();
  const now = deps.now || (() => Date.now());
  let state = idleState();
  let relay = null;
  let clip = null;
  let secrets = [];
  let tempDir = "";
  let runToken = 0;
  let skipRequested = false;
  const log = [];

  function idleState() {
    return { status: "idle", startedAt: null, destinations: [], current: null, lastTopic: "", clipsPlayed: 0, lastError: "", stoppedAt: null };
  }
  function note(line) {
    const text = redactSecrets(String(line).trim(), secrets).slice(0, 400);
    if (!text || /Non-monotonic DTS|^\[tee @ [^\]]*\]$|changing to \d+\. This may result/.test(text)) return;
    log.push(`${new Date(now()).toISOString()} ${text}`);
    if (log.length > 60) log.shift();
  }
  function status() {
    return { ...state, current: state.current ? { ...state.current } : null, log: [...log], fontFound: Boolean(fontFile) };
  }

  async function checkFfmpeg() {
    return new Promise(resolve => {
      let child;
      try { child = spawn(ffmpegPath, ["-hide_banner", "-version"], { stdio: ["ignore", "pipe", "ignore"] }); }
      catch { resolve({ available: false }); return; }
      let out = "";
      child.stdout?.on("data", chunk => { out += chunk; });
      child.on("error", () => resolve({ available: false }));
      child.on("close", code => resolve({ available: code === 0, version: (out.match(/ffmpeg version (\S+)/) || [])[1] || "" }));
    });
  }

  async function probeHasAudio(input) {
    return new Promise(resolve => {
      let child;
      try { child = spawn(ffprobePath, ["-v", "error", "-rw_timeout", "15000000", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", input], { stdio: ["ignore", "pipe", "ignore"] }); }
      catch { resolve(true); return; }
      let out = "";
      const timer = setTimeout(() => { child.kill("SIGKILL"); }, 25_000);
      child.stdout?.on("data", chunk => { out += chunk; });
      child.on("error", () => { clearTimeout(timer); resolve(true); });
      child.on("close", () => { clearTimeout(timer); resolve(out.trim().length > 0); });
    });
  }

  function startRelay(destinations) {
    const child = spawn(ffmpegPath, buildRelayArgs(destinations), { stdio: ["pipe", "ignore", "pipe"] });
    child.stderr?.setEncoding?.("utf8");
    child.stderr?.on("data", chunk => String(chunk).split("\n").forEach(note));
    child.stdin?.on("error", () => {});
    return child;
  }

  function runSegment(args, token) {
    return new Promise(resolve => {
      if (token !== runToken || !relay) { resolve({ ok: false, stopped: true }); return; }
      const offsetIndex = args.indexOf("-output_ts_offset");
      const offset = offsetIndex >= 0 ? Number(args[offsetIndex + 1]) : 0;
      const startedWall = now();
      const child = spawn(ffmpegPath, args, { stdio: ["ignore", "pipe", "pipe"] });
      clip = child;
      let stderr = "";
      child.stderr?.setEncoding?.("utf8");
      child.stderr?.on("data", chunk => { stderr = (stderr + chunk).slice(-2000); });
      child.stdout?.on("data", chunk => {
        if (relay?.stdin && !relay.stdin.destroyed && relay.stdin.writable) {
          const ok = relay.stdin.write(chunk);
          if (!ok) { child.stdout.pause(); relay.stdin.once("drain", () => child.stdout.resume()); }
        }
      });
      child.on("error", error => { clip = null; resolve({ ok: false, error: error.message }); });
      child.on("close", code => {
        clip = null;
        segmentFloor = Math.max(segmentFloor, offset + (now() - startedWall) / 1000 + 0.5);
        if (stderr.trim()) note(stderr);
        resolve({ ok: code === 0, code, stopped: token !== runToken });
      });
    });
  }

  async function writeTextFile(name, text) {
    const file = path.join(tempDir, name);
    await fs.writeFile(file, text, "utf8");
    return file;
  }

  async function loop(token) {
    let previousId = null;
    let failuresInRow = 0;
    while (token === runToken && relay) {
      const entry = await deps.nextEntry(previousId);
      if (token !== runToken) return;
      if (!entry) { await finish("error", "Keine freigegebenen Videos auf der Sendeliste. Live-Sendung beendet."); return; }
      const overlays = deps.overlays?.() || { lowerThirdEnabled: true, bumperEnabled: true };
      const topic = entry.topic || "Freigegebenes Programm";
      if (overlays.bumperEnabled && state.lastTopic && state.lastTopic !== topic) {
        const headlineFile = await writeTextFile("bumper-headline.txt", "Blase gebrochen");
        const topicsFile = await writeTextFile("bumper-topics.txt", wrapText(`${state.lastTopic} → ${topic}`, 60, 1));
        state.current = { id: null, title: "Bumper", topic, startedAt: new Date(now()).toISOString() };
        await runSegment(buildBumperArgs({ offsetSeconds: elapsed(), videoKbps: deps.settings().videoKbps, fontFile, headlineFile, topicsFile }), token);
        if (token !== runToken) return;
      }
      state.current = { id: entry.id, title: entry.title, topic, startedAt: new Date(now()).toISOString() };
      state.lastTopic = topic;
      const hasAudio = await probeHasAudio(entry.input);
      if (token !== runToken) return;
      const titleFile = await writeTextFile("title.txt", wrapText(entry.title || "Freigegebener Clip", 60, 2));
      const creditText = overlays.lowerThirdEnabled ? wrapText(lowerThirdText(entry), 105, 2) : "";
      const creditFile = creditText ? await writeTextFile("credit.txt", creditText) : "";
      skipRequested = false;
      const result = await runSegment(buildClipArgs({ input: entry.input, isRemote: entry.isRemote, hasAudio, offsetSeconds: elapsed(), videoKbps: deps.settings().videoKbps, fontFile, titleFile, creditFile }), token);
      if (token !== runToken) return;
      previousId = entry.id;
      if (result.ok || skipRequested) { failuresInRow = 0; state.clipsPlayed += 1; }
      else {
        failuresInRow += 1;
        note(`Clip „${entry.title}“ konnte nicht gesendet werden (Code ${result.code ?? result.error}). Weiter mit dem nächsten.`);
        if (failuresInRow >= 3) { await finish("error", "Drei Clips hintereinander ließen sich nicht abspielen. Live-Sendung beendet."); return; }
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
    }
  }

  // Zeitstempel der Teile müssen lückenlos steigen: frühestens nach dem Ende des letzten Teils.
  let segmentFloor = 0;
  function elapsed() {
    const wall = state.startedAt ? Math.max(0, (now() - Date.parse(state.startedAt)) / 1000) : 0;
    return Math.max(wall, segmentFloor) + 0.5;
  }

  async function finish(statusValue, message = "") {
    runToken += 1;
    const oldClip = clip; const oldRelay = relay;
    clip = null; relay = null;
    oldClip?.kill("SIGTERM");
    if (oldRelay) {
      try { oldRelay.stdin?.end(); } catch {}
      const timer = setTimeout(() => oldRelay.kill("SIGKILL"), 5000);
      oldRelay.once?.("close", () => clearTimeout(timer));
    }
    if (tempDir) { await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {}); tempDir = ""; }
    state = { ...state, status: statusValue === "error" ? "error" : "idle", current: null, lastError: message, stoppedAt: new Date(now()).toISOString() };
    if (message) note(message);
    secrets = [];
  }

  return {
    status,
    checkFfmpeg,
    async start() {
      if (["starting", "live"].includes(state.status)) throw Object.assign(new Error("Die Live-Sendung läuft bereits."), { statusCode: 409 });
      const destinations = readyDestinations(deps.settings());
      if (!destinations.length) throw Object.assign(new Error("Kein Ziel ist eingerichtet. Aktiviere Twitch oder Kick und hinterlege Server-Adresse und Streamschlüssel."), { statusCode: 400 });
      const ffmpeg = await checkFfmpeg();
      if (!ffmpeg.available) throw Object.assign(new Error("ffmpeg wurde nicht gefunden. Installiere es (macOS: „brew install ffmpeg“) oder setze FFMPEG_PATH."), { statusCode: 503 });
      secrets = destinations.map(destination => destination.key);
      log.length = 0;
      tempDir = await fs.mkdtemp(path.join(safeFilterPath(os.tmpdir()) ? os.tmpdir() : (deps.tempRoot || os.tmpdir()), "nighttv-live-"));
      if (!safeFilterPath(tempDir)) { await fs.rm(tempDir, { recursive: true, force: true }); tempDir = ""; throw Object.assign(new Error("Der Ordner für temporäre Dateien enthält Sonderzeichen. Setze TMPDIR auf einen einfachen Pfad."), { statusCode: 500 }); }
      segmentFloor = 0;
      state = { ...idleState(), status: "live", startedAt: new Date(now()).toISOString(), destinations: destinations.map(({ id, label }) => ({ id, label })) };
      const token = ++runToken;
      relay = startRelay(destinations);
      relay.on("error", error => { if (token === runToken) finish("error", `Weiterleitung konnte nicht starten: ${error.message}`); });
      relay.on("close", code => { if (token === runToken) finish("error", `Verbindung zu den Plattformen beendet (Code ${code}). Streamschlüssel und Server-Adresse prüfen.`); });
      note(`Live gestartet: ${destinations.map(destination => destination.label).join(" + ")}`);
      loop(token).catch(error => { if (token === runToken) finish("error", error.message); });
      return status();
    },
    async stop() {
      if (!["starting", "live"].includes(state.status)) return status();
      await finish("idle", "Live-Sendung vom Nutzer beendet.");
      return status();
    },
    skip() {
      if (state.status !== "live" || !clip) return false;
      skipRequested = true;
      clip.kill("SIGTERM");
      return true;
    },
    shutdown() { if (["starting", "live"].includes(state.status)) finish("idle", "Server wird beendet."); }
  };
}
