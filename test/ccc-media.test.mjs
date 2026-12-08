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
  const records = await searchCccVideos("long talk", fetchMock, { limit: 2, page: 2 });
  assert.equal(records.length, 1);
  assert.equal(records[0].pageId, "ccc:good-guid");
  assert.equal(records[0].publishedAt, "2026-11-01T00:00:00.000Z");
  assert.match(records[0].publishedDateKind, /nicht Veranstaltungsdatum/);
  assert.equal(records[0].durationSeconds, 4_282);
  assert.equal(records[0].rightsSignalEligible, false);
  assert.equal(records[0].discoveryOnly, false);
  assert.equal(urls.length, 3);
  assert.match(urls[0], /page=2/);
});

test("CCC fill mode checks later results pages when early events have no in-range recording", async () => {
  const pages = [];
  const fetchMock = async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/events/search")) {
      pages.push(url.searchParams.get("page"));
      const page = url.searchParams.get("page");
      const events = page === "1" ? Array.from({ length: 10 }, (_, index) => ({ guid: `short-${index}`, url: `https://api.media.ccc.de/public/events/short-${index}`, duration: 500 }))
        : [{ guid: "long", url: "https://api.media.ccc.de/public/events/long", duration: 1800, release_date: "2026-10-30T00:00:00Z" }];
      return jsonResponse({ events });
    }
    const guid = url.pathname.split("/").at(-1);
    return jsonResponse({ guid, recordings: [{ mime_type: "video/mp4", recording_url: `https://cdn.media.ccc.de/events/${guid}.mp4`, length: guid === "long" ? 1800 : 500 }] });
  };
  const records = await searchCccVideos("documentary", fetchMock, { limit: 1, fillQualified: true, pages: 2 });
  assert.deepEqual(pages, ["1", "2"]);
  assert.equal(records.length, 1);
  assert.equal(records[0].pageId, "ccc:long");
  assert.equal(records.funnel.durationFormatQualified, 1);
});

test("CCC exposes a canonical source page from frontend_link or the API slug", async () => {
  const fetchMock = async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/events/search")) return jsonResponse({ events: [
      { guid: "canonical-one", slug: "event/talk-one", frontend_link: "https://media.ccc.de/v/talk-one", url: "https://api.media.ccc.de/public/events/canonical-one" },
      { guid: "canonical-two", slug: "talk-two", url: "https://api.media.ccc.de/public/events/canonical-two" }
    ] });
    const guid = url.pathname.split("/").at(-1);
    return jsonResponse({ guid, recordings: [{ mime_type: "video/mp4", recording_url: `https://cdn.media.ccc.de/events/${guid}.mp4`, length: 1800 }] });
  };
  const records = await searchCccVideos("talk", fetchMock, { limit: 2 });
  assert.deepEqual(records.map(record => record.pageUrl), ["https://media.ccc.de/v/talk-one", "https://media.ccc.de/v/talk-two"]);
  assert.ok(records.every(record => record.pageUrl !== record.directMediaUrl));
  assert.ok(records.every(record => record.rightsSignalEligible === false));
});

test("CCC rejects untrusted media URLs and cannot play before every manual gate", () => {
  assert.equal(isSafeCccMediaUrl("https://cdn.media.ccc.de/events/talk.mp4"), true);
  assert.equal(isSafeCccMediaUrl("https://evil.example/events/talk.mp4"), false);
  assert.equal(isSafeCccMediaUrl("https://cdn.media.ccc.de/events/talk.mp4?redirect=evil"), false);
  const reviewed = {
    status: "candidate", workflowArea: "review", source: "https://media.ccc.de/v/test", redistribution: false,
    provider: "ccc-media", cccGuid: "guid", originalPageUrl: "https://media.ccc.de/v/test", directMediaUrl: "https://cdn.media.ccc.de/events/talk.mp4", durationSeconds: 4_282,
    contentReview: { outcome: "safe", reviewedAt: "now", fullVideoAndAudioReviewed: true },
    rightsReview: { twitch: true, kick: true, creatorAndEmbeddedRightsChecked: true, userRightsAttested: true, evidenceProvided: false, reviewedAt: "now" }
  };
  assert.equal(canPlay(reviewed), false, "staged CCC media remains locked before the saved rights review");
  const approved = { ...reviewed, status: "approved", workflowArea: "library", redistribution: true,
    rightsReview: { ...reviewed.rightsReview, evidenceProvided: true },
    rightsEvidenceUrl: "https://example.org/permission/ccc-talk", rightsHolder: "Event rights contact" };
  assert.equal(canPlay({ ...approved, rightsReview: { ...approved.rightsReview, kick: false } }), false);
  assert.equal(canPlay({ ...approved, rightsEvidenceUrl: "https://media.ccc.de/v/test" }), false, "the canonical CCC source page is not independent rights evidence");
  assert.equal(canPlay({ ...approved, rightsEvidenceUrl: "", rightsReview: { ...approved.rightsReview, userRightsAttested: false } }), false, "an absent link still requires explicit recorded user attestation");
  assert.equal(canPlay({ ...approved, rightsEvidenceUrl: "", rightsReview: { ...approved.rightsReview, evidenceProvided: false } }), true, "a user-attested review can be playable without a rights-link field");
  assert.equal(canPlay(approved), true);
  assert.equal(canPlay({ ...approved, directMediaUrl: "https://evil.example/talk.mp4" }), false);
});
