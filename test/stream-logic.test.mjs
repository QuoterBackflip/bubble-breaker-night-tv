import test from "node:test";
import assert from "node:assert/strict";
import { buildQueue, canPlay, decideVote } from "../src/stream-logic.mjs";

test("unknown or incomplete rights details keep a video out of playback", () => {
  assert.equal(canPlay({ status: "approved", source: "", redistribution: true, file: "clip.mp4" }), false);
  assert.equal(canPlay({ status: "pending", source: "own recording", redistribution: true, file: "clip.mp4" }), false);
  assert.equal(canPlay({ status: "approved", source: "own recording", redistribution: false, file: "clip.mp4" }), false);
  assert.equal(canPlay({ status: "approved", source: "permission documented", redistribution: true, youtubeId: "AbCdEf12345", youtubeUrl: "https://www.youtube.com/watch?v=AbCdEf12345", file: "" }), false, "an approved discovery record still needs an authorized local media file");
});

test("vote needs minimum participation and a strict majority to skip", () => {
  assert.equal(decideVote({ skipVotes: 2, keepVotes: 0, minimumVotes: 3 }).outcome, "continue");
  assert.equal(decideVote({ skipVotes: 2, keepVotes: 1, minimumVotes: 3 }).outcome, "skip");
  assert.equal(decideVote({ skipVotes: 1, keepVotes: 2, minimumVotes: 3 }).outcome, "continue");
  assert.equal(decideVote({ skipVotes: 2, keepVotes: 2, minimumVotes: 3 }).outcome, "continue");
});

test("films and music videos require explicit media-type-specific rights", () => {
  const reviewed = {
    status: "approved", source: "rights evidence", redistribution: true, file: "clip.mp4", durationSeconds: 1_200,
    contentReview: { outcome: "safe", reviewedAt: "now", fullVideoAndAudioReviewed: true },
    rightsReview: { twitch: true, kick: true, creatorAndEmbeddedRightsChecked: true, reviewedAt: "now" }
  };
  assert.equal(canPlay({ ...reviewed, videoType: "music-video" }), false);
  assert.equal(canPlay({ ...reviewed, videoType: "music-video", rightsReview: { ...reviewed.rightsReview, musicAndMasterRightsChecked: true, visualRightsChecked: true } }), true);
  assert.equal(canPlay({ ...reviewed, videoType: "film" }), false);
  assert.equal(canPlay({ ...reviewed, videoType: "film", rightsReview: { ...reviewed.rightsReview, filmRightsChecked: true, visualRightsChecked: true } }), true);
});

test("queue is shuffled, unique within a cycle and favors a genre change", () => {
  const items = [
    { id: "a", genre: "dark", status: "approved", source: "proof", redistribution: true, file: "a.mp4", durationSeconds: 1_200, contentReview: { outcome: "safe", reviewedAt: "now", fullVideoAndAudioReviewed: true }, rightsReview: { twitch: true, kick: true, creatorAndEmbeddedRightsChecked: true, reviewedAt: "now" } },
    { id: "b", genre: "dark", status: "approved", source: "proof", redistribution: true, file: "b.mp4", durationSeconds: 1_200, contentReview: { outcome: "safe", reviewedAt: "now", fullVideoAndAudioReviewed: true }, rightsReview: { twitch: true, kick: true, creatorAndEmbeddedRightsChecked: true, reviewedAt: "now" } },
    { id: "c", genre: "soft", status: "approved", source: "proof", redistribution: true, file: "c.mp4", durationSeconds: 1_200, contentReview: { outcome: "safe", reviewedAt: "now", fullVideoAndAudioReviewed: true }, rightsReview: { twitch: true, kick: true, creatorAndEmbeddedRightsChecked: true, reviewedAt: "now" } },
    { id: "d", genre: "bright", status: "pending", source: "proof", redistribution: true, file: "d.mp4" }
  ];
  const queue = buildQueue(items, "dark", () => 0);
  assert.deepEqual(queue.map((item) => item.id), ["c", "a", "b"]);
  assert.equal(new Set(queue.map((item) => item.id)).size, 3);
});
