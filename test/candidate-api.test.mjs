import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("manual imports are disabled while existing media and rights gates remain protected", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "night-tv-candidates-"));
  const child = spawn(process.execPath, ["server.mjs"], {
    cwd: root,
    env: { ...process.env, DATA_DIR: dataDir, PORT: "0" },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  const baseReady = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Server did not start: ${output}`)), 5000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", chunk => {
      output += chunk;
      const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) { clearTimeout(timeout); resolve(`http://127.0.0.1:${match[1]}`); }
    });
    child.once("error", error => { clearTimeout(timeout); reject(error); });
    child.once("exit", code => { if (!output.includes("http://127.0.0.1:")) { clearTimeout(timeout); reject(new Error(`Server exited ${code}: ${output}`)); } });
  });
  t.after(async () => {
    child.kill("SIGTERM");
    await Promise.race([once(child, "exit"), new Promise(resolve => setTimeout(resolve, 1500))]);
    await rm(dataDir, { recursive: true, force: true });
  });
  const base = await baseReady;
  const broadcastPage = await fetch(`${base}/broadcast`);
  assert.equal(broadcastPage.status, 200);
  assert.match(await broadcastPage.text(), /id="player"/);
  assert.match(await (await fetch(`${base}/broadcast`)).text(), /id="broadcast-title"/);
  assert.match(await (await fetch(`${base}/broadcast`)).text(), /id="broadcast-skip"/);
  const emptyFeed = await (await fetch(`${base}/api/broadcast`)).json();
  assert.deepEqual(emptyFeed.items, [], "empty and unapproved libraries stay out of the broadcast feed");
  assert.equal(emptyFeed.playback.status, "stopped");
  assert.equal(emptyFeed.playback.itemId, null);
  assert.equal(emptyFeed.playback.currentTime, 0);
  const emptyStart = await fetch(`${base}/api/playback`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "playing" }) });
  assert.equal((await emptyStart.json()).status, "waiting", "starting with no approved media enters standby immediately");
  for (const status of ["waiting", "paused", "stopped"]) {
    const changed = await fetch(`${base}/api/playback`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) });
    assert.equal(changed.status, 200);
    assert.equal((await (await fetch(`${base}/api/broadcast`)).json()).playback.status, status, "broadcast sees the same playback control state");
  }
  const invalidState = await fetch(`${base}/api/playback`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "streaming-forever" }) });
  assert.equal(invalidState.status, 400);
  const homepage = await fetch(base);
  assert.equal(homepage.status, 200);
  const homepageHtml = await homepage.text();
  assert.doesNotMatch(homepageHtml, /type="file"|candidate-import-form|video-file/);
  assert.match(homepageHtml, /id="chaos-title">Lass dich überraschen\./);
  assert.match(homepageHtml, /id="chaos-button"[^>]*>Überrasch mich!/);
  assert.match(homepageHtml, /<form id="discovery-form" class="discovery-form" hidden>/);
  assert.match(homepageHtml, /台灣/);
  assert.match(homepageHtml, /discovery-results/);
  assert.match(homepageHtml, /select-all-approved/);
  assert.match(homepageHtml, /id="discovery-limit"/);
  assert.match(homepageHtml, /id="discovery-source"/);
  assert.match(homepageHtml, /viewport-fit=cover/);
  assert.match(homepageHtml, /id="toggle-manual-discovery"/);
  assert.match(homepageHtml, /id="select-cc-sources"/);
  assert.match(homepageHtml, /id="select-all-sources"/);
  assert.match(homepageHtml, /value="commons-cc" checked/);
  assert.match(homepageHtml, /value="opensource-movies" checked/);
  assert.match(homepageHtml, /value="fedflix" checked/);
  assert.match(homepageHtml, /value="commons" checked/);
  assert.match(homepageHtml, /value="internet-archive" checked/);
  assert.match(homepageHtml, /value="prelinger" checked/);
  assert.match(homepageHtml, /value="blender-open-movies" checked/);
  assert.match(homepageHtml, /value="nasa" checked/);
  assert.match(homepageHtml, /NASA · MP4 &amp; Rechteprüfung je Asset/);
  assert.match(homepageHtml, /main-section/);
  assert.match(homepageHtml, /Überrasch mich!.*unabhängig vom Alter|unabhängig vom Alter/);
  assert.match(homepageHtml, /discovery-source-status/);
  assert.match(homepageHtml, /id="discovery-passes"/);
  assert.match(homepageHtml, /id="video-type-filter"/);
  assert.match(homepageHtml, /Alle Videoarten/);
  assert.match(homepageHtml, /Titelwörter allein/);
  assert.match(homepageHtml, /Überrasch mich!/);
  assert.doesNotMatch(homepageHtml, /id="chaos-theme"|id="chaos-video-type"/);
  assert.match(homepageHtml, /id="chaos-pause"/);
  assert.match(homepageHtml, /id="chaos-all-uploads"/);
  assert.match(homepageHtml, /Zu den Funden/);
  assert.match(homepageHtml, /id="chaos-continue"/);
  assert.match(homepageHtml, /chaos-run-diagnostics/);
  assert.match(homepageHtml, /id="chaos-run-diagnostics" class="chaos-topics" hidden/);
  assert.match(homepageHtml, /<details class="panel preview-panel main-section"/);
  assert.match(homepageHtml, /data-section-id="discover"/);
  assert.match(homepageHtml, /data-section-id="review"/);
  assert.match(homepageHtml, /data-section-id="send"/);
  assert.match(homepageHtml, /CCC release_date ist nur das öffentliche Veröffentlichungsdatum, kein Upload-Zeitstempel/);
  assert.match(homepageHtml, /Broadcast-Ansicht/);
  const appScript = await fetch(`${base}/app.js`);
  const appText = await appScript.text();
  const rightsEvidenceModule = await fetch(`${base}/rights-evidence.mjs`);
  assert.equal(rightsEvidenceModule.status, 200, "the evidence prefill module imported by the app must be available");
  assert.match(await rightsEvidenceModule.text(), /getAutoRightsEvidence/);
  const blenderModule = await fetch(`${base}/blender-open-movies.mjs`);
  assert.equal(blenderModule.status, 200, "the Blender media URL validator imported by stream logic must be available");
  assert.match(await blenderModule.text(), /isSafeBlenderMediaUrl/);
  const nasaModule = await fetch(`${base}/nasa.mjs`);
  assert.equal(nasaModule.status, 200, "the NASA URL validator imported by stream logic must be available");
  const reviewModule = await fetch(`${base}/review-performance.mjs`);
  assert.equal(reviewModule.status, 200, "the review pagination module imported by the served app must be available");
  assert.match(await reviewModule.text(), /paginateReviewCandidates/);
  assert.match(appText, /Wiedergabe läuft im Broadcaster-Player/);
  assert.match(appText, /syncAdminPlayback/);
  assert.doesNotMatch(appText, /player\.src = directPlayback/);
  assert.match(appText, /Tonaufnahme-\/Tonträgerrechte/);
  assert.match(appText, /Auswahl zur Prüfung übernehmen/);
  assert.match(appText, /state\.chaosQualified\.size/);
  assert.match(appText, /requestDiscovery\(batch\.query/);
  assert.match(appText, /night-tv-main-sections-v1/);
  assert.match(appText, /Optionale Rechteangaben speichern/);
  assert.match(appText, /Keine direkte Videovorschau verfügbar/);
  assert.match(appText, /Keine direkte Videovorschau verfügbar/);
  assert.match(appText, /Quelle öffnen/);
  assert.match(appText, /buildChaosBatchPlan\(\[\], selectedDiscoverySources\(\)/);
  assert.match(appText, /\$\("#discovery-mode"\)\.value = "new-content"/);
  assert.match(appText, /\$\("#upload-window"\)\.disabled = true/);
  assert.match(appText, /explicit-all-uploads-fallback/);
  assert.match(appText, /state\.chaosPages = new Set\(\)/);
  assert.match(appText, /next\.cccGuid/);
  assert.match(appText, /Chromium blockiert automatischen Ton/);
  assert.match(appText, /retryAdminAtLowerQuality/);
  assert.match(appText, /\/api\/discover\/stage/);
  const broadcastScript = await fetch(`${base}/broadcast.js`);
  const broadcastText = await broadcastScript.text();
  assert.match(broadcastText, /srclang = "en"/);
  assert.match(broadcastText, /English/);
  assert.match(broadcastText, /playbackAlternatives/);
  assert.match(broadcastText, /attachLowerQualitySources/);
  assert.match(broadcastText, /recordMediaEvent/);
  assert.match(broadcastText, /api\/playback\/next/);
  assert.match(broadcastText, /broadcastTitle\.textContent/);
  assert.match(broadcastText, /currentTime: player\.currentTime/);
  assert.match(broadcastText, /NotAllowedError/);
  const sourceStatus = await (await fetch(`${base}/api/discovery-sources`)).json();
  assert.deepEqual(sourceStatus.sources.map(source => source.provider), ["internet-archive", "commons", "nasa", "prelinger", "ccc-media", "blender-open-movies", "commons-cc", "opensource-movies", "fedflix", "peertube"]);
  assert.equal(sourceStatus.verifiedSourceCount, 10);
  assert.equal(sourceStatus.broadcastReadyAdapters, 9);
  assert.equal(sourceStatus.cataloguedLeads, 96);
  assert.equal(sourceStatus.sources.find(source => source.provider === "nasa").discoveryOnly, false);
  assert.equal(sourceStatus.sources.find(source => source.provider === "ccc-media").discoveryOnly, false);

  for (const payload of [
    { query: "Japan", limit: 26, passes: 1 },
    { query: "Japan", limit: 10, passes: 5 }
  ]) {
    const bounded = await fetch(`${base}/api/discover`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    assert.equal(bounded.status, 400, "server enforces hard limits before making any Commons request");
  }
  const oversizedStage = await fetch(`${base}/api/discover/stage`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pageIds: Array.from({ length: 26 }, (_, index) => String(index + 1)) })
  });
  assert.equal(oversizedStage.status, 400, "each individual staging batch is limited to 25 results");
  const manualMetadataImport = await fetch(`${base}/api/candidates/import`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ schema: "bb-night-tv-candidate/v1", candidates: [{ id: "AbCdEf12345" }] })
  });
  assert.equal(manualMetadataImport.status, 410, "manual candidate-file transfers are disabled");
  const localImport = await fetch(`${base}/api/import`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: new Uint8Array([1, 2, 3]) });
  assert.equal(localImport.status, 410, "local video uploads are disabled");
  let catalog = await (await fetch(`${base}/api/catalog`)).json();
  assert.deepEqual(catalog, []);

  const catalogPath = path.join(dataDir, "catalog.json");
  await writeFile(catalogPath, "[]");
  const storedCatalog = JSON.parse(await readFile(catalogPath, "utf8"));
  const localReviewId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const localReviewFilename = "local-review-fixture.mp4";
  const localReviewBytes = Buffer.from("test-only local review media fixture");
  await writeFile(path.join(dataDir, "media", localReviewFilename), localReviewBytes);
  storedCatalog.push({ id: localReviewId, title: "Local review fixture", status: "candidate", workflowArea: "review", redistribution: false, file: localReviewFilename, contentSafety: { state: "review" }, contentReview: null, rightsReview: null });
  const commonsId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  storedCatalog.push({ id: commonsId, title: "Commons clip", genre: "night", source: "Wikimedia Commons", status: "candidate", redistribution: false, file: "", durationSeconds: 1_200, commonsPageId: 12, commonsPageUrl: "https://commons.wikimedia.org/wiki/File:Commons_clip.mp4", directMediaUrl: "https://upload.wikimedia.org/wikipedia/commons/a/a0/Commons_clip.mp4", directSources: [{ url: "https://upload.wikimedia.org/wikipedia/commons/transcoded/a/Commons_240p.webm", label: "240p.webm", bitrate: 200000, width: 426, height: 240 }, { url: "https://upload.wikimedia.org/wikipedia/commons/transcoded/a/Commons_360p.webm", label: "360p.webm", bitrate: 560000, width: 640, height: 360 }, { url: "https://upload.wikimedia.org/wikipedia/commons/a/a0/Commons_clip.mp4", label: "Original", bitrate: 4000000, isOriginal: true }, { url: "https://upload.wikimedia.org/wikipedia/commons/a/a0/Commons_4k.webm", label: "4K", bitrate: 5200000 }], selectedDirectSourceUrl: "https://upload.wikimedia.org/wikipedia/commons/transcoded/a/Commons_360p.webm", creator: "A. Creator", licenseId: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/", rightsEvidence: "https://commons.wikimedia.org/wiki/File:Commons_clip.mp4" });
  const nasaId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  storedCatalog.push({ id: nasaId, provider: "nasa", nasaId: "NASA-asset-42", title: "NASA technical preview fixture", status: "candidate", workflowArea: "review", redistribution: false, file: "", durationSeconds: 1800, originalPageUrl: "https://images.nasa.gov/details/NASA-asset-42", directMediaUrl: "https://images-assets.nasa.gov/video/asset-42~large.mp4", mime: "video/mp4", contentSafety: { state: "review" }, rightsEvidenceUrl: "", rightsHolder: "", rightsReview: null });
  const excludedId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  storedCatalog.push({ id: excludedId, provider: "commons", commonsPageId: 13, title: "Excluded Commons fixture", status: "candidate", workflowArea: "review", redistribution: false, file: "", durationSeconds: 1800, directMediaUrl: "https://upload.wikimedia.org/wikipedia/commons/b/b0/Excluded_fixture.mp4", contentSafety: { state: "review" }, contentReview: null, rightsReview: null });
  await writeFile(catalogPath, JSON.stringify(storedCatalog));
  const localReviewCatalogItem = (await (await fetch(`${base}/api/catalog`)).json()).find(item => item.id === localReviewId);
  assert.equal(localReviewCatalogItem.hasLocalFile, true, "local review candidates are discoverable without disclosing their file path");
  assert.equal("file" in localReviewCatalogItem, false);
  const localReviewMedia = await fetch(`${base}/review-media/${localReviewId}`);
  assert.equal(localReviewMedia.status, 200, "review media can be addressed by private catalog ID");
  assert.deepEqual(Buffer.from(await localReviewMedia.arrayBuffer()), localReviewBytes);
  const unsafeVariant = await fetch(`${base}/api/candidates/${commonsId}/direct-source`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: "https://attacker.example/stream.mp4" })
  });
  assert.equal(unsafeVariant.status, 400, "quality selection accepts only server-provided Commons video URLs");
  const overBudgetVariant = await fetch(`${base}/api/candidates/${commonsId}/direct-source`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: "https://upload.wikimedia.org/wikipedia/commons/a/a0/Commons_4k.webm" })
  });
  assert.equal(overBudgetVariant.status, 400, "direct sources above the 5-Mbit/s cap are rejected server-side");
  const commonsNeedsThirdPartyCheck = await fetch(`${base}/api/candidates/${commonsId}/review`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ licenseEvidence: "https://creativecommons.org/licenses/by-sa/4.0/", twitch: true, kick: true, confirmChecked: true })
  });
  assert.equal(commonsNeedsThirdPartyCheck.status, 400, "Commons videos require the explicit embedded and third-party-rights review");
  const commonsVagueEvidence = await fetch(`${base}/api/candidates/${commonsId}/review`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ licenseEvidence: "probably fine", twitch: true, kick: true, confirmChecked: true, confirmThirdPartyRights: true })
  });
  assert.equal(commonsVagueEvidence.status, 400, "vague text is not accepted as Commons rights evidence");
  const unconfirmedContentReview = await fetch(`${base}/api/candidates/${commonsId}/content-review`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ outcome: "safe", confirmFullContentReviewed: false })
  });
  assert.equal(unconfirmedContentReview.status, 400, "the full audiovisual review must be explicitly confirmed");
  const contentReview = await fetch(`${base}/api/candidates/${commonsId}/content-review`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ outcome: "safe", confirmFullContentReviewed: true, note: "complete remote audiovisual review" })
  });
  assert.equal(contentReview.status, 200);
  assert.equal((await contentReview.json()).playable, false, "content review alone does not replace the separate rights check");
  const excludedReview = await fetch(`${base}/api/candidates/${excludedId}/content-review`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ outcome: "exclude", confirmFullContentReviewed: false, note: "Inhalt passt nicht ins Programm" })
  });
  assert.equal(excludedReview.status, 200, "excluding during viewing immediately archives the candidate");
  assert.equal((await excludedReview.json()).discoveryDisposition, "rejected");
  let excludedRecord = (await (await fetch(`${base}/api/catalog`)).json()).find(item => item.id === excludedId);
  assert.equal(excludedRecord.workflowArea, "archive");
  assert.equal(excludedRecord.archiveReason, "rejected");
  assert.equal(excludedRecord.contentReview.outcome, "excluded");
  const excludedCannotBeRestored = await fetch(`${base}/api/candidates/${excludedId}/content-review`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ outcome: "safe", confirmFullContentReviewed: true })
  });
  assert.equal(excludedCannotBeRestored.status, 409, "excluded candidates stay out of subsequent reviews");
  const commonsApproved = await fetch(`${base}/api/candidates/${commonsId}/review`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ licenseEvidence: "https://creativecommons.org/licenses/by-sa/4.0/", reviewNote: "Audio and embedded content checked", twitch: true, kick: true, confirmChecked: true, confirmThirdPartyRights: true })
  });
  assert.equal(commonsApproved.status, 200);
  assert.equal((await commonsApproved.json()).playable, true);
  const nasaOriginalIsNotEvidence = await fetch(`${base}/api/candidates/${nasaId}/review`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rightsEvidenceUrl: "https://images.nasa.gov/details/NASA-asset-42", rightsHolder: "NASA", twitch: true, kick: true, confirmChecked: true, confirmThirdPartyRights: true })
  });
  assert.equal(nasaOriginalIsNotEvidence.status, 400, "the original page cannot be submitted as a rights-evidence link");
  const nasaContentReview = await fetch(`${base}/api/candidates/${nasaId}/content-review`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ outcome: "safe", confirmFullContentReviewed: true })
  });
  assert.equal(nasaContentReview.status, 200, "a direct NASA MP4 can use the normal technical and audiovisual preview gate");
  const nasaNoPlatformRights = await fetch(`${base}/api/candidates/${nasaId}/review`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ twitch: true, kick: false, confirmChecked: true, confirmThirdPartyRights: true })
  });
  assert.equal(nasaNoPlatformRights.status, 400, "without explicit Twitch and Kick confirmation, review stays blocked");
  const nasaApproved = await fetch(`${base}/api/candidates/${nasaId}/review`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ originalPageUrl: "https://images.nasa.gov/details/NASA-asset-42", rightsNote: "Rechte anhand des NASA-Asset-Hinweises geprüft", twitch: true, kick: true, confirmChecked: true, confirmThirdPartyRights: true })
  });
  assert.equal(nasaApproved.status, 200);
  assert.equal((await nasaApproved.json()).playable, true);
  const nasaRecord = (await (await fetch(`${base}/api/catalog`)).json()).find(item => item.id === nasaId);
  assert.equal(nasaRecord.rightsEvidenceUrl, "", "a user may approve without entering a rights-evidence URL");
  assert.equal(nasaRecord.rightsReview.evidenceProvided, false);
  assert.equal(nasaRecord.rightsReview.userRightsAttested, true);
  const startWithoutSendList = await fetch(`${base}/api/playback`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "playing" }) });
  assert.equal((await startWithoutSendList.json()).status, "waiting", "approved items do not enter broadcast before the explicit send-list action");
  assert.deepEqual((await (await fetch(`${base}/api/broadcast`)).json()).items, []);
  const addToSendList = await fetch(`${base}/api/candidates/${commonsId}/send-list`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal(addToSendList.status, 200);
  assert.equal((await addToSendList.json()).workflowArea, "send-list");
  const sendListCatalogItem = (await (await fetch(`${base}/api/catalog`)).json()).find(item => item.id === commonsId);
  assert.equal(sendListCatalogItem.playable, true);
  assert.equal(sendListCatalogItem.workflowArea, "send-list");
  const broadcastFeed = await (await fetch(`${base}/api/broadcast`)).json();
  assert.equal(broadcastFeed.items.length, 1);
  assert.deepEqual(broadcastFeed.items[0], {
    id: commonsId, title: "Commons clip", genre: "night", mediaUrl: "https://upload.wikimedia.org/wikipedia/commons/transcoded/a/Commons_360p.webm",
    playbackAlternatives: [{ url: "https://upload.wikimedia.org/wikipedia/commons/transcoded/a/Commons_240p.webm", label: "240p.webm", bitrate: 200000 }], captionsUrl: "",
    videoType: "unknown", videoTypeLabel: "Unbekannt", streamMode: "direct-https", sourceLabel: "360p.webm", estimatedBitrate: 560000, width: 640, height: 360,
    creator: "A. Creator", license: "CC BY-SA 4.0 · https://creativecommons.org/licenses/by-sa/4.0/"
  });
  const addNasaToSendList = await fetch(`${base}/api/candidates/${nasaId}/send-list`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal(addNasaToSendList.status, 200);
  const broadcastWithNasa = await (await fetch(`${base}/api/broadcast`)).json();
  const nasaBroadcastItem = broadcastWithNasa.items.find(item => item.id === nasaId);
  assert.equal(nasaBroadcastItem.mediaUrl, "https://images-assets.nasa.gov/video/asset-42~large.mp4");
  assert.equal(nasaBroadcastItem.streamMode, "direct-https");
  assert.equal(nasaBroadcastItem.sourceLabel, "NASA MP4");
  const currentSession = await (await fetch(`${base}/api/playback`)).json();
  const currentPlayback = await fetch(`${base}/api/playback`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "playing", itemId: commonsId, currentTime: 1200 }) });
  assert.equal(currentPlayback.status, 200);
  const endEventId = "natural-end-transition-1";
  const nextAtEndBody = JSON.stringify({ shuffle: true, eventId: endEventId, sessionId: currentSession.sessionId });
  const nextAtEnd = await fetch(`${base}/api/playback/next`, { method: "POST", headers: { "Content-Type": "application/json" }, body: nextAtEndBody });
  const nextAtEndResult = await nextAtEnd.json();
  assert.equal(nextAtEndResult.item.id, nasaId, "the shared transition chooses a different approved item after the current video ends");
  assert.equal(nextAtEndResult.playback.currentTime, 0, "the next video starts at the beginning");
  const retriedEndEvent = await fetch(`${base}/api/playback/next`, { method: "POST", headers: { "Content-Type": "application/json" }, body: nextAtEndBody });
  assert.equal((await retriedEndEvent.json()).item.id, nasaId, "retrying the same transition event cannot skip a second video");
  await fetch(`${base}/api/playback`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "stopped" }) });
  const nasaBackToLibrary = await fetch(`${base}/api/candidates/${nasaId}/library`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal(nasaBackToLibrary.status, 200);
  const played = await fetch(`${base}/api/media/${commonsId}/played`, { method: "POST" });
  assert.equal(played.status, 200);
  assert.equal((await played.json()).discoveryDisposition, "used");
  const usedCatalogItem = (await (await fetch(`${base}/api/catalog`)).json()).find(item => item.id === commonsId);
  assert.equal(usedCatalogItem.discoveryDisposition, "used", "directly played Commons entries are persisted for future search filtering");
  assert.equal(usedCatalogItem.playCount, 1);
  const networkIssue = await fetch(`${base}/api/media/${commonsId}/playback-error`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "network", detail: "temporary timeout" }) });
  assert.equal(networkIssue.status, 200);
  assert.equal((await networkIssue.json()).transient, true);
  assert.equal((await (await fetch(`${base}/api/catalog`)).json()).find(item => item.id === commonsId).playable, true, "a transient network error does not revoke the saved approval");
  const failure = await fetch(`${base}/api/media/${commonsId}/playback-error`, { method: "POST" });
  assert.equal(failure.status, 200);
  assert.equal((await (await fetch(`${base}/api/catalog`)).json()).find(item => item.id === commonsId).playable, false);
  const feedAfterFailure = await (await fetch(`${base}/api/broadcast`)).json();
  assert.deepEqual(feedAfterFailure.items, [], "a failed clip disappears from the broadcast feed after it is blocked");
  const emptyNextSession = await (await fetch(`${base}/api/playback`)).json();
  const noNext = await fetch(`${base}/api/playback/next`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shuffle: true, eventId: "natural-end-no-next", sessionId: emptyNextSession.sessionId }) });
  const noNextResult = await noNext.json();
  assert.equal(noNextResult.item, null);
  assert.equal(noNextResult.playback.status, "waiting", "an empty playlist clears the ended item instead of refreshing it back into playback");
  assert.equal(noNextResult.playback.itemId, null);
  const deleteWithoutConfirmation = await fetch(`${base}/api/candidates/${localReviewId}/delete`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal(deleteWithoutConfirmation.status, 400, "deleting a saved record needs explicit confirmation");
  assert.equal((await readFile(path.join(dataDir, "media", localReviewFilename))).equals(localReviewBytes), true, "a rejected delete keeps local media intact");
  const confirmedDelete = await fetch(`${base}/api/candidates/${localReviewId}/delete`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmed: true }) });
  assert.equal(confirmedDelete.status, 200);
  assert.equal((await (await fetch(`${base}/api/catalog`)).json()).some(item => item.id === localReviewId), false);
  await assert.rejects(readFile(path.join(dataDir, "media", localReviewFilename)), { code: "ENOENT" }, "confirmed delete removes the associated local media file");
});
