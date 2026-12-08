import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { getBroadcastSeekTarget, resolvePlaybackPosition } from "../public/playback-sync.mjs";

const broadcaster = await readFile(new URL("../public/broadcast.js", import.meta.url), "utf8");

test("late heartbeat cannot move shared position backwards for the playing clip", () => {
  assert.equal(resolvePlaybackPosition({ status: "playing", previousStatus: "playing", itemId: "clip-a", previousItemId: "clip-a", previousTime: 19, requestedTime: 4 }), 19);
});

test("new clip starts at its requested position and pause can preserve its position", () => {
  assert.equal(resolvePlaybackPosition({ status: "playing", previousStatus: "playing", itemId: "clip-b", previousItemId: "clip-a", previousTime: 19, requestedTime: 0 }), 0);
  assert.equal(resolvePlaybackPosition({ status: "paused", previousStatus: "playing", itemId: "clip-a", previousItemId: "clip-a", previousTime: 19, requestedTime: 12 }), 12);
});

test("broadcast page only corrects forward when server is over eight seconds ahead", () => {
  assert.equal(getBroadcastSeekTarget(20, 10), null);
  assert.equal(getBroadcastSeekTarget(20, 28), null);
  assert.equal(getBroadcastSeekTarget(20, 29), 29);
});

test("natural video end advances the shared shuffled playlist instead of replaying the old shared ID", () => {
  const start = broadcaster.indexOf('player.addEventListener("ended"');
  const end = broadcaster.indexOf('\nbroadcastSkip.addEventListener', start);
  const endedHandler = broadcaster.slice(start, end);
  assert.notEqual(start, -1);
  assert.match(endedHandler, /advanceSharedPlayback\(\)/);
  assert.doesNotMatch(endedHandler, /playNext\(\)/);
  assert.match(broadcaster, /fetch\("\/api\/playback\/next"/);
  assert.match(broadcaster, /advancePending/);
});
