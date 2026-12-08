import test from "node:test";
import assert from "node:assert/strict";
import { classifyVideoType } from "../src/video-taxonomy.mjs";

test("video type needs an explicit single category, not a title keyword", () => {
  assert.equal(classifyVideoType(["Japanese documentary films"]), "unknown");
  assert.equal(classifyVideoType(["Documentary films"]), "documentary");
  assert.equal(classifyVideoType(["Documentary films", "Music videos"]), "unknown");
  assert.equal(classifyVideoType(["Miscellaneous videos"]), "other");
  assert.equal(classifyVideoType([]), "unknown");
});
