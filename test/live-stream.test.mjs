import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import {
  buildBumperArgs, buildClipArgs, buildRelayArgs, createLiveStreamManager, defaultLiveSettings, lowerThirdText,
  maskStreamKey, normalizeIngestUrl, normalizeLiveSettings, normalizeStreamKey, publicLiveSettings, readyDestinations,
  redactSecrets, safeFilterPath, wrapText
} from "../src/live-stream.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;

test("live settings accept only rtmp(s) ingest URLs and plain stream keys", () => {
  assert.equal(normalizeIngestUrl("rtmp://live.twitch.tv/app/"), "rtmp://live.twitch.tv/app");
  assert.equal(normalizeIngestUrl("rtmps://abc.global-contribute.live-video.net/app"), "rtmps://abc.global-contribute.live-video.net/app");
  assert.throws(() => normalizeIngestUrl("https://twitch.tv/app"), /rtmp/);
  assert.throws(() => normalizeIngestUrl("rtmp://user:pw@host/app"), /Zugangsdaten/);
  assert.throws(() => normalizeIngestUrl("file:///etc/passwd"), /rtmp/);
  assert.equal(normalizeStreamKey(" live_123456_abcDEF "), "live_123456_abcDEF");
  assert.throws(() => normalizeStreamKey("key|other"), /unerwartete/);
  assert.throws(() => normalizeStreamKey("short"), /unerwartete/);
});

test("stream keys never leave the server unmasked and can be cleared", () => {
  let settings = normalizeLiveSettings({ destinations: { twitch: { enabled: true, streamKey: "live_123456_secretKEY" } } }, defaultLiveSettings());
  const visible = JSON.stringify(publicLiveSettings(settings));
  assert.doesNotMatch(visible, /secret/);
  assert.match(visible, /••••tKEY/);
  assert.equal(readyDestinations(settings).length, 1);
  assert.equal(readyDestinations(settings)[0].url, "rtmp://live.twitch.tv/app/live_123456_secretKEY");
  // Leeres Schlüsselfeld überschreibt den gespeicherten Schlüssel nicht.
  settings = normalizeLiveSettings({ destinations: { twitch: { streamKey: "" } } }, settings);
  assert.equal(settings.destinations.twitch.streamKey, "live_123456_secretKEY");
  settings = normalizeLiveSettings({ destinations: { twitch: { clearStreamKey: true } } }, settings);
  assert.equal(readyDestinations(settings).length, 0);
  assert.equal(redactSecrets("rtmp://x/app/live_123456_secretKEY failed", ["live_123456_secretKEY"]), `rtmp://x/app/${maskStreamKey("live_123456_secretKEY")} failed`);
  assert.equal(normalizeLiveSettings({ videoKbps: 99999 }).videoKbps, 6000);
});

test("ffmpeg arguments carry overlays, fixed 720p output and relay to every destination", () => {
  const clip = buildClipArgs({ input: "https://archive.org/download/x/x.mp4", isRemote: true, hasAudio: false, offsetSeconds: 12.5, videoKbps: 3000, fontFile: "/fonts/a.ttf", titleFile: "/tmp/t.txt", creditFile: "/tmp/c.txt" });
  const graph = clip[clip.indexOf("-filter_complex") + 1];
  assert.match(graph, /scale=1280:720/);
  assert.match(graph, /textfile=\/tmp\/t\.txt.*enable='lt\(t,10\)'/);
  assert.match(graph, /textfile=\/tmp\/c\.txt/);
  assert.ok(clip.includes("anullsrc=r=44100:cl=stereo"), "silent audio is added for clips without sound");
  assert.equal(clip[clip.indexOf("-output_ts_offset") + 1], "12.500");
  assert.ok(clip.includes("-reconnect"));
  assert.ok(buildBumperArgs({ offsetSeconds: 1, videoKbps: 3000, fontFile: "", headlineFile: "/tmp/h.txt", topicsFile: "/tmp/p.txt" }).includes("6"));
  const relay = buildRelayArgs([{ url: "rtmp://a/app/k1" }, { url: "rtmps://b/app/k2" }]);
  assert.equal(relay.at(-1), "[f=flv:onfail=ignore:flvflags=no_duration_filesize]rtmp://a/app/k1|[f=flv:onfail=ignore:flvflags=no_duration_filesize]rtmps://b/app/k2");
  assert.equal(safeFilterPath("/var/tmp/x.txt"), "/var/tmp/x.txt");
  assert.equal(safeFilterPath("C:\\Fonts\\a.ttf"), "");
  assert.equal(safeFilterPath("/tmp/a:b"), "");
});

test("lower third mirrors the broadcast credit line and wraps long text", () => {
  assert.equal(lowerThirdText({ title: "T", source: "IA", creator: "C", license: "CC BY 4.0", attribution: "C" }), "Titel: T  ·  Quelle: IA  ·  Urheber: C  ·  Lizenz: CC BY 4.0");
  const wrapped = wrapText("wort ".repeat(80), 40, 2);
  assert.equal(wrapped.split("\n").length, 2);
  assert.ok(wrapped.endsWith("…"));
});

test("live manager refuses to start without destinations or ffmpeg", async () => {
  const noTargets = createLiveStreamManager({ nextEntry: async () => null, settings: () => defaultLiveSettings(), fontFile: "" });
  await assert.rejects(noTargets.start(), /Kein Ziel/);
  const settings = normalizeLiveSettings({ destinations: { twitch: { enabled: true, streamKey: "live_123456_abc" } } });
  const noFfmpeg = createLiveStreamManager({ nextEntry: async () => null, settings: () => settings, ffmpegPath: "/nonexistent/ffmpeg", fontFile: "" });
  await assert.rejects(noFfmpeg.start(), /ffmpeg wurde nicht gefunden/);
  assert.equal(noFfmpeg.status().status, "idle");
});

test("live manager sends approved clips with bumper to all destinations via real ffmpeg", { skip: !hasFfmpeg && "ffmpeg nicht installiert", timeout: 60_000 }, async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nighttv-live-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=320x240:r=25:d=1.5", "-f", "lavfi", "-i", "sine=f=440:d=1.5", "-c:v", "libx264", "-c:a", "aac", "-shortest", path.join(dir, "a.mp4")]);
  spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=s=640x360:r=30:d=1.5", "-c:v", "libx264", path.join(dir, "b.mp4")]);
  const entries = [
    { id: "a", title: "Clip A", topic: "Doku", input: path.join(dir, "a.mp4"), isRemote: false, source: "IA", creator: "A", license: "CC BY 4.0" },
    { id: "b", title: "Clip B", topic: "Doku", input: path.join(dir, "b.mp4"), isRemote: false, source: "Commons", creator: "B", license: "PD" }
  ];
  let index = 0;
  const manager = createLiveStreamManager({
    nextEntry: async () => entries[index++] || null,
    overlays: () => ({ lowerThirdEnabled: true, bumperEnabled: true }),
    settings: () => ({ videoKbps: 1000, destinations: { twitch: { enabled: true, ingestUrl: dir, streamKey: "twitch-output" }, kick: { enabled: true, ingestUrl: dir, streamKey: "kick-output" } } })
  });
  await manager.start();
  assert.equal(manager.status().status, "live");
  while (manager.status().status === "live") await new Promise(resolve => setTimeout(resolve, 200));
  await new Promise(resolve => setTimeout(resolve, 800));
  const final = manager.status();
  assert.equal(final.clipsPlayed, 2);
  assert.match(final.lastError, /Keine freigegebenen Videos/);
  for (const name of ["twitch-output", "kick-output"]) {
    const file = path.join(dir, name);
    assert.ok((await stat(file)).size > 10_000, `${name} contains the stream`);
    const probe = spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,width,height:format=duration", "-of", "json", file], { encoding: "utf8" });
    const info = JSON.parse(probe.stdout);
    assert.deepEqual(info.streams.map(stream => stream.codec_name).sort(), ["aac", "h264"]);
    assert.equal(info.streams.find(stream => stream.codec_name === "h264").width, 1280);
    assert.ok(Number(info.format.duration) >= 2.5, "both clips arrive one after another");
  }
  assert.ok(!final.log.join("\n").includes("twitch-output"), "stream keys are masked in the log");
});

test("live API masks keys, rejects cross-site requests and needs a rights confirmation", async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "night-tv-live-api-"));
  const child = spawn(process.execPath, ["server.mjs"], { cwd: root, env: { ...process.env, DATA_DIR: dataDir, PORT: "0", FFMPEG_PATH: "/nonexistent/ffmpeg" }, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  const base = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Server did not start: ${output}`)), 5000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", chunk => { output += chunk; const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)/); if (match) { clearTimeout(timeout); resolve(`http://127.0.0.1:${match[1]}`); } });
    child.once("exit", code => { clearTimeout(timeout); reject(new Error(`Server exited ${code}: ${output}`)); });
  });
  t.after(async () => {
    child.kill("SIGTERM");
    await Promise.race([once(child, "exit"), new Promise(resolve => setTimeout(resolve, 1500))]);
    await rm(dataDir, { recursive: true, force: true });
  });
  const post = (pathName, body, headers = {}) => fetch(`${base}${pathName}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });

  const crossSite = await post("/api/live/settings", { destinations: { twitch: { enabled: true, streamKey: "live_123456_evilkey" } } }, { Origin: "https://evil.example" });
  assert.equal(crossSite.status, 403);
  const textPlain = await fetch(`${base}/api/live/start`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ confirmRights: true }) });
  assert.equal(textPlain.status, 403, "simple cross-site form posts cannot start a stream");

  const saved = await post("/api/live/settings", { destinations: { twitch: { enabled: true, streamKey: "live_123456_secretKEY" }, kick: { enabled: false, ingestUrl: "rtmps://kick.example/app" } } });
  assert.equal(saved.status, 200);
  const savedText = await saved.text();
  assert.doesNotMatch(savedText, /secretKEY/);
  const state = await (await fetch(`${base}/api/live`)).json();
  assert.equal(state.settings.destinations.twitch.hasStreamKey, true);
  assert.equal(state.settings.destinations.kick.ingestUrl, "rtmps://kick.example/app");
  assert.equal(state.ffmpeg.available, false);
  assert.equal(state.status.status, "idle");

  assert.equal(state.twitchAccount.linked, false);
  const badClient = await post("/api/live/twitch/client-id", { clientId: "x y" });
  assert.equal(badClient.status, 400);
  const client = await (await post("/api/live/twitch/client-id", { clientId: "abcdefghij0123456789abcd" })).json();
  assert.equal(client.twitchAccount.clientId, "abcdefghij0123456789abcd");
  assert.equal((await post("/api/live/twitch/connect", {}, { Origin: "https://evil.example" })).status, 403);

  const invalid = await post("/api/live/settings", { destinations: { kick: { ingestUrl: "https://kick.com" } } });
  assert.equal(invalid.status, 400);
  const unconfirmed = await post("/api/live/start", {});
  assert.equal(unconfirmed.status, 400);
  assert.match((await unconfirmed.json()).error, /bestätige/);
  const noFfmpeg = await post("/api/live/start", { confirmRights: true });
  assert.equal(noFfmpeg.status, 503);
  assert.match((await noFfmpeg.json()).error, /ffmpeg/);
});
