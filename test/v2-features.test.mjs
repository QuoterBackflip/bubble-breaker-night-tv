import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { buildNightProgram } from "../src/night-program.mjs";
import { buildChaosBatchPlan } from "../src/discovery-state.mjs";
import {
  filterHistoryEntries,
  recordHistoryEntry,
  toggleWatchlistItem
} from "../src/user-collections.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("watchlist and history persistence helpers store snapshots and filter cleanly", () => {
  const sample = {
    pageId: "ccc:talk-1",
    title: "Kryptografie für Alle",
    thumbnailUrl: "https://media.ccc.de/thumb.jpg",
    source: "CCC media.ccc.de",
    pageUrl: "https://media.ccc.de/v/talk-1",
    durationSeconds: 3200,
    publishedAt: "2024-12-28",
    licenseName: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/"
  };
  const added = toggleWatchlistItem([], sample);
  assert.equal(added.saved, true);
  assert.equal(added.items.length, 1);
  assert.equal(added.items[0].thumbnailUrl, "https://media.ccc.de/thumb.jpg");
  assert.equal(added.items[0].licenseName, "CC BY 4.0");
  assert.ok(added.items[0].savedAt);

  const removed = toggleWatchlistItem(added.items, sample);
  assert.equal(removed.saved, false);
  assert.equal(removed.items.length, 0);

  let history = [];
  history = recordHistoryEntry(history, { ...sample, kind: "discovered" });
  history = recordHistoryEntry(history, { ...sample, kind: "saved" });
  history = recordHistoryEntry(history, { ...sample, kind: "played" });
  history = recordHistoryEntry(history, { pageId: "skip-1", title: "Skipped Clip", kind: "skipped" });

  assert.equal(filterHistoryEntries(history, "all").length, 4);
  assert.equal(filterHistoryEntries(history, "saved").length, 1);
  assert.equal(filterHistoryEntries(history, "skipped")[0].title, "Skipped Clip");
});

test("buildNightProgram strictly filters legally cleared items, avoids back-to-back category duplicates, and tracks total runtime", () => {
  const now = new Date().toISOString();
  const mkApproved = (id, title, extra) => ({
    id,
    title,
    source: "Verified Test Source",
    status: "approved",
    redistribution: true,
    workflowArea: "library",
    durationSeconds: 1800,
    contentSafety: { state: "ok" },
    contentReview: { outcome: "safe", reviewedAt: now, fullVideoAndAudioReviewed: true },
    rightsReview: {
      twitch: true,
      kick: true,
      userRightsAttested: true,
      evidenceProvided: false,
      creatorAndEmbeddedRightsChecked: true,
      filmRightsChecked: true,
      visualRightsChecked: true,
      reviewedAt: now
    },
    ...extra
  });

  const catalog = [
    mkApproved("a1", "Alter Spielfilm", {
      provider: "opensource-movies",
      archiveIdentifier: "old-film-1",
      videoType: "film",
      directMediaUrl: "https://archive.org/download/old-film-1/film.mp4",
      directSources: [{ url: "https://archive.org/download/old-film-1/film.mp4", bitrate: 900_000 }],
      selectedDirectSourceUrl: "https://archive.org/download/old-film-1/film.mp4"
    }),
    mkApproved("a2", "CCC Talk", {
      provider: "ccc-media",
      cccGuid: "ccc-1",
      videoType: "lecture",
      directMediaUrl: "https://cdn.media.ccc.de/congress/2025/talk.mp4"
    }),
    mkApproved("a3", "Blender Animation", {
      provider: "blender-open-movies",
      blenderMovieId: "0eb052d0-fd51-43e6-aa33-ecdbf77a5d40",
      peerTubeUuid: "0eb052d0-fd51-43e6-aa33-ecdbf77a5d40",
      peerTubeInstance: "https://video.blender.org",
      videoType: "animation",
      directMediaUrl: "https://video.blender.org/object-storage/web_videos/0eb052d0-fd51-43e6-aa33-ecdbf77a5d40-720.mp4"
    }),
    {
      id: "unapproved-green",
      title: "Unapproved Even If Metadata Complete",
      provider: "commons-cc",
      commonsPageId: 99,
      status: "candidate",
      redistribution: false,
      workflowArea: "review",
      durationSeconds: 1800,
      directMediaUrl: "https://upload.wikimedia.org/wikipedia/commons/a/a0/Test.webm"
    }
  ];

  const program = buildNightProgram(catalog, { random: () => 0.1 });
  assert.equal(program.items.length, 3);
  assert.equal(program.items.some(item => item.id === "unapproved-green"), false, "unapproved videos must NEVER enter Night Program");
  assert.equal(program.totalDurationSeconds, 5400);
  assert.equal(program.reviewCandidatesCount, 1);
  assert.notEqual(program.items[0].programCategory, program.items[1].programCategory);
  assert.notEqual(program.items[1].programCategory, program.items[2].programCategory);

  const skippedProgram = buildNightProgram(catalog, { skippedIds: ["a2"], random: () => 0.1 });
  assert.equal(skippedProgram.items.some(item => item.id === "a2"), false);
});

test("surpriseRotation produces multilingual diverse topics across categories", () => {
  const plan = buildChaosBatchPlan([], ["commons-cc", "ccc-media", "internet-archive"], {
    surpriseRotation: true,
    recentTopics: []
  });
  assert.ok(plan.length >= 6);
  const queries = new Set(plan.map(entry => entry.query));
  assert.ok(queries.size >= 3, "surprise rotation should cycle diverse multilingual topics");
});

test("Version 2.0 server APIs persist watchlist, history, night program, and source TÜV without auto-approving", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "night-tv-v2-"));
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
  const html = await (await fetch(base)).text();
  assert.match(html, /class="v2-nav"/);
  assert.match(html, /id="night-program-panel"/);
  assert.match(html, /id="watchlist-panel"/);
  assert.match(html, /id="history-panel"/);
  assert.match(html, /id="source-tuv-panel"/);

  for (const modPath of ["/quality-gate.mjs", "/night-program.mjs", "/user-collections.mjs", "/video-taxonomy.mjs"]) {
    const res = await fetch(`${base}${modPath}`);
    assert.equal(res.status, 200, `${modPath} must be served by server.mjs`);
  }

  // Watchlist toggle + history
  const toggleRes = await fetch(`${base}/api/watchlist/toggle`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      item: {
        pageId: "ia:demo-1",
        title: "Archival Space Documentary",
        thumbnailUrl: "https://archive.org/services/img/demo-1",
        source: "Internet Archive",
        pageUrl: "https://archive.org/details/demo-1",
        durationSeconds: 1800,
        publishedAt: "2024-03-01",
        licenseName: "Public Domain"
      }
    })
  });
  assert.equal(toggleRes.status, 200);
  const togglePayload = await toggleRes.json();
  assert.equal(togglePayload.saved, true);
  assert.equal(togglePayload.items.length, 1);

  const savedHistory = await (await fetch(`${base}/api/history?kind=saved`)).json();
  assert.equal(savedHistory.entries.length, 1);
  assert.equal(savedHistory.counts.saved, 1);

  // Night program with an unapproved item vs approved item
  const approvedId = "11111111-1111-4111-8111-111111111111";
  const unapprovedId = "22222222-2222-4222-8222-222222222222";
  const reviewedAt = new Date().toISOString();
  await writeFile(path.join(dataDir, "catalog.json"), JSON.stringify([
    {
      id: approvedId,
      provider: "ccc-media",
      cccGuid: "ccc-approved-1",
      title: "Approved CCC Talk",
      source: "CCC media.ccc.de",
      status: "approved",
      redistribution: true,
      workflowArea: "library",
      durationSeconds: 2400,
      directMediaUrl: "https://cdn.media.ccc.de/congress/2025/talk.mp4",
      contentSafety: { state: "ok" },
      contentReview: { outcome: "safe", reviewedAt, fullVideoAndAudioReviewed: true },
      rightsReview: { twitch: true, kick: true, userRightsAttested: true, evidenceProvided: false, creatorAndEmbeddedRightsChecked: true, reviewedAt }
    },
    {
      id: unapprovedId,
      provider: "commons-cc",
      commonsPageId: 555,
      title: "Unapproved Green Metadata Video",
      status: "candidate",
      redistribution: false,
      workflowArea: "review",
      durationSeconds: 2400,
      directMediaUrl: "https://upload.wikimedia.org/wikipedia/commons/a/a0/Test.webm",
      contentSafety: { state: "ok" }
    }
  ]));

  const np = await (await fetch(`${base}/api/night-program`)).json();
  assert.equal(np.program.items.length, 1);
  assert.equal(np.program.items[0].id, approvedId);
  assert.equal(np.program.reviewCandidatesCount, 1);

  const prep = await fetch(`${base}/api/night-program/prepare-next`, { method: "POST", body: "{}" });
  assert.equal(prep.status, 200);
  const prepPayload = await prep.json();
  assert.deepEqual(prepPayload.order, [approvedId]);

  const skipNp = await fetch(`${base}/api/night-program/skip`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: approvedId })
  });
  assert.equal(skipNp.status, 200);
  assert.equal((await skipNp.json()).program.items.length, 0);

  const skippedHistory = await (await fetch(`${base}/api/history?kind=skipped`)).json();
  assert.equal(skippedHistory.counts.skipped, 1);

  const tuvInitial = await (await fetch(`${base}/api/source-tuv`)).json();
  assert.equal(tuvInitial.sources.length, 10);
  assert.equal(tuvInitial.sources[0].status, "untested");

  const tuvInvalid = await fetch(`${base}/api/source-tuv/check`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source: "invalid-source" })
  });
  assert.equal(tuvInvalid.status, 400);

  const persistedWatchlist = JSON.parse(await readFile(path.join(dataDir, "watchlist.json"), "utf8"));
  assert.equal(persistedWatchlist.length, 1);
});
