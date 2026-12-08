import test from "node:test";
import assert from "node:assert/strict";
import { searchInternetArchive, isSafeInternetArchiveMediaUrl, isSafeInternetArchiveCaptionUrl, internetArchiveLimits } from "../src/internet-archive.mjs";
import { canPlay, buildQueue } from "../src/stream-logic.mjs";
import { toWebVtt } from "../src/subtitles.mjs";

function response(value, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => value };
}

test("Internet Archive URLs require canonical HTTPS item download paths", () => {
  assert.equal(isSafeInternetArchiveMediaUrl("https://archive.org/download/TraderTh1956/film.mp4"), true);
  assert.equal(isSafeInternetArchiveMediaUrl("http://archive.org/download/TraderTh1956/film.mp4"), false);
  assert.equal(isSafeInternetArchiveMediaUrl("https://evil.example/download/TraderTh1956/film.mp4"), false);
  assert.equal(isSafeInternetArchiveMediaUrl("https://archive.org/details/TraderTh1956/film.mp4"), false);
  assert.equal(isSafeInternetArchiveMediaUrl("https://archive.org/download/id/film.exe"), false);
});

test("German subtitle URLs stay within the video’s Internet Archive item", () => {
  assert.equal(isSafeInternetArchiveCaptionUrl("https://archive.org/download/sample/sample.de.srt", "sample"), true);
  assert.equal(isSafeInternetArchiveCaptionUrl("https://archive.org/download/other/sample.de.srt", "sample"), false);
  assert.equal(isSafeInternetArchiveCaptionUrl("https://evil.example/download/sample/sample.de.srt", "sample"), false);
  assert.equal(isSafeInternetArchiveCaptionUrl("https://archive.org/download/sample/%2e%2e%2fother.de.srt", "sample"), false);
});

test("SRT captions are converted to WebVTT without downloading or changing the video", () => {
  assert.equal(toWebVtt("1\n00:00:01,250 --> 00:00:02,500\nGuten Abend!", ".srt"), "WEBVTT\n\n00:00:01.250 --> 00:00:02.500\nGuten Abend!\n");
  assert.throws(() => toWebVtt("not captions", ".srt"), /Keine gültigen Untertitelzeilen/);
});

test("bounded IA search reports only format-supported files with verified 20–150 minute runtime and rights signals", async () => {
  const docs = [
    { identifier: "long-clear", title: "Long film", licenseurl: "https://creativecommons.org/licenses/by/4.0/" },
    { identifier: "long-unknown", title: "Uncleared film" },
    { identifier: "short", title: "Short film", licenseurl: "https://creativecommons.org/publicdomain/zero/1.0/" }
  ];
  const fetchCalls = [];
  const fetchMock = async input => {
    const url = String(input); fetchCalls.push(url);
    if (url.startsWith("https://archive.org/advancedsearch.php")) {
      assert.match(url, /rows=2/);
      return response({ response: { numFound: 300, docs } });
    }
    const id = decodeURIComponent(url.split("/").at(-1));
    if (id === "short") return response({ metadata: { title: "Short film", licenseurl: "https://creativecommons.org/publicdomain/zero/1.0/" }, files: [{ name: "short.mp4", format: "h.264", length: "1199", size: "1000000" }] });
    if (id === "long-clear") return response({ metadata: { title: "Long film", licenseurl: "https://creativecommons.org/licenses/by/4.0/", creator: "A. Maker" }, files: [{ name: "long.mp4", format: "h.264", length: "1340", size: "90000000", sha1: "ABCD" }, { name: "long.de.srt", format: "SubRip", size: "1234" }, { name: "long.en.vtt", format: "WebVTT", size: "1234" }, { name: "long.fr.srt", format: "SubRip", size: "1234" }] });
    return response({ metadata: { title: "Uncleared film" }, files: [{ name: "film.webm", format: "WebM", length: "1800", size: "1000000" }] });
  };
  const records = await searchInternetArchive("prelinger", fetchMock, { limit: 2 });
  assert.equal(internetArchiveLimits.maxResults, 10);
  assert.equal(records.length, 2);
  assert.equal(records[0].archiveIdentifier, "long-clear");
  assert.equal(records[0].durationSeconds, 1340);
  assert.equal(records[0].rightsSignalEligible, true);
  assert.equal(records[0].licenseId, "CC BY 4.0");
  assert.equal(records[0].sha1, "ABCD");
  assert.equal(records[1].durationSeconds, 1800);
  assert.equal(records[1].rightsSignalEligible, false, "long files without a verifiable use-right signal remain locked candidates");
  assert.equal(fetchCalls.length, 3);
  assert.ok(records[0].directSources[0].url.startsWith("https://archive.org/download/long-clear/"));
  assert.deepEqual(records[0].germanCaptions, [{ url: "https://archive.org/download/long-clear/long.de.srt", name: "long.de.srt", format: ".srt", language: "de" }]);
  assert.deepEqual(records[0].englishCaptions, [{ url: "https://archive.org/download/long-clear/long.en.vtt", name: "long.en.vtt", format: ".vtt", language: "en" }]);
});

test("IA rights signals never bypass content and Twitch/Kick review gates", () => {
  const item = {
    provider: "internet-archive", archiveIdentifier: "long-clear", directMediaUrl: "https://archive.org/download/long-clear/long.mp4",
    durationSeconds: 1_340,
    directSources: [{ url: "https://archive.org/download/long-clear/long.mp4", bitrate: 500_000 }], selectedDirectSourceUrl: "https://archive.org/download/long-clear/long.mp4",
    status: "candidate", redistribution: false, source: "Internet Archive",
    contentReview: null, rightsReview: null
  };
  assert.equal(canPlay(item), false);
  const contentReviewed = { ...item, status: "candidate", contentReview: { outcome: "safe", reviewedAt: "2026-11-01T00:00:00.000Z", fullVideoAndAudioReviewed: true } };
  assert.equal(canPlay(contentReviewed), false);
  const bothReviewed = { ...contentReviewed, status: "approved", redistribution: true, rightsReview: { twitch: true, kick: true, creatorAndEmbeddedRightsChecked: true, reviewedAt: "2026-11-01T00:00:00.000Z" } };
  assert.equal(canPlay(bothReviewed), true);
  assert.equal(buildQueue([item, contentReviewed, bothReviewed]).length, 1);
});

test("IA search collapses duplicate files by SHA-1 and caps each start at ten results", async () => {
  let searchRows = null;
  const fetchMock = async input => {
    const url = String(input);
    if (url.includes("advancedsearch.php")) {
      searchRows = new URL(url).searchParams.get("rows");
      return response({ response: { docs: [{ identifier: "copy-a", title: "A" }, { identifier: "copy-b", title: "B" }] } });
    }
    const id = decodeURIComponent(url.split("/").at(-1));
    return response({ metadata: { title: id, licenseurl: "https://creativecommons.org/publicdomain/zero/1.0/" }, files: [{ name: "movie.mp4", format: "h.264", length: "1800", size: "90000000", sha1: "same-file" }] });
  };
  const records = await searchInternetArchive("night", fetchMock, { limit: 99 });
  assert.equal(searchRows, "10");
  assert.equal(records.length, 1);
  assert.equal(records[0].archiveIdentifier, "copy-a");
});

test("IA discovery requests publication fields, newest-first order, and bounded work-date filters", async () => {
  let searchUrl = "";
  const fetchMock = async input => {
    const url = String(input);
    if (url.includes("advancedsearch.php")) {
      searchUrl = url;
      return response({ response: { docs: [{ identifier: "recent-work", title: "Recent", date: "2025-02-01", publicdate: "2026-04-16T17:41:19Z" }] } });
    }
    return response({ metadata: { title: "Recent", date: "2025-02-01", licenseurl: "https://creativecommons.org/publicdomain/zero/1.0/" }, files: [{ name: "film.mp4", format: "h.264", length: "1800", size: "90000000" }] });
  };
  const records = await searchInternetArchive("prelinger", fetchMock, { limit: 1, publishedFrom: "2025-01-01", publishedTo: "2025-12-31" });
  const params = new URL(searchUrl).searchParams;
  assert.equal(params.get("sort[]"), "publicdate desc");
  assert.match(params.get("q"), /publicdate:\[2025-01-01T00:00:00Z TO 2025-12-31T23:59:59Z\]/);
  assert.deepEqual(params.getAll("fl[]").filter(field => ["date", "publicdate"].includes(field)), ["date", "publicdate"]);
  assert.equal(records[0].publishedAt, "2026-04-16T17:41:19Z");
  assert.equal(records[0].publishedDateKind, "Upload auf archive.org");
  assert.equal(records[0].archivePublishedAt, "2026-04-16T17:41:19Z");
  assert.equal(records[0].workDate, "2025-02-01");
});
