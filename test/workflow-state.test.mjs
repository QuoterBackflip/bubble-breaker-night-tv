import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const unreviewedId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const rejectedId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const ncCandidateId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const ndCandidateId = "ffffffff-ffff-4fff-8fff-ffffffffffff";

test("legacy records migrate into the three-step workflow; reject, revoke and delete preserve safeguards", async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "night-tv-workflow-"));
  const legacy = [
    { id: "10000000-0000-4000-8000-000000000000", title: "Approved legacy", status: "approved", workflowArea: "archive", archiveReason: "sent", redistribution: true, source: "documented source", rightsEvidence: "https://rights.example/approved", rightsReview: { twitch: true, kick: true, creatorAndEmbeddedRightsChecked: true, reviewedAt: "2026-10-31T22:00:00.000Z" }, contentReview: { outcome: "safe", fullVideoAndAudioReviewed: true, reviewedAt: "2026-10-31T21:00:00.000Z" }, commonsPageId: 1000, directMediaUrl: "https://upload.wikimedia.org/wikipedia/commons/video.webm", directSources: [{ url: "https://upload.wikimedia.org/wikipedia/commons/video.webm", bitrate: 1_000_000 }], durationSeconds: 1_200 },
    { id: "10000000-0000-4000-8000-000000000001", title: "Archived candidate", status: "candidate", workflowArea: "archive", archiveReason: "archived", rightsReview: { note: "kept" } },
    { id: rejectedId, title: "Rejected duplicate", status: "blocked", workflowArea: "archive", archiveReason: "rejected", discoveryDisposition: "rejected", commonsPageId: 1234 },
    { id: ncCandidateId, title: "Noncommercial candidate", status: "candidate", workflowArea: "review", licenseName: "CC BY-NC-ND 4.0", licenseUrl: "https://creativecommons.org/licenses/by-nc-nd/4.0/", commonsPageId: 4321 }
  ];
  const playable = {
    id, title: "Verified test video", genre: "nature", source: "https://rights.example/verified", status: "approved", workflowArea: "library", redistribution: true, durationSeconds: 1_200,
    commonsPageId: 9999, directMediaUrl: "https://upload.wikimedia.org/wikipedia/commons/verified.webm", directSources: [{ url: "https://upload.wikimedia.org/wikipedia/commons/verified.webm", bitrate: 1_000_000 }], selectedDirectSourceUrl: "https://upload.wikimedia.org/wikipedia/commons/verified.webm",
    contentReview: { outcome: "safe", fullVideoAndAudioReviewed: true, reviewedAt: "2026-10-31T21:00:00.000Z" }, rightsReview: { twitch: true, kick: true, creatorAndEmbeddedRightsChecked: true, reviewedAt: "2026-10-31T22:00:00.000Z" }
  };
  const unreviewed = { id: unreviewedId, title: "Needs review", status: "candidate", workflowArea: "review", commonsPageId: 777 };
  const ndMediaUrl = "https://upload.wikimedia.org/wikipedia/commons/nd-film.webm";
  const ndCandidate = { id: ndCandidateId, title: "ND candidate", status: "candidate", workflowArea: "review", redistribution: false, noDerivatives: true,
    licenseName: "CC BY-ND 4.0", licenseUrl: "https://creativecommons.org/licenses/by-nd/4.0/", commonsPageId: 8888,
    directMediaUrl: ndMediaUrl, directSources: [{ url: ndMediaUrl, bitrate: 1_000_000 }], selectedDirectSourceUrl: ndMediaUrl, durationSeconds: 1_200,
    contentReview: { outcome: "safe", fullVideoAndAudioReviewed: true, reviewedAt: "2026-11-22T00:00:00.000Z" } };
  await writeFile(path.join(dataDir, "catalog.json"), JSON.stringify([...legacy, playable, unreviewed, ndCandidate]));
  const child = spawn(process.execPath, ["server.mjs"], { cwd: root, env: { ...process.env, DATA_DIR: dataDir, PORT: "0" }, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  const baseReady = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Server did not start: ${output}`)), 5000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", chunk => { output += chunk; const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)/); if (match) { clearTimeout(timeout); resolve(match[0]); } });
    child.stderr.setEncoding("utf8"); child.stderr.on("data", chunk => { output += chunk; });
    child.once("error", error => { clearTimeout(timeout); reject(error); });
    child.once("exit", code => { if (!output.includes("http://127.0.0.1:")) { clearTimeout(timeout); reject(new Error(`Server exited ${code}: ${output}`)); } });
  });
  t.after(async () => { child.kill("SIGTERM"); await Promise.race([once(child, "exit"), new Promise(resolve => setTimeout(resolve, 1500))]); await rm(dataDir, { recursive: true, force: true }); });

  const base = await baseReady;
  let catalog = await (await fetch(`${base}/api/catalog`)).json();
  assert.equal(catalog.find(item => item.id === legacy[0].id).workflowArea, "library");
  assert.equal(catalog.find(item => item.id === legacy[0].id).playable, true, "approved legacy media remain eligible after moving to the library");
  assert.equal(catalog.find(item => item.id === legacy[1].id).workflowArea, "review");
  assert.equal(catalog.find(item => item.id === rejectedId).workflowArea, "archive", "rejected IDs remain internally for deduplication");
  assert.equal(catalog.find(item => item.id === ncCandidateId).workflowArea, "archive", "NC finds are excluded while their source IDs stay recorded");
  assert.equal(catalog.find(item => item.id === ncCandidateId).discoveryDisposition, "license-excluded");
  const rightsBody = { licenseEvidence: "https://creativecommons.org/licenses/by-nd/4.0/", twitch: true, kick: true, confirmChecked: true, confirmThirdPartyRights: true };
  const ndDenied = await fetch(`${base}/api/candidates/${ndCandidateId}/review`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(rightsBody) });
  assert.equal(ndDenied.status, 400, "ND candidates require an explicit no-derivatives-terms confirmation");
  const ndApproved = await fetch(`${base}/api/candidates/${ndCandidateId}/review`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...rightsBody, confirmNoDerivativesTerms: true }) });
  assert.equal(ndApproved.status, 200);
  catalog = await (await fetch(`${base}/api/catalog`)).json();
  assert.equal(catalog.find(item => item.id === ndCandidateId).rightsReview.noDerivativesTermsChecked, true);
  const migrated = JSON.parse(await readFile(path.join(dataDir, "catalog.json"), "utf8"));
  assert.deepEqual(migrated[1].rightsReview, legacy[1].rightsReview);
  assert.ok((await readdir(path.join(dataDir, "backups"))).some(name => name.startsWith("catalog.pre-no-archive-ui-")), "pre-migration catalog backup exists");
  const page = await (await fetch(base)).text();
  assert.match(page, /Gefundene Videos/);
  assert.doesNotMatch(page, /id="archive-bin"|id="import-form"|id="video-file"/);

  const denied = await fetch(`${base}/api/candidates/${unreviewedId}/send-list`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal(denied.status, 400);
  const rejected = await fetch(`${base}/api/candidates/${unreviewedId}/reject`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal((await rejected.json()).workflowArea, "archive");
  catalog = await (await fetch(`${base}/api/catalog`)).json();
  assert.equal(catalog.find(item => item.id === unreviewedId).discoveryDisposition, "rejected");

  const oldImport = await fetch(`${base}/api/import`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: "not a video" });
  assert.equal(oldImport.status, 410, "legacy local-video upload API stays disabled");

  const added = await fetch(`${base}/api/candidates/${id}/send-list`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal((await added.json()).workflowArea, "send-list");
  let broadcast = await (await fetch(`${base}/api/broadcast`)).json();
  assert.ok(broadcast.items.some(item => item.id === id));

  const removed = await fetch(`${base}/api/candidates/${id}/library`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal((await removed.json()).workflowArea, "library");
  broadcast = await (await fetch(`${base}/api/broadcast`)).json();
  assert.equal(broadcast.items.some(item => item.id === id), false);
  catalog = await (await fetch(`${base}/api/catalog`)).json();
  assert.deepEqual(catalog.find(item => item.id === id).rightsReview, playable.rightsReview);

  const readded = await fetch(`${base}/api/candidates/${id}/send-list`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal((await readded.json()).workflowArea, "send-list");
  const revoked = await fetch(`${base}/api/candidates/${id}/revoke`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal((await revoked.json()).workflowArea, "review");
  catalog = await (await fetch(`${base}/api/catalog`)).json();
  const revokedItem = catalog.find(item => item.id === id);
  assert.equal(revokedItem.playable, false);
  assert.deepEqual(revokedItem.rightsReview, playable.rightsReview, "revocation preserves the audit record");

  const deleteWithoutConfirmation = await fetch(`${base}/api/candidates/${id}/delete`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmed: false }) });
  assert.equal(deleteWithoutConfirmation.status, 400);
  const deleted = await fetch(`${base}/api/candidates/${id}/delete`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmed: true }) });
  assert.equal((await deleted.json()).deleted, true);
});
