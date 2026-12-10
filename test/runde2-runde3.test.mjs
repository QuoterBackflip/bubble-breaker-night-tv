import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

import { isPrivateOrReservedHostname, isSafePublicHttpsVideoUrl, parsePeerTubeExtraInstances } from "../src/url-safety.mjs";
import { scrapeInternetArchiveCollection } from "../src/internet-archive.mjs";
import { crawlCommonsCategory } from "../src/commons.mjs";
import { normalizeEuropeanaItem, searchEuropeanaVideos } from "../src/europeana.mjs";
import { normalizeLocItem, searchLocVideos } from "../src/loc.mjs";
import { openImagesAdapterStatus, searchOpenImages } from "../src/open-images.mjs";
import { getPeerTubeInstances } from "../src/peertube.mjs";
import { scoreCandidateForReview, rankCandidatesForReview } from "../src/candidate-ranking.mjs";
import { findRightsTemplateForSource } from "../src/rights-evidence.mjs";
import { createNightlyScheduler, normalizeScheduleConfig, shouldTriggerScheduledRun } from "../src/night-scheduler.mjs";
import { applyPollWinnerToApprovedQueue, createChatPollManager, parseTwitchIrcPrivmsg } from "../src/chat-poll.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("url-safety blocks private IPs, localhost, credentials, and non-HTTPS ports", () => {
  assert.equal(isPrivateOrReservedHostname("127.0.0.1"), true);
  assert.equal(isPrivateOrReservedHostname("10.0.0.5"), true);
  assert.equal(isPrivateOrReservedHostname("192.168.1.20"), true);
  assert.equal(isPrivateOrReservedHostname("169.254.169.254"), true);
  assert.equal(isPrivateOrReservedHostname("localhost"), true);
  assert.equal(isPrivateOrReservedHostname("media.loc.gov"), false);

  assert.equal(isSafePublicHttpsVideoUrl("https://127.0.0.1/video.mp4"), false);
  assert.equal(isSafePublicHttpsVideoUrl("http://cdn.loc.gov/video.mp4"), false);
  assert.equal(isSafePublicHttpsVideoUrl("https://user:pass@cdn.loc.gov/video.mp4"), false);
  assert.equal(isSafePublicHttpsVideoUrl("https://cdn.loc.gov:8443/video.mp4"), false);
  assert.equal(isSafePublicHttpsVideoUrl("https://cdn.loc.gov/video.mp4", { allowedHosts: ["loc.gov"] }), true);

  const parsedExtra = parsePeerTubeExtraInstances("https://video.example.org, http://localhost:3000, https://192.168.1.1");
  assert.deepEqual(parsedExtra, ["https://video.example.org"]);
});

test("scrapeInternetArchiveCollection traverses cursors via rememberKnownDiscoveryPage and skips seen cursors/items", async () => {
  const knownPages = new Set(["ia:already-seen"]);
  const mockFetch = async (url) => {
    const u = String(url);
    if (u.includes("/services/search/v1/scrape")) {
      if (!u.includes("cursor=")) {
        return new Response(JSON.stringify({
          items: [
            { identifier: "already-seen", title: "Already Seen" },
            { identifier: "ia-doc-1", title: "Space History" }
          ],
          cursor: "cursor-page-2"
        }), { status: 200 });
      }
      if (u.includes("cursor=cursor-page-2")) {
        return new Response(JSON.stringify({
          items: [{ identifier: "ia-doc-2", title: "Ocean Research" }],
          cursor: ""
        }), { status: 200 });
      }
    }
    if (u.includes("/metadata/ia-doc-1")) {
      return new Response(JSON.stringify({
        metadata: { identifier: "ia-doc-1", title: "Space History", creator: "NASA", licenseurl: "https://creativecommons.org/publicdomain/zero/1.0/" },
        files: [{ name: "space.mp4", format: "MPEG4", length: "1500", size: "150000000" }]
      }), { status: 200 });
    }
    if (u.includes("/metadata/ia-doc-2")) {
      return new Response(JSON.stringify({
        metadata: { identifier: "ia-doc-2", title: "Ocean Research", creator: "NOAA", licenseurl: "https://creativecommons.org/licenses/by/4.0/" },
        files: [{ name: "ocean.mp4", format: "MPEG4", length: "1800", size: "180000000" }]
      }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  };

  const results = await scrapeInternetArchiveCollection("science", mockFetch, { knownPages, limit: 10 });
  assert.equal(results.length, 2);
  assert.deepEqual(results.cursorsVisited, ["cursor-page-2"]);
  assert.equal(results.funnel.skippedKnown, 1);
  assert.equal(knownPages.has("ia:ia-doc-1"), true);
  assert.equal(knownPages.has("ia:ia-doc-2"), true);
});

test("crawlCommonsCategory traverses subcategories up to maxDepth 2 and excludes NC licenses", async () => {
  const knownPages = new Set();
  const mockFetch = async (url) => {
    const u = new URL(String(url));
    if (u.searchParams.get("list") === "categorymembers") {
      const cmtitle = u.searchParams.get("cmtitle");
      if (cmtitle === "Category:Root") {
        return new Response(JSON.stringify({
          query: { categorymembers: [{ ns: 14, title: "Category:Sub1" }, { ns: 6, pageid: 101 }] }
        }), { status: 200 });
      }
      if (cmtitle === "Category:Sub1") {
        return new Response(JSON.stringify({
          query: { categorymembers: [{ ns: 14, title: "Category:Sub2" }, { ns: 6, pageid: 102 }] }
        }), { status: 200 });
      }
      if (cmtitle === "Category:Sub2") {
        return new Response(JSON.stringify({
          query: { categorymembers: [{ ns: 14, title: "Category:Sub3TooDeep" }, { ns: 6, pageid: 103 }] }
        }), { status: 200 });
      }
    }
    if (u.searchParams.get("prop") === "imageinfo|videoinfo|categories") {
      const ids = (u.searchParams.get("pageids") || "").split("|");
      const pages = ids.map(id => ({
        pageid: Number(id),
        title: `File:Video_${id}.webm`,
        videoinfo: [{ duration: 1500, size: 120_000_000, mime: "video/webm" }],
        imageinfo: [{
          url: `https://upload.wikimedia.org/wikipedia/commons/a/a0/Video_${id}.webm`,
          mime: "video/webm",
          size: 120_000_000,
          mediatype: "VIDEO",
          timestamp: "2025-02-01T10:00:00Z",
          extmetadata: {
            LicenseShortName: { value: id === "102" ? "CC BY-NC 4.0" : "CC BY-SA 4.0" },
            LicenseUrl: { value: id === "102" ? "https://creativecommons.org/licenses/by-nc/4.0/" : "https://creativecommons.org/licenses/by-sa/4.0/" },
            Artist: { value: "Creator" }
          }
        }]
      }));
      return new Response(JSON.stringify({ query: { pages } }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  };

  const results = await crawlCommonsCategory("Root", mockFetch, { maxDepth: 2, knownPages });
  assert.deepEqual(results.map(r => String(r.pageId)), ["101", "103"], "excludes NC (102) and visits depth 0..2 without exceeding maxDepth");
  assert.equal(results.funnel.maxDepthReached, 2);
});

test("Europeana and Library of Congress adapters validate HTTPS/SSRF, exclude NC, and keep Open Images disabled by default", async () => {
  assert.equal(openImagesAdapterStatus.enabled, false);
  await assert.rejects(() => searchOpenImages("nature"), /deaktiviert/i);

  assert.equal(normalizeEuropeanaItem({
    id: "/1/nc",
    rights: ["http://creativecommons.org/licenses/by-nc/4.0/"],
    edmIsShownBy: ["https://cdn.example.eu/video.mp4"]
  }), null, "Europeana excludes NC licenses");

  assert.equal(normalizeEuropeanaItem({
    id: "/1/ssrf",
    rights: ["https://creativecommons.org/licenses/by/4.0/"],
    edmIsShownBy: ["https://127.0.0.1/private.mp4"]
  }), null, "Europeana rejects private IP video URLs");

  const euRes = await searchEuropeanaVideos("astronomy", async () => new Response(JSON.stringify({
    items: [{
      id: "/999/eu1",
      title: ["European Space Film"],
      rights: ["https://creativecommons.org/licenses/by/4.0/"],
      edmIsShownBy: ["https://media.example.eu/space.mp4"],
      duration: "PT35M",
      dcCreator: ["ESA Archive"]
    }]
  }), { status: 200 }), { apiKey: "test-key" });
  assert.equal(euRes.length, 1);
  assert.equal(euRes[0].provider, "europeana");
  assert.equal(euRes[0].rightsSignalEligible, true);

  assert.equal(normalizeLocItem({
    id: "https://www.loc.gov/item/1/",
    rights_advisory: ["Non-commercial only"],
    resources: [{ video: "https://cdn.loc.gov/film.mp4" }]
  }), null, "LoC excludes non-commercial items");

  assert.equal(normalizeLocItem({
    id: "https://www.loc.gov/item/2/",
    rights_advisory: ["No known restrictions on publication."],
    resources: [{ video: "https://evil.example.org/film.mp4" }]
  }), null, "LoC enforces allowlisted hosts");

  const locRes = await searchLocVideos("railroad", async () => new Response(JSON.stringify({
    results: [{
      id: "https://www.loc.gov/item/loc-42/",
      title: "Historic Railroad Film",
      rights_advisory: ["No known restrictions on publication."],
      duration_seconds: 1600,
      resources: [{ video: "https://cdn.loc.gov/railroad.mp4" }]
    }]
  }), { status: 200 }));
  assert.equal(locRes.length, 1);
  assert.equal(locRes[0].locId, "item/loc-42");
  assert.equal(locRes[0].rightsSignalEligible, true);

  const pt = getPeerTubeInstances({ extraInstances: "https://pt.community.example,http://10.0.0.1" });
  assert.ok(pt.includes("https://pt.community.example"));
  assert.equal(pt.some(u => u.includes("10.0.0.1")), false);
});

test("candidate-ranking and rights-template prefill never approve items or set checkboxes", () => {
  const strongCandidate = {
    id: "cand-1",
    provider: "commons-cc",
    status: "candidate",
    redistribution: false,
    durationSeconds: 1800,
    language: "de",
    estimatedBitrate: 1_200_000,
    captionsUrl: "/api/captions/cand-1/en",
    rightsSignalEligible: true
  };
  const weakCandidate = {
    id: "cand-2",
    provider: "internet-archive",
    status: "candidate",
    redistribution: false,
    durationSeconds: null,
    language: "",
    estimatedBitrate: 8_000_000
  };
  const ranked = rankCandidatesForReview([weakCandidate, strongCandidate], []);
  assert.equal(ranked[0].item.id, "cand-1");
  assert.ok(ranked[0].ranking.score > ranked[1].ranking.score);
  assert.equal(strongCandidate.status, "candidate");
  assert.equal(strongCandidate.redistribution, false);

  const catalog = [
    {
      id: "prev-1",
      provider: "commons-cc",
      source: "Wikimedia Commons",
      title: "Previous Approved Doc",
      rightsEvidenceUrl: "https://creativecommons.org/licenses/by/4.0/",
      rightsHolder: "Example Studio",
      rightsNote: "Credits checked"
    },
    strongCandidate
  ];
  const tpl = findRightsTemplateForSource(catalog, strongCandidate);
  assert.deepEqual(Object.keys(tpl).sort(), ["fromSource", "fromTitle", "notes", "rightsEvidenceUrl", "rightsHolder"]);
  assert.equal(tpl.rightsEvidenceUrl, "https://creativecommons.org/licenses/by/4.0/");
  assert.equal(tpl.rightsHolder, "Example Studio");
  assert.equal(tpl.notes, "Credits checked");
});

test("nightly scheduler defaults to disabled and chat poll reorders only approved send-list items", async () => {
  const defaultCfg = normalizeScheduleConfig({});
  assert.equal(defaultCfg.enabled, false);
  assert.equal(shouldTriggerScheduledRun(defaultCfg, new Date("2026-12-10T04:00:00Z")), false);

  let savedCfg = defaultCfg;
  const scheduler = createNightlyScheduler({
    getConfig: () => savedCfg,
    saveConfig: async next => { savedCfg = next; },
    executeDiscoveryRun: async () => ({
      stagedCount: 3,
      skippedDuplicates: 1,
      filterStats: { staged: 3, duplicate: 1, outside: 2 }
    })
  });
  const runResult = await scheduler.runOnce("test-trigger");
  assert.equal(runResult.started, true);
  assert.equal(runResult.entry.stagedCount, 3);
  assert.equal(savedCfg.runs.length, 1);

  const priv = parseTwitchIrcPrivmsg(":alice!alice@alice.tmi.twitch.tv PRIVMSG #nightchannel :!vote 2");
  assert.deepEqual(priv, { type: "privmsg", user: "alice", channel: "nightchannel", text: "!vote 2", choice: 2 });

  const mgr = createChatPollManager();
  assert.equal(mgr.getStatus().enabled, false);
  assert.equal(mgr.getStatus().kickStatus.active, false);
  mgr.start({ topics: ["Ozean", "Weltraum", "Musik"], connectIrc: false });
  mgr.recordVote("viewer1", 2);
  mgr.recordVote("viewer2", 2);
  mgr.recordVote("viewer3", 1);
  assert.equal(mgr.getStatus().winnerTopic, "Weltraum");

  const reviewedAt = new Date().toISOString();
  const mkApproved = (id, title, genre) => ({
    id,
    title,
    genre,
    source: "CCC",
    provider: "ccc-media",
    cccGuid: id,
    directMediaUrl: `https://cdn.media.ccc.de/congress/2025/${id}.mp4`,
    durationSeconds: 1800,
    status: "approved",
    redistribution: true,
    workflowArea: "send-list",
    contentSafety: { state: "ok" },
    contentReview: { outcome: "safe", reviewedAt, fullVideoAndAudioReviewed: true },
    rightsReview: { twitch: true, kick: true, userRightsAttested: true, creatorAndEmbeddedRightsChecked: true, reviewedAt }
  });
  const candidateSpace = {
    id: "cand-space",
    title: "Weltraum Ungeprüft",
    genre: "Weltraum",
    status: "candidate",
    redistribution: false,
    workflowArea: "review",
    durationSeconds: 1800,
    directMediaUrl: "https://cdn.media.ccc.de/congress/2025/unapproved.mp4"
  };

  const reordered = applyPollWinnerToApprovedQueue([
    mkApproved("a1", "Ozean Tiefe", "Ozean"),
    candidateSpace,
    mkApproved("a2", "Weltraum Teleskop", "Weltraum")
  ], "Weltraum");

  assert.deepEqual(reordered.map(i => i.id), ["a2", "a1"]);
  assert.equal(candidateSpace.status, "candidate");
  mgr.stop();
});

test("Runde 2 & 3 server endpoints enforce safety invariants and expose overlays, ranking, scheduler, and poll", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "night-tv-r23-"));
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
  });
  t.after(async () => {
    child.kill("SIGTERM");
    await Promise.race([once(child, "exit"), new Promise(resolve => setTimeout(resolve, 1500))]);
    await rm(dataDir, { recursive: true, force: true });
  });

  const base = await baseReady;

  for (const mod of ["/europeana.mjs", "/loc.mjs", "/open-images.mjs", "/url-safety.mjs", "/candidate-ranking.mjs"]) {
    const res = await fetch(`${base}${mod}`);
    assert.equal(res.status, 200, `${mod} should be served as static ESM module`);
  }

  const sourcesRes = await (await fetch(`${base}/api/discovery-sources`)).json();
  assert.ok(Array.isArray(sourcesRes.additionalAdapters));
  assert.equal(sourcesRes.additionalAdapters.find(a => a.provider === "loc").enabled, true);
  assert.equal(sourcesRes.additionalAdapters.find(a => a.provider === "open-images").enabled, false);

  const schedGet = await (await fetch(`${base}/api/discovery-schedule`)).json();
  assert.equal(schedGet.config.enabled, false);
  const schedPost = await fetch(`${base}/api/discovery-schedule`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled: true, hour: 2, minute: 45, query: "astronomy" })
  });
  assert.equal(schedPost.status, 200);
  assert.equal((await schedPost.json()).config.hour, 2);

  const reviewedAt = new Date().toISOString();
  const approvedId = "11111111-1111-4111-8111-111111111111";
  const candidateId = "22222222-2222-4222-8222-222222222222";
  await writeFile(path.join(dataDir, "catalog.json"), JSON.stringify([
    {
      id: approvedId,
      provider: "loc",
      locId: "item/loc-approved",
      title: "Approved Space Film",
      genre: "Weltraum",
      source: "Library of Congress",
      creator: "LoC Archive",
      attribution: "LoC Public Domain",
      licenseName: "No Known Copyright Restrictions",
      status: "approved",
      redistribution: true,
      workflowArea: "send-list",
      durationSeconds: 1800,
      directMediaUrl: "https://cdn.loc.gov/space.mp4",
      contentSafety: { state: "ok" },
      contentReview: { outcome: "safe", reviewedAt, fullVideoAndAudioReviewed: true },
      rightsReview: { twitch: true, kick: true, userRightsAttested: true, creatorAndEmbeddedRightsChecked: true, reviewedAt }
    },
    {
      id: candidateId,
      provider: "commons-cc",
      commonsPageId: 777,
      title: "Locked Candidate",
      genre: "Weltraum",
      status: "candidate",
      redistribution: false,
      workflowArea: "review",
      durationSeconds: 1800,
      directMediaUrl: "https://upload.wikimedia.org/wikipedia/commons/a/a0/Test.webm",
      contentSafety: { state: "ok" }
    }
  ]));

  const catalog = await (await fetch(`${base}/api/catalog`)).json();
  assert.ok(typeof catalog[0].ranking?.score === "number");

  const pollStart = await fetch(`${base}/api/chat-poll/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ topics: ["Kunst", "Weltraum", "Ozean"], connectIrc: false })
  });
  assert.equal(pollStart.status, 200);
  const pollVote = await fetch(`${base}/api/chat-poll/vote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ user: "tester", choice: 2 })
  });
  assert.equal(pollVote.status, 200);
  const pollApply = await fetch(`${base}/api/chat-poll/apply-queue`, { method: "POST", body: "{}" });
  const applyPayload = await pollApply.json();
  assert.equal(applyPayload.winnerTopic, "Weltraum");
  assert.deepEqual(applyPayload.order, [approvedId], "only approved send-list items enter playback order");
  const pollStop = await fetch(`${base}/api/chat-poll/stop`, { method: "POST", body: "{}" });
  assert.equal((await pollStop.json()).enabled, false);

  const settingsRes = await fetch(`${base}/api/broadcast/settings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lowerThirdEnabled: false, bumperEnabled: true })
  });
  assert.equal(settingsRes.status, 200);
  const broadcast = await (await fetch(`${base}/api/broadcast`)).json();
  assert.equal(broadcast.lowerThirdEnabled, false);
  assert.equal(broadcast.bumperEnabled, true);
  assert.equal(broadcast.itemMeta[approvedId].source, "Library of Congress");
  assert.equal(broadcast.items.some(i => i.id === candidateId), false);
});

test("Android NightPlaybackService enforces START_NOT_STICKY, null-intent stopSelf, WakeLock renewal, and API 33 POST_NOTIFICATIONS prompt", async () => {
  const { readFile } = await import("node:fs/promises");
  const service = await readFile(new URL("../android/app/src/main/java/com/quoterbackflip/nighttv/playback/NightPlaybackService.kt", import.meta.url), "utf8");
  const policy = await readFile(new URL("../android/app/src/main/java/com/quoterbackflip/nighttv/playback/NightPlaybackPolicy.kt", import.meta.url), "utf8");
  const appKt = await readFile(new URL("../android/app/src/main/java/com/quoterbackflip/nighttv/ui/NightTvApp.kt", import.meta.url), "utf8");
  const unitTest = await readFile(new URL("../android/app/src/test/java/com/quoterbackflip/nighttv/playback/NightPlaybackPolicyTest.kt", import.meta.url), "utf8");

  assert.doesNotMatch(service, /START_STICKY\b/);
  assert.match(service, /return START_NOT_STICKY/);
  assert.match(service, /hasIntent = intent != null/);
  assert.match(service, /ServiceCommandAction\.STOP_IMMEDIATELY/);
  assert.match(service, /stopSelf\(\)/);
  assert.match(service, /wakeLockController\.renewOnStartOrUpdate/);
  assert.match(service, /wakeLockController\.releaseOnStop/);
  assert.doesNotMatch(service, /if\s*\(\s*wakeLock\?\.isHeld\s*==\s*false\s*\)/);

  assert.match(policy, /fun evaluateStartCommand/);
  assert.match(policy, /fun renewOnStartOrUpdate/);
  assert.match(policy, /fun releaseOnStop/);
  assert.match(policy, /fun shouldRequestRuntimePermission/);

  assert.match(appKt, /Manifest\.permission\.POST_NOTIFICATIONS/);
  assert.match(appKt, /Build\.VERSION_CODES\.TIRAMISU/);
  assert.match(appKt, /ActivityResultContracts\.RequestPermission\(\)/);
  assert.match(appKt, /DENIED_STATUS_NOTICE/);

  assert.match(unitTest, /nullIntentStopsServiceImmediatelyWithStartNotSticky/);
  assert.match(unitTest, /wakeLockRenewsTimeoutOnEveryStartOrUpdateAndReleasesOnStop/);
});

