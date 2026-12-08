import test from "node:test";
import assert from "node:assert/strict";
import { isSafePeerTubeMediaUrl, peerTubeLimits, searchPeerTubeVideos } from "../src/peertube.mjs";
import { canPlay } from "../src/stream-logic.mjs";

const uuid = "0c680fb0-deff-43cd-8d9b-6cff4fb41e15";
function response(value, status = 200) { return { ok: status >= 200 && status < 300, status, json: async () => value }; }

test("PeerTube pilot uses documented duration and license query filters and returns real safe HTTPS MP4s", async () => {
  const urls = [];
  const fetchMock = async input => {
    const url = new URL(String(input)); urls.push(url);
    if (url.pathname.endsWith("/search/videos")) return response({ total: 1, data: [{ uuid, name: "Long documentary", duration: 1800, licence: { id: 1, label: "Attribution" }, nsfw: false }] });
    return response({ uuid, name: "Long documentary", duration: 1800, publishedAt: "2026-10-01T00:00:00Z", licence: { id: 1, label: "Attribution" }, account: { displayName: "Creator" }, files: [{ fileUrl: `https://framatube.org/static/web-videos/${uuid}-720p.mp4`, hasVideo: true }], streamingPlaylists: [{ files: [{ fileUrl: `https://framatube.org/static/streaming-playlists/hls/${uuid}/video-fragmented.mp4`, hasVideo: true }] }] });
  };
  const found = await searchPeerTubeVideos("documentary", fetchMock, { limit: 1, pages: 1 });
  assert.equal(found.length, 1);
  assert.equal(found[0].durationSeconds, 1800);
  assert.equal(found[0].licenseId, "PeerTube:1");
  assert.equal(found[0].rightsSignalEligible, true);
  assert.match(found[0].pageId, /^pt:framatube\.org:/);
  assert.equal(isSafePeerTubeMediaUrl(found[0].directMediaUrl, found[0].peerTubeInstance), true);
  assert.equal(new URL(found[0].directMediaUrl).pathname, `/static/web-videos/${uuid}-720p.mp4`, "the adapter prefers standalone browser-compatible files over fragmented playlist files");
  const search = urls.find(url => url.pathname.endsWith("/search/videos"));
  assert.equal(search.searchParams.get("durationMin"), "1200");
  assert.equal(search.searchParams.get("durationMax"), "9000");
  assert.equal(search.searchParams.get("isLocal"), "true");
  assert.ok(["1", "2", "3", "7", "8"].includes(search.searchParams.get("licence")));
  assert.equal(search.searchParams.get("licenceOneOf"), search.searchParams.get("licence"));
  assert.equal(peerTubeLimits.instances.length, 8);
});

test("PeerTube unknown license metadata remains a locked candidate", async () => {
  const found = await searchPeerTubeVideos("documentary", async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/search/videos")) return response({ total: 1, data: [{ uuid, name: "Unknown rights", duration: 1900, licence: { id: null, label: "Unknown" }, nsfw: false }] });
    return response({ uuid, name: "Unknown rights", duration: 1900, licence: { id: null, label: "Unknown" }, streamingPlaylists: [{ files: [{ fileUrl: `https://framatube.org/static/streaming-playlists/hls/${uuid}/video.mp4` }] }] });
  }, { limit: 1, pages: 1 });
  assert.equal(found.length, 1);
  assert.equal(found[0].rightsSignalEligible, false);
  assert.match(found[0].blockedReason, /gesperrt/);
  const item = { ...found[0], status: "candidate", source: "PeerTube", redistribution: false };
  assert.equal(canPlay(item), false);
});

test("PeerTube excludes NC declarations and preserves ND restrictions as candidate evidence", async () => {
  const nc = await searchPeerTubeVideos("documentary", async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/search/videos")) return response({ total: 1, data: [{ uuid, name: "NC", duration: 1900, licence: { id: 4, label: "Attribution - Non Commercial" } }] });
    return response({ uuid, name: "NC", duration: 1900, licence: { id: 4, label: "Attribution - Non Commercial" }, streamingPlaylists: [{ files: [{ fileUrl: `https://framatube.org/static/streaming-playlists/hls/${uuid}/video.mp4` }] }] });
  }, { limit: 1, pages: 1 });
  assert.equal(nc.length, 0);

  const nd = await searchPeerTubeVideos("documentary", async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/search/videos")) return response({ total: 1, data: [{ uuid, name: "ND", duration: 1900, licence: { id: 3, label: "Attribution - No Derivatives" } }] });
    return response({ uuid, name: "ND", duration: 1900, licence: { id: 3, label: "Attribution - No Derivatives" }, streamingPlaylists: [{ files: [{ fileUrl: `https://framatube.org/static/streaming-playlists/hls/${uuid}/video.mp4` }] }] });
  }, { limit: 1, pages: 1 });
  assert.equal(nd.length, 1);
  assert.equal(nd[0].noDerivatives, true);
  assert.match(nd[0].blockedReason, /nur unverändert/);
});

test("PeerTube media URLs are restricted to the pilot instance and direct MP4 paths", () => {
  const good = `https://framatube.org/static/streaming-playlists/hls/${uuid}/video.mp4`;
  assert.equal(isSafePeerTubeMediaUrl(good, "https://framatube.org"), true);
  assert.equal(isSafePeerTubeMediaUrl("https://evil.example" + new URL(good).pathname, "https://framatube.org"), false);
  assert.equal(isSafePeerTubeMediaUrl(good + "?redirect=1", "https://framatube.org"), false);
  assert.equal(isSafePeerTubeMediaUrl(`https://framatube.org/videos/watch/${uuid}`, "https://framatube.org"), false);
  assert.equal(isSafePeerTubeMediaUrl(`https://framatube.org/static/web-videos/${uuid}-720p.mp4`, "https://framatube.org"), true);
  assert.equal(isSafePeerTubeMediaUrl(`https://framatube.org/static/web-videos/${uuid}-720p.mp4`, "https://evil.example"), false);
});
