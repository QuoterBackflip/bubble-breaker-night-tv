import test from "node:test";
import assert from "node:assert/strict";
import { canPlay, chooseDirectSource, DIRECT_STREAM_MAX_BITRATE, isSafeCommonsMediaUrl } from "../src/stream-logic.mjs";

const approvedCommons = {
  id: "commons-1", commonsPageId: 12, durationSeconds: 1_200, directMediaUrl: "https://upload.wikimedia.org/wikipedia/commons/a/a0/Quiet_night.webm",
  directSources: [{ url: "https://upload.wikimedia.org/wikipedia/commons/a/a0/Quiet_night.webm", bitrate: 456_166, label: "360p" }],
  status: "approved", source: "https://commons.wikimedia.org/wiki/File:Quiet_night.webm", redistribution: true,
  contentReview: { outcome: "safe", reviewedAt: "now", fullVideoAndAudioReviewed: true },
  rightsReview: { twitch: true, kick: true, creatorAndEmbeddedRightsChecked: true, reviewedAt: "now" }
};

test("HTTPS direct sources are restricted to Wikimedia video file URLs", () => {
  assert.equal(isSafeCommonsMediaUrl(approvedCommons.directMediaUrl), true);
  assert.equal(isSafeCommonsMediaUrl("http://upload.wikimedia.org/a.mp4"), false);
  assert.equal(isSafeCommonsMediaUrl("https://upload.wikimedia.org.attacker.example/a.mp4"), false);
  assert.equal(isSafeCommonsMediaUrl("https://user@upload.wikimedia.org/a.mp4"), false);
  assert.equal(isSafeCommonsMediaUrl("https://upload.wikimedia.org:444/a.mp4"), false);
  assert.equal(isSafeCommonsMediaUrl("https://upload.wikimedia.org/a.jpg"), false);
});

test("direct Commons playback requires independent full-content and platform-rights approvals", () => {
  assert.equal(canPlay(approvedCommons), true);
  const ndApproved = { ...approvedCommons, noDerivatives: true };
  assert.equal(canPlay(ndApproved), false, "ND material needs a saved confirmation that only the unchanged work will be shared");
  assert.equal(canPlay({ ...ndApproved, rightsReview: { ...ndApproved.rightsReview, noDerivativesTermsChecked: true } }), true);
  assert.equal(canPlay({ ...approvedCommons, status: "candidate" }), false);
  assert.equal(canPlay({ ...approvedCommons, licenseName: "CC BY-NC-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-nc-sa/4.0/" }), false, "NC material cannot enter broadcast even if another record is otherwise approved");
  assert.equal(canPlay({ ...approvedCommons, rightsReview: { ...approvedCommons.rightsReview, kick: false } }), false);
  assert.equal(canPlay({ ...approvedCommons, contentReview: { outcome: "review", reviewedAt: "now", fullVideoAndAudioReviewed: false } }), false);
  assert.equal(canPlay({ ...approvedCommons, directMediaUrl: "https://example.org/redirect-to-video.webm" }), false);
  assert.equal(canPlay({ ...approvedCommons, commonsPageId: undefined, directMediaUrl: undefined, youtubeId: "abc", youtubeUrl: "https://www.youtube.com/watch?v=abc" }), false);
});

test("existing approved local media continues to qualify under the same review gates", () => {
  assert.equal(canPlay({ ...approvedCommons, commonsPageId: undefined, directMediaUrl: undefined, file: "night.webm" }), true);
});

test("direct broadcast variants require a measured bitrate at or below 5 Mbit/s", () => {
  const item = { ...approvedCommons, directSources: [
    { url: "https://upload.wikimedia.org/wikipedia/commons/a/a0/fast.webm", bitrate: 5_200_000 },
    { url: "https://upload.wikimedia.org/wikipedia/commons/a/a0/safe.webm", bitrate: 1_200_000 },
    { url: "https://upload.wikimedia.org/wikipedia/commons/a/a0/unknown.webm", bitrate: null }
  ], selectedDirectSourceUrl: "https://upload.wikimedia.org/wikipedia/commons/a/a0/fast.webm" };
  assert.equal(DIRECT_STREAM_MAX_BITRATE, 5_000_000);
  assert.equal(chooseDirectSource(item).url.endsWith("safe.webm"), true, "an over-cap selected variant falls back to the lowest measured eligible rate");
  assert.equal(canPlay(item), true);
  assert.equal(canPlay({ ...item, directSources: [{ url: item.directMediaUrl, bitrate: null }] }), false, "unknown bitrate cannot pass the hard cap");
  assert.equal(canPlay({ ...item, directSources: [{ url: item.directMediaUrl, bitrate: 5_000_001 }] }), false, "over-cap sources stay out of broadcast");
});

test("send eligibility requires a documented 20–150 minute runtime or an explicit short-video exception", () => {
  assert.equal(canPlay({ ...approvedCommons, durationSeconds: undefined }), false);
  assert.equal(canPlay({ ...approvedCommons, durationSeconds: 1_199 }), false);
  assert.equal(canPlay({ ...approvedCommons, durationSeconds: 1_199, shortDurationException: true, shortDurationExceptionReviewedAt: "now" }), true);
  assert.equal(canPlay({ ...approvedCommons, durationSeconds: 9_000 }), true);
  assert.equal(canPlay({ ...approvedCommons, durationSeconds: 9_001, shortDurationException: true, shortDurationExceptionReviewedAt: "now" }), false);
});
