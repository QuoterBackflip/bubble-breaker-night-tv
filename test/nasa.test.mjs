import test from "node:test";
import assert from "node:assert/strict";
import { isSafeNasaMediaUrl, searchNasaVideos } from "../src/nasa.mjs";
import { canPlay } from "../src/stream-logic.mjs";

function jsonResponse(value, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => value };
}

test("NASA adapter searches the official API and resolves only its HTTPS MP4 assets", async () => {
  const requests = [];
  const fetchMock = async url => {
    requests.push(String(url));
    if (String(url).includes("/search?")) return jsonResponse({ collection: { items: [
      { href: "https://images-assets.nasa.gov/video/id/collection.json", data: [{ nasa_id: "doc/one", media_type: "video", title: "A documentary", date_created: "2024-01-02T00:00:00Z", center: "NASA", keywords: ["ocean"] }] },
      { href: "https://evil.example/video/collection.json", data: [{ nasa_id: "bad", media_type: "video" }] }
    ] } });
    if (String(url).includes("/asset/")) return jsonResponse([
      "http://images-assets.nasa.gov/video/id/id~orig.mp4",
      "http://images-assets.nasa.gov/video/id/id~large.mp4",
      "https://attacker.example/video.mp4",
      "http://images-assets.nasa.gov/video/id/captions.srt"
    ]);
    throw new Error(`Unexpected URL ${url}`);
  };
  const records = await searchNasaVideos("ocean documentary", fetchMock, { limit: 4, page: 2 });
  assert.equal(records.length, 2, "NASA metadata remains discoverable even if an unsafe asset-manifest URL prevents media resolution");
  assert.equal(records[0].pageId, "nasa:doc/one");
  assert.equal(records[0].directMediaUrl, "https://images-assets.nasa.gov/video/id/id~large.mp4");
  assert.equal(records[0].durationSeconds, null, "NASA search/asset manifest do not prove duration");
  assert.equal(records[0].publishedAt, "", "date_created must not be presented as upload date");
  assert.equal(records[0].workDate, "2024-01-02T00:00:00Z");
  assert.equal(records[0].discoveryOnly, false);
  assert.equal(records[0].technicallyEligible, true);
  assert.equal(records[0].rightsSignalEligible, false);
  assert.equal(records[1].pageId, "nasa:bad");
  assert.equal(records[1].directMediaUrl, "");
  assert.equal(records[1].discoveryOnly, true);
  assert.equal(requests.length, 2);
  assert.match(requests[0], /media_type=video/);
  assert.match(requests[0], /page=2/);
});

test("NASA media URL allowlist requires HTTPS, the official asset host and MP4", () => {
  assert.equal(isSafeNasaMediaUrl("https://images-assets.nasa.gov/video/test.mp4"), true);
  assert.equal(isSafeNasaMediaUrl("http://images-assets.nasa.gov/video/test.mp4"), false);
  assert.equal(isSafeNasaMediaUrl("https://attacker.example/video/test.mp4"), false);
  assert.equal(isSafeNasaMediaUrl("https://images-assets.nasa.gov/video/test.srt"), false);
  assert.equal(isSafeNasaMediaUrl("https://images-assets.nasa.gov/video/test.mp4?redirect=evil"), false);
});

test("NASA search retains informative results when the asset API has no direct MP4", async () => {
  const fetchMock = async url => {
    if (String(url).includes("/search?")) return jsonResponse({ collection: { items: [
      { href: "https://images-assets.nasa.gov/video/item/collection.json", data: [{ nasa_id: "no-mp4", media_type: "video", title: "Metadata-only result", duration: 1800 }] },
      { href: "https://attacker.example/video/collection.json", data: [{ nasa_id: "untrusted-href", media_type: "video", title: "No asset manifest" }] }
    ] } });
    if (String(url).includes("/asset/")) return jsonResponse(["https://images-assets.nasa.gov/video/item/captions.srt"]);
    throw new Error(`Unexpected URL ${url}`);
  };
  const records = await searchNasaVideos("space", fetchMock);
  assert.equal(records.length, 2);
  assert.equal(records[0].directMediaUrl, "");
  assert.equal(records[0].discoveryOnly, true);
  assert.equal(records[0].technicallyEligible, false);
  assert.equal(records[0].durationSeconds, 1800);
  assert.equal(records[1].directMediaUrl, "");
  assert.equal(records[1].mediaSourceState, "no-direct-media-source");
});


test("NASA playback accepts a user-attested rights review without requiring a link", () => {
  const approved = {
    status: "approved", workflowArea: "library", redistribution: true, provider: "nasa", nasaId: "asset-1",
    originalPageUrl: "https://images.nasa.gov/details/asset-1", directMediaUrl: "https://images-assets.nasa.gov/video/asset-1.mp4",
    durationSeconds: 1800, source: "https://example.org/permission/asset-1", rightsEvidenceUrl: "https://example.org/permission/asset-1", rightsHolder: "Rights contact",
    contentReview: { outcome: "safe", reviewedAt: "now", fullVideoAndAudioReviewed: true },
    rightsReview: { twitch: true, kick: true, creatorAndEmbeddedRightsChecked: true, userRightsAttested: true, evidenceProvided: true, reviewedAt: "now" }
  };
  assert.equal(canPlay({ ...approved, rightsEvidenceUrl: "https://images.nasa.gov/details/asset-1" }), false);
  assert.equal(canPlay({ ...approved, rightsEvidenceUrl: "", rightsReview: { ...approved.rightsReview, userRightsAttested: false } }), false);
  assert.equal(canPlay({ ...approved, rightsEvidenceUrl: "", source: "https://images.nasa.gov/details/asset-1", rightsReview: { ...approved.rightsReview, evidenceProvided: false } }), true);
  assert.equal(canPlay(approved), true);
});
