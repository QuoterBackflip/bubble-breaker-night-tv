import test from "node:test";
import assert from "node:assert/strict";
import { assessCccTimeliness, evaluateVideoQuality } from "../src/quality-gate.mjs";

test("evaluateVideoQuality scores all 8 criteria and keeps technical quality strictly separate from legal clearance", () => {
  const fullMetadataCandidate = {
    id: "cand-1",
    provider: "commons-cc",
    commonsPageId: 12345,
    title: "Deep Sea Bioluminescence Expedition",
    description: "Long documentary exploring deep ocean trenches and marine biology.",
    directMediaUrl: "https://upload.wikimedia.org/wikipedia/commons/a/a0/Deep_sea.webm",
    directSources: [
      { url: "https://upload.wikimedia.org/wikipedia/commons/a/a0/Deep_sea.webm", bitrate: 1_200_000, label: "720p" }
    ],
    durationSeconds: 2400,
    publishedAt: "2025-02-14",
    language: "en",
    licenseName: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    rightsSignalEligible: true,
    technicallyEligible: true,
    categories: ["Marine biology", "Documentaries"],
    status: "candidate",
    redistribution: false,
    contentSafety: { state: "ok" }
  };

  const q = evaluateVideoQuality(fullMetadataCandidate);
  assert.equal(q.level, "green");
  assert.equal(q.score, 8);
  assert.equal(q.maxScore, 8);
  assert.equal(q.criteria.length, 8);
  assert.equal(q.legallyCleared, false, "green quality must NEVER auto-grant legal playback clearance");

  const partialCandidate = {
    ...fullMetadataCandidate,
    description: "",
    publishedAt: "",
    language: ""
  };
  const partialQ = evaluateVideoQuality(partialCandidate);
  assert.equal(partialQ.level, "yellow");
  assert.ok(partialQ.score < 8);
  assert.equal(partialQ.legallyCleared, false);

  const nonCommercialCandidate = {
    ...fullMetadataCandidate,
    licenseName: "CC BY-NC 4.0",
    licenseId: "CC-BY-NC-4.0"
  };
  assert.equal(evaluateVideoQuality(nonCommercialCandidate).level, "red");

  const discoveryOnlyNasa = {
    provider: "nasa",
    nasaId: "NASA-1",
    title: "Apollo 11 Launch",
    description: "Historic Apollo 11 Saturn V launch footage.",
    discoveryOnly: true,
    directMediaUrl: ""
  };
  assert.equal(evaluateVideoQuality(discoveryOnlyNasa).level, "red");
});

test("assessCccTimeliness distinguishes timeless foundations from time-sensitive software versions in DE and EN without discarding", () => {
  const cryptoTalkDe = assessCccTimeliness({
    provider: "ccc-media",
    cccGuid: "ccc-crypto-2016",
    title: "Grundlagen der modernen Kryptografie",
    description: "Mathematische Grundlagen und Datenschutz in Protokollen.",
    publishedAt: "2016-12-28",
    language: "de",
    durationSeconds: 3600
  }, 2026);

  assert.equal(cryptoTalkDe.releaseYear, 2016);
  assert.equal(cryptoTalkDe.ageBucket, "historic");
  assert.equal(cryptoTalkDe.topicNature, "timeless-foundation");
  assert.equal(cryptoTalkDe.languageLabel, "Deutsch");
  assert.equal(cryptoTalkDe.isHistoricSoftwareWarning, false);
  assert.equal(cryptoTalkDe.neverAutoDiscard, true);

  const versionTalkEn = assessCccTimeliness({
    provider: "ccc-media",
    cccGuid: "ccc-fw-2016",
    title: "Securing Firefox 48 and Linux Kernel 4.4",
    description: "Specific release notes and vulnerability mitigations for version 48.0.",
    publishedAt: "2016-08-10",
    language: "en",
    durationSeconds: 2700
  }, 2026);

  assert.equal(versionTalkEn.releaseYear, 2016);
  assert.equal(versionTalkEn.ageBucket, "historic");
  assert.equal(versionTalkEn.topicNature, "time-sensitive-tech");
  assert.equal(versionTalkEn.languageLabel, "Englisch");
  assert.equal(versionTalkEn.isHistoricSoftwareWarning, true);
  assert.equal(versionTalkEn.neverAutoDiscard, true);

  const unknownDate = assessCccTimeliness({
    provider: "ccc-media",
    cccGuid: "ccc-unknown",
    title: "Hardware Hacking Workshop",
    language: "en"
  }, 2026);
  assert.equal(unknownDate.ageBucket, "unknown");
  assert.equal(unknownDate.topicNature, "timeless-foundation");
  assert.equal(unknownDate.neverAutoDiscard, true);
});
