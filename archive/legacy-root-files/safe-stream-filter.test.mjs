import test from "node:test";
import assert from "node:assert/strict";
import { assessSafeStreamMetadata } from "../src/safe-stream-filter.mjs";
import { canPlay } from "../src/stream-logic.mjs";

test("Safe-Stream-Filter excludes multilingual risk terms with a field explanation", () => {
  for (const input of [
    { title: "Documentary about nudity" },
    { description: "Violencia explícita" },
    { categories: ["Blutige Verletzung"] },
    { contentLabels: ["過激派プロパガンダ"] }
  ]) {
    const result = assessSafeStreamMetadata(input);
    assert.equal(result.state, "exclude");
    assert.match(result.reasons[0], /in (Titel|Beschreibung|Commons-Kategorien|Inhaltskennzeichnungen)/);
  }
});

test("thin or absent metadata requires review; only multiple useful fields can be unremarkable", () => {
  assert.equal(assessSafeStreamMetadata({ title: "Quiet forest" }).state, "review");
  assert.equal(assessSafeStreamMetadata({}).state, "review");
  assert.equal(assessSafeStreamMetadata({ title: "Quiet forest", description: "A slow walk through a forest.", categories: ["Forests"] }).state, "unremarkable");
});

test("rights approval and local media are insufficient without a saved full content review", () => {
  const item = { status: "approved", source: "rights evidence", redistribution: true, file: "clip.mp4", durationSeconds: 1_200 };
  assert.equal(canPlay(item), false);
  assert.equal(canPlay({ ...item, contentReview: { outcome: "safe" } }), false);
  assert.equal(canPlay({ ...item, contentReview: { outcome: "safe", reviewedAt: "now", fullVideoAndAudioReviewed: true }, rightsReview: { twitch: true, kick: true, creatorAndEmbeddedRightsChecked: true, reviewedAt: "now" } }), true);
  assert.equal(canPlay({ ...item, contentReview: { outcome: "excluded", reviewedAt: "now" } }), false);
});
