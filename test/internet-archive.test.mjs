import test from "node:test";
import assert from "node:assert/strict";
import { searchInternetArchive, isSafeInternetArchiveMediaUrl, isSafeInternetArchiveCaptionUrl, internetArchiveLimits, parseArchiveLength } from "../src/internet-archive.mjs";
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

test("Internet Archive search excludes NC declarations before results can be staged", async () => {
  const fetchMock = async input => {
    const url = String(input);
    if (url.includes("advancedsearch.php")) return response({ response: { docs: [{ identifier: "nc-film", title: "NC film", licenseurl: "https://creativecommons.org/licenses/by-nc/4.0/" }] } });
    return response({ metadata: { title: "NC film", licenseurl: "https://creativecommons.org/licenses/by-nc/4.0/" }, files: [{ name: "film.mp4", format: "h.264", length: "1800", size: "90000000" }] });
  };
  assert.deepEqual(await searchInternetArchive("film", fetchMock, { limit: 1 }), []);
});

test("Internet Archive marks CC BY-ND and keeps the candidate locked for an explicit terms review", async () => {
  const fetchMock = async input => {
    const url = String(input);
    if (url.includes("advancedsearch.php")) return response({ response: { docs: [{ identifier: "nd-film", title: "ND film", licenseurl: "https://creativecommons.org/licenses/by-nd/4.0/" }] } });
    return response({ metadata: { title: "ND film", licenseurl: "https://creativecommons.org/licenses/by-nd/4.0/" }, files: [{ name: "film.mp4", format: "h.264", length: "1800", size: "90000000" }] });
  };
  const [record] = await searchInternetArchive("film", fetchMock, { limit: 1 });
  assert.equal(record.licenseId, "CC BY-ND 4.0");
  assert.equal(record.noDerivatives, true);
  assert.equal(record.rightsSignalEligible, true);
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

test("IA discovery requests upload date separately from work date and paginates newest-first", async () => {
  let searchUrl = "";
  const fetchMock = async input => {
    const url = String(input);
    if (url.includes("advancedsearch.php")) {
      searchUrl = url;
      return response({ response: { docs: [{ identifier: "recent-work", title: "Recent", date: "2025-02-01", publicdate: "2026-04-16T17:41:19Z" }] } });
    }
    return response({ metadata: { title: "Recent", date: "2025-02-01", licenseurl: "https://creativecommons.org/publicdomain/zero/1.0/" }, files: [{ name: "film.mp4", format: "h.264", length: "1800", size: "90000000" }] });
  };
  const records = await searchInternetArchive("prelinger", fetchMock, { limit: 1, page: 2, publishedFrom: "2025-01-01", publishedTo: "2025-12-31" });
  const params = new URL(searchUrl).searchParams;
  assert.equal(params.get("sort[]"), "publicdate desc");
  assert.equal(params.get("page"), "2");
  assert.match(params.get("q"), /^mediatype:movies AND prelinger$/);
  assert.doesNotMatch(params.get("q"), /publicdate:\[/);
  assert.deepEqual(params.getAll("fl[]").filter(field => ["date", "publicdate"].includes(field)), ["date", "publicdate"]);
  assert.equal(records[0].publishedAt, "2026-04-16T17:41:19Z");
  assert.equal(records[0].publishedDateKind, "Upload auf archive.org");
  assert.equal(records[0].archivePublishedAt, "2026-04-16T17:41:19Z");
  assert.equal(records[0].workDate, "2025-02-01");
});

test("IA fill mode advances after short files and stops after a qualified 20–150 minute MP4", async () => {
  const requestedPages = [];
  const fetchMock = async input => {
    const url = String(input);
    if (url.includes("advancedsearch.php")) {
      const parsed = new URL(url); requestedPages.push(parsed.searchParams.get("page"));
      const id = parsed.searchParams.get("page") === "1" ? "short-item" : "long-item";
      return response({ response: { docs: [{ identifier: id, title: id }] } });
    }
    const id = decodeURIComponent(url.split("/").at(-1));
    const length = id === "short-item" ? "900" : "1800";
    return response({ metadata: { title: id }, files: [{ name: `${id}.mp4`, format: "h.264", length, size: "90000000" }] });
  };
  const records = await searchInternetArchive("documentary", fetchMock, { limit: 1, fillQualified: true, pages: 2 });
  assert.deepEqual(requestedPages, ["1", "2"]);
  assert.equal(records.length, 1);
  assert.equal(records[0].archiveIdentifier, "long-item");
  assert.equal(records.funnel.pages, 2);
  assert.equal(records.funnel.raw, 2);
});

test("Prelinger search is collection-scoped, verifies item membership, and preserves item-level Public Domain Mark evidence", async () => {
  let searchUrl = "";
  const fetchMock = async input => {
    const url = String(input);
    if (url.includes("advancedsearch.php")) {
      searchUrl = url;
      return response({ response: { docs: [{ identifier: "plow_that_broke_the_plains", title: "The Plow That Broke the Plains", collection: ["prelinger"] }, { identifier: "wrong-collection", title: "Not Prelinger" }] } });
    }
    const id = decodeURIComponent(url.split("/").at(-1));
    const collection = id === "plow_that_broke_the_plains" ? ["prelinger"] : ["opensource_movies"];
    return response({ metadata: { title: id, collection, licenseurl: "http://creativecommons.org/publicdomain/mark/1.0/", creator: "U.S. Farm Security Administration" }, files: [{ name: `${id}.mp4`, format: "h.264", length: "1526.35", size: "159222989", sha1: "plowhash" }] });
  };
  const records = await searchInternetArchive("plow", fetchMock, { source: "prelinger", limit: 5 });
  const params = new URL(searchUrl).searchParams;
  assert.match(params.get("q"), /collection:prelinger AND mediatype:movies/);
  assert.equal(records.length, 1);
  assert.equal(records[0].provider, "prelinger");
  assert.equal(records[0].pageId, "prelinger:plow_that_broke_the_plains");
  assert.equal(records[0].sourceCollection, "Prelinger Archives");
  assert.equal(records[0].durationSeconds, 1526.35);
  assert.equal(records[0].licenseId, "PDM 1.0");
  assert.equal(records[0].rightsSignalEligible, true);
  assert.equal(records[0].pageUrl, "https://archive.org/details/plow_that_broke_the_plains");
  assert.match(records[0].fileUrl, /archive\.org\/download\/plow_that_broke_the_plains/);
});

test("Open Source Movies and FedFlix sub-sources scope to their IA collections and exclude NC licenses", async () => {
  const seenQueries = [];
  const fetchMock = async input => {
    const url = String(input);
    if (url.includes("advancedsearch.php")) {
      const q = new URL(url).searchParams.get("q");
      seenQueries.push(q);
      if (q.includes("collection:opensource_movies")) {
        return response({ response: { docs: [{ identifier: "osm-cc-doc" }, { identifier: "wrong-osm" }] } });
      }
      return response({ response: { docs: [{ identifier: "fedflix-pd-film" }] } });
    }
    const id = decodeURIComponent(url.split("/").at(-1));
    if (id === "osm-cc-doc") {
      return response({ metadata: { title: "Open Source Doc", collection: ["opensource_movies"], licenseurl: "https://creativecommons.org/licenses/by/4.0/" }, files: [{ name: "doc.mp4", format: "h.264", length: "1500", size: "90000000" }] });
    }
    if (id === "wrong-osm") {
      return response({ metadata: { title: "Wrong Collection", collection: ["other_collection"] }, files: [{ name: "wrong.mp4", format: "h.264", length: "1500", size: "90000000" }] });
    }
    return response({ metadata: { title: "FedFlix NARA Film", collection: ["FedFlix"], licenseurl: "https://creativecommons.org/publicdomain/zero/1.0/" }, files: [{ name: "nara.mp4", format: "h.264", length: "1600", size: "90000000" }] });
  };
  const osmRecords = await searchInternetArchive("nature", fetchMock, { source: "opensource-movies", limit: 5 });
  const fedRecords = await searchInternetArchive("space", fetchMock, { source: "fedflix", limit: 5 });
  assert.match(seenQueries[0], /collection:opensource_movies AND mediatype:movies/);
  assert.match(seenQueries[1], /collection:FedFlix AND mediatype:movies/);
  assert.equal(osmRecords.length, 1);
  assert.equal(osmRecords[0].provider, "opensource-movies");
  assert.equal(osmRecords[0].pageId, "osm:osm-cc-doc");
  assert.equal(osmRecords[0].sourceCollection, "Open Source Movies");
  assert.equal(fedRecords.length, 1);
  assert.equal(fedRecords[0].provider, "fedflix");
  assert.equal(fedRecords[0].pageId, "fedflix:fedflix-pd-film");
  assert.equal(fedRecords[0].sourceCollection, "FedFlix / NARA");
});

test("IA length accepts seconds and HH:MM:SS notation", () => {
  assert.equal(parseArchiveLength("1340.5"), 1340.5);
  assert.equal(parseArchiveLength("01:02:03"), 3723);
  assert.equal(parseArchiveLength("25:00"), 1500);
  assert.ok(Number.isNaN(parseArchiveLength("abc")));
});

test("IA preview prefers browser-playable H.264 over smaller Theora files", async () => {
  const fetchMock = async input => {
    const url = String(input);
    if (url.startsWith("https://archive.org/advancedsearch.php")) return response({ response: { numFound: 1, docs: [{ identifier: "mixed", title: "Mixed formats" }] } });
    return response({ metadata: { title: "Mixed formats" }, files: [
      { name: "Mixed Film.ogv", format: "Ogg Video", length: "00:30:00", size: "150000000" },
      { name: "Mixed Film.mp4", format: "h.264", length: "1800.2", size: "400000000" },
      { name: "Mixed Film_512kb.mp4", format: "512Kb MPEG4", length: "1800", size: "200000000" }
    ] });
  };
  const [record] = await searchInternetArchive("mixed", fetchMock, { limit: 1 });
  assert.equal(record.durationSeconds, 1800);
  assert.match(record.selectedDirectSourceUrl, /Mixed%20Film_512kb\.mp4$/);
  assert.match(record.fileUrl, /\.mp4$/);
  assert.ok(record.directSources.some(source => source.url.endsWith(".ogv")), "Theora stays selectable, only not preferred");
});
