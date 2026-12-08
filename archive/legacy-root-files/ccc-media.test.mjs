import test from "node:test";
import assert from "node:assert/strict";
import { isSafeCccMediaUrl, searchCccVideos } from "../src/ccc-media.mjs";
import { canPlay } from "../src/stream-logic.mjs";

function jsonResponse(value, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => value };
}

test("CCC search requires a real, bounded MP4 recording and uses release date rather than event date", async () => {
  const urls = [];
  const fetchMock = async url => {
    urls.push(String(url));
    if (String(url).includes("/events/search?")) return jsonResponse({ events: [
      { guid: "good-guid", url: "https://api.media.ccc.de/public/events/good-guid", title: "Long talk", date: "2020-01-01T12:00:00Z", release_date: "2026-11-01T00:00:00Z", duration: 4_282 },
      { guid: "short-guid", url: "https://api.media.ccc.de/public/events/short-guid", title: "Short", release_date: "2026-11-01T00:00:00Z", duration: 1_000 }
    ] });
    if (String(url).endsWith("good-guid")) return jsonResponse({ guid: "good-guid", recordings: [
      { mime_type: "video/mp4", recording_url: "https://cdn.media.ccc.de/events/test.mp4", width: 1920, language: "eng", size: 600 }
    ] });
    if (String(url).endsWith("short-guid")) return jsonResponse({ guid: "short-guid", recordings: [
      { mime_type: "video/mp4", recording_url: "https://cdn.media.ccc.de/events/short.mp4", width: 1920 }
    ] });
    throw new Error(`Unexpected request ${url}`);
  };
  const records = await searchCccVideos("long talk", fetchMock, { limit: 2 });
  assert.equal(records.length, 1);
  assert.equal(records[0].pageId, "ccc:good-guid");
  assert.equal(records[0].publishedAt, "2026-11-01T00:00:00.000Z");
  assert.match(records[0].publishedDateKind, /nicht Veranstaltungsdatum/);
  assert.equal(records[0].durationSeconds, 4_282);
  assert.equal(records[0].rightsSignalEligible, false);
  assert.equal(records[0].discoveryOnly, false);
  assert.equal(urls.length, 3);
});

test("CCC rejects untrusted media URLs and cannot play before every manual gate", () => {
  assert.equal(isSafeCccMediaUrl("https://cdn.media.ccc.de/events/talk.mp4"), true);
  assert.equal(isSafeCccMediaUrl("https://evil.example/events/talk.mp4"), false);
  assert.equal(isSafeCccMediaUrl("https://cdn.media.ccc.de/events/talk.mp4?redirect=evil"), false);
  const reviewed = {
    status: "candidate", workflowArea: "review", source: "https://media.ccc.de/v/test", redistribution: false,
    provider: "ccc-media", cccGuid: "guid", directMediaUrl: "https://cdn.media.ccc.de/events/talk.mp4", durationSeconds: 4_282,
    contentReview: { outcome: "safe", reviewedAt: "now", fullVideoAndAudioReviewed: true },
    rightsReview: { twitch: true, kick: true, creatorAndEmbeddedRightsChecked: true, reviewedAt: "now" }
  };
  assert.equal(canPlay(reviewed), false, "staged CCC media remains locked before the saved rights review");
  const approved = { ...reviewed, status: "approved", workflowArea: "library", redistribution: true };
  assert.equal(canPlay({ ...approved, rightsReview: { ...approved.rightsReview, kick: false } }), false);
  assert.equal(canPlay(approved), true);
  assert.equal(canPlay({ ...approved, directMediaUrl: "https://evil.example/talk.mp4" }), false);
});
