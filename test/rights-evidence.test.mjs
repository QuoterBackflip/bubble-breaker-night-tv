import test from "node:test";
import assert from "node:assert/strict";
import { getAutoRightsEvidence } from "../src/rights-evidence.mjs";

test("clear source license evidence is available without retyping and does not approve the candidate", () => {
  const item = { rightsSignalEligible: true, originalPageUrl: "https://archive.org/details/item", licenseUrl: "https://creativecommons.org/licenses/by/4.0/" };
  assert.equal(getAutoRightsEvidence(item), "https://creativecommons.org/licenses/by/4.0/");
  assert.equal(item.status, undefined);
});

test("older candidates with a recognized per-item license are prefilled too", () => {
  assert.equal(getAutoRightsEvidence({ licenseName: "CC BY 4.0", licenseUrl: "https://creativecommons.org/licenses/by/4.0/", originalPageUrl: "https://commons.wikimedia.org/wiki/File:video.mp4" }), "https://creativecommons.org/licenses/by/4.0/");
  assert.equal(getAutoRightsEvidence({ licenseName: "CC BY-NC 4.0", licenseUrl: "https://creativecommons.org/licenses/by-nc/4.0/", originalPageUrl: "https://archive.org/details/item" }), "");
});

test("legacy Creative Commons HTTP metadata is upgraded only to its HTTPS license page", () => {
  assert.equal(getAutoRightsEvidence({ rightsSignalEligible: true, originalPageUrl: "https://archive.org/details/item", licenseUrl: "http://creativecommons.org/licenses/publicdomain/" }), "https://creativecommons.org/licenses/publicdomain/");
  assert.equal(getAutoRightsEvidence({ rightsSignalEligible: true, licenseUrl: "http://untrusted.example/license" }), "");
});

test("unknown rights and the original source page alone never auto-fill a rights proof", () => {
  assert.equal(getAutoRightsEvidence({ rightsSignalEligible: false, licenseUrl: "https://creativecommons.org/licenses/by/4.0/" }), "");
  assert.equal(getAutoRightsEvidence({ rightsSignalEligible: true, originalPageUrl: "https://archive.org/details/item", licenseUrl: "", rightsEvidence: "https://archive.org/details/item" }), "");
});
