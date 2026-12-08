import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { REVIEW_PAGE_SIZE, paginateReviewCandidates } from "../public/review-performance.mjs";

const app = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
const server = await readFile(new URL("../server.mjs", import.meta.url), "utf8");

test("review candidates are paginated in bounded batches and clamp stale page indexes", () => {
  const candidates = Array.from({ length: 47 }, (_, index) => ({ id: index }));
  const first = paginateReviewCandidates(candidates, 0);
  const second = paginateReviewCandidates(candidates, 1);
  const last = paginateReviewCandidates(candidates, 99);
  assert.equal(REVIEW_PAGE_SIZE, 20);
  assert.equal(first.items.length, 20);
  assert.deepEqual(second.items.map(item => item.id), Array.from({ length: 20 }, (_, index) => index + 20));
  assert.deepEqual(last.items.map(item => item.id), [40, 41, 42, 43, 44, 45, 46]);
  assert.equal(last.page, 2);
});

test("found-video cards render directly and review previews remain click-to-load", () => {
  assert.match(html, /id="review-bin"/);
  assert.match(html, /Gefundene Videos/);
  assert.match(app, /renderCandidates\(\);/);
  const start = app.indexOf('previewButton.addEventListener("click"');
  const end = app.indexOf("card.append(previewButton, contentForm)", start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const clickHandler = app.slice(start, end);
  assert.match(clickHandler, /preload = "none"/);
  assert.match(clickHandler, /preview\.src = previewUrl/);
  assert.equal((app.match(/preview\.src = previewUrl/g) || []).length, 1);
  assert.match(clickHandler, /releaseReviewPreview\(\)/);
  assert.match(clickHandler, /const showPreviewError = message/);
  assert.match(clickHandler, /const previewDiagnostic = \(\) => preview/);
  assert.match(clickHandler, /showPreviewFailure/);
  assert.match(clickHandler, /Vorschau erneut versuchen/);
  assert.ok(app.includes("/videos/embed/"), "PeerTube candidates use the official embedded player for review previews");
  assert.ok(app.includes('frame.className = "review-video peertube-review-frame"'));
  assert.ok(clickHandler.indexOf("const showPreviewError") < clickHandler.indexOf("if (!preview)"), "preview error helpers must be visible to play() rejection handling");
  assert.ok(app.includes("Rechte-/Lizenznachweis (optional, für die Dokumentation)"));
  assert.match(app, /evidence\.required = false/);
  assert.match(app, /Nutzerbestätigung · kein Beleglink/);
  assert.doesNotMatch(app, /thirdParty\.label/);
  assert.match(app, /confirmThirdPartyRights: attest\.input\.checked/);
});

test("surprise discovery keeps broad results and reports search runs instead of a fake single topic", () => {
  assert.match(app, /selectDiverseDiscoveryResults\(stageable, state\.discoveryResults, \{ maxPerCluster: 50, maxPerRegion: 50 \}\)/);
  assert.match(app, /Suchläufe: \$\{queriedRuns\} abgefragt, \$\{skippedRuns\}/);
  assert.doesNotMatch(app, /Themen durchlaufen:/);
});

test("excluding a viewed video archives it, removes its discovery hit, and preserves its rejected ID", () => {
  assert.match(server, /item\.workflowArea = "archive"; item\.archiveReason = "rejected"/);
  assert.match(server, /item\.discoveryDisposition = "rejected"; item\.rejectedAt = rejectedAt/);
  assert.match(app, /state\.discoveryResults = state\.discoveryResults\.map\(entry => String\(entry\.pageId\) === pageId \? \{ \.\.\.entry, alreadyAdded: true, discoveryDisposition: "rejected" \}/);
  assert.match(app, /Video ausgeschlossen und aus den Funden entfernt/);
});

test("queue additions require a successful server eligibility check before local success", () => {
  const start = app.indexOf('$("#add-selected-queue").addEventListener("click"');
  const end = app.indexOf('\n});', start) + 4;
  const handler = app.slice(start, end);
  assert.match(handler, /fetch\("\/api\/broadcast", \{ cache: "no-store" \}\)/);
  assert.match(handler, /postWorkflow\(item\.id, "send-list"\)/);
  assert.match(handler, /payload\.items\.filter\(item => ids\.includes\(item\.id\)/);
  assert.ok(handler.indexOf("await fetch") < handler.indexOf("state.queue.push"));
  assert.match(handler, /Server bestätigt Freigabe\/Abspielbarkeit nicht/);
  assert.match(handler, /Server bestätigt Freigabe\/Abspielbarkeit nicht/);
  assert.match(app, /className = "queue-select"/);
  assert.doesNotMatch(app, /item\.workflowArea === "send-list"\) \{\s*const select/);
});

test("catalog refresh merges server-persisted send-list items into the visible playlist", () => {
  const start = app.indexOf("async function loadCatalog()");
  const end = app.indexOf("\nfunction eligibleItems", start);
  const loader = app.slice(start, end);
  assert.match(loader, /workflowArea === "send-list" && item\.playable/);
  assert.match(loader, /state\.queue\.push\(\.\.\.persistedQueue\.filter\(item => !queuedIds\.has\(item\.id\)\)\)/);
  assert.match(loader, /state\.current\?\.id/);
  const rendererStart = app.indexOf("function renderQueue()");
  const rendererEnd = app.indexOf("\nfunction renderLibrary", rendererStart);
  const renderer = app.slice(rendererStart, rendererEnd);
  assert.match(renderer, /for \(const item of state\.queue\)/);
  assert.doesNotMatch(renderer, /state\.queue\.slice\(0, 8\)/);
});

test("archive UI and manual local video upload are removed while prior data paths remain protected", () => {
  assert.doesNotMatch(html, /id="archive-bin"|>Archiv</);
  assert.doesNotMatch(html, /type="file"|id="import-form"|Video lokal hinzufügen|Eigenes lokales Video hinzufügen/);
  assert.doesNotMatch(app, /fetch\("\/api\/import"|candidate-file|candidate-import-form/);
  assert.match(server, /Manueller Dateiimport ist deaktiviert/);
  assert.match(server, /url.pathname === "\/api\/candidates\/import"/);
  assert.match(server, /pre-no-archive-ui-/);
  assert.match(server, /discoveryDisposition === "rejected"/);
});

test("found videos can be rejected without losing deduplication or explicitly deleted", () => {
  assert.match(app, /postWorkflow\(item\.id, "reject"\)/);
  assert.match(app, /postWorkflow\(item\.id, "delete", \{ confirmed: true \}\)/);
  assert.match(server, /action === "reject"/);
  assert.match(server, /item\.discoveryDisposition = "rejected"/);
});

test("approved media expose send-list removal, approval revocation, and deletion", () => {
  assert.match(app, /remove\.textContent = "Aus Sendeliste entfernen"/);
  assert.match(app, /postWorkflow\(item\.id, "library"\)/);
  assert.match(app, /postWorkflow\(item\.id, "revoke"\)/);
  assert.match(app, /postWorkflow\(item\.id, "delete", \{ confirmed: true \}\)/);
  assert.match(server, /action === "revoke"/);
});
