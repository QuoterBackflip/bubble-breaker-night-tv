import test from "node:test";
import assert from "node:assert/strict";
import { normalizeCommonsPage, searchCommons, durationFitsDiscovery, fetchCommonsSources } from "../src/commons.mjs";
import { createSearchRateLimiter } from "../src/search-rate-limit.mjs";

function page({ license = "https://creativecommons.org/licenses/by-sa/4.0/", mime = "video/mp4" } = {}) {
  return { pageid: 12, title: "File:Quiet_night.mp4", categories: [{ title: "Category:Night scenes" }, { title: "Category:Forests" }], imageinfo: [{
    url: "https://upload.wikimedia.org/wikipedia/commons/a/a0/Quiet_night.mp4", mime, size: 512,
    width: 1920, height: 1080, metadata: [{ name: "Duration", value: "00:00:08.2" }],
    timestamp: "2025-01-01T00:00:00Z", sha1: "abc123",
    extmetadata: {
      LicenseShortName: { value: "CC BY-SA 4.0" }, LicenseUrl: { value: license },
      Artist: { value: "<a href=\"https://example.org\">A. Creator</a>" },
      Credit: { value: "Community archive" }, UsageTerms: { value: "Attribute the creator." },
      Country: { value: "Japan" }, ImageDescription: { value: "A night scene", language: "en" }
    }
  }] };
}

test("Commons file metadata retains attribution and signals a supported license without approving rights", () => {
  const record = normalizeCommonsPage(page());
  assert.equal(record.title, "Quiet_night.mp4");
  assert.equal(record.creator, "A. Creator");
  assert.equal(record.licenseId, "CC BY-SA 4.0");
  assert.equal(record.technicallyEligible, true);
  assert.equal(record.rightsSignalEligible, true);
  assert.equal(record.pageUrl, "https://commons.wikimedia.org/wiki/File:Quiet_night.mp4");
  assert.equal(record.country, "Japan");
  assert.equal(record.descriptionLanguage, "en");
  assert.equal(record.durationSeconds, 8.2);
  assert.equal(record.width, 1920);
  assert.equal(record.height, 1080);
  assert.deepEqual(record.categories, ["Night scenes", "Forests"]);
  assert.equal(record.contentSafety.state, "unremarkable");
});

test("Commons video OGV marked as application/ogg is recognized as video", () => {
  const video = page({ mime: "application/ogg" });
  video.title = "File:Waterfall.ogv";
  assert.equal(normalizeCommonsPage(video).technicallyEligible, true);
});

test("Chaos Discovery only counts reliably stated durations from 20 through 150 minutes", () => {
  assert.equal(durationFitsDiscovery(1_200), true);
  assert.equal(durationFitsDiscovery(9_000), true);
  assert.equal(durationFitsDiscovery(1_199.9), false);
  assert.equal(durationFitsDiscovery(9_000.1), false);
  assert.equal(durationFitsDiscovery(null), false);
  assert.equal(durationFitsDiscovery(Number.NaN), false);
  const long = page(); long.imageinfo[0].metadata[0].value = "PT1H30M";
  assert.equal(normalizeCommonsPage(long).durationSeconds, 5_400);
  const unknown = page(); unknown.imageinfo[0].metadata = [];
  assert.equal(normalizeCommonsPage(unknown).durationSeconds, null);
  const liveVideoInfo = page();
  liveVideoInfo.videoinfo = [{ duration: 1_399.398, width: 640, height: 360, size: 107_782_668 }];
  assert.equal(normalizeCommonsPage(liveVideoInfo).durationSeconds, 1_399.398, "the live MediaWiki videoinfo.duration field supplies long-video runtime");
  assert.equal(normalizeCommonsPage(liveVideoInfo).size, 512, "imageinfo remains the canonical size when present");
});

test("unsupported or missing license metadata does not qualify for local download", () => {
  assert.equal(normalizeCommonsPage(page({ license: "https://creativecommons.org/licenses/by-nc/4.0/" })).rightsSignalEligible, false);
  assert.equal(normalizeCommonsPage(page({ license: "https://creativecommons.org/licenses/by-nc/4.0/" })).nonCommercialLicense, true);
  assert.equal(normalizeCommonsPage(page({ mime: "image/jpeg" })).technicallyEligible, false);
});

test("Commons keeps CC BY-ND terms explicit for later review", () => {
  const record = normalizeCommonsPage(page({ license: "https://creativecommons.org/licenses/by-nd/4.0/" }));
  assert.equal(record.licenseId, "CC BY-ND 4.0");
  assert.equal(record.noDerivatives, true);
  assert.equal(record.rightsSignalEligible, true, "the license signal still does not approve the work");
});

test("Commons search excludes items with an NC license signal", async () => {
  const found = await searchCommons("night", async () => ({ ok: true, json: async () => ({ query: { pages: [page({ license: "https://creativecommons.org/licenses/by-nc-sa/4.0/" })] } }) }), { limit: 1 });
  assert.equal(found.length, 0);
});

test("Commons search accepts a configurable per-page result count within the hard cap", async () => {
  let requested;
  const result = await searchCommons("night train", async url => {
    requested = new URL(url);
    return { ok: true, json: async () => ({ query: { pages: [page()] } }) };
  }, { limit: 12, passes: 1 });
  assert.equal(requested.searchParams.get("gsrlimit"), "12");
  assert.match(requested.searchParams.get("gsrsearch"), /night train/);
  assert.equal(result.length, 1);
});

test("Commons search follows only the requested bounded pages and deduplicates records", async () => {
  const requests = [];
  const results = await searchCommons("夜景", async url => {
    const requested = new URL(url); requests.push(requested);
    const offset = requested.searchParams.get("gsroffset");
    const payload = offset
      ? { query: { pages: [page()] }, continue: { gsroffset: "40", continue: "gsroffset|40" } }
      : { query: { pages: [page(), { ...page(), pageid: 13 }] }, continue: { gsroffset: "20", continue: "gsroffset|20" } };
    return { ok: true, json: async () => payload };
  }, { limit: 2, passes: 2 });
  assert.equal(requests.length, 2);
  assert.equal(requests[0].searchParams.get("gsroffset"), null);
  assert.equal(requests[1].searchParams.get("gsroffset"), "20");
  assert.equal(results.length, 2, "duplicate page ids do not inflate the result count");
});

test("Commons search caps requested results and pages", async () => {
  let calls = 0;
  let requestedLimit;
  await searchCommons("coast", async url => {
    calls += 1;
    requestedLimit = new URL(url).searchParams.get("gsrlimit");
    return { ok: true, json: async () => ({ query: { pages: [] } }) };
  }, { limit: 500, passes: 100 });
  assert.equal(calls, 1, "an empty first page ends the bounded search early");
  assert.equal(requestedLimit, "25");
});

test("Commons search retries a transient server failure a bounded number of times", async () => {
  let calls = 0;
  const result = await searchCommons("forest", async () => {
    calls += 1;
    return calls === 1 ? { ok: false, status: 503 } : { ok: true, json: async () => ({ query: { pages: [page()] } }) };
  });
  assert.equal(calls, 2);
  assert.equal(result.length, 1);
});

test("manual Commons starts enforce a minimum interval and a rolling per-minute cap", () => {
  const limiter = createSearchRateLimiter();
  for (let index = 0; index < 6; index += 1) assert.equal(limiter.allow(index * 2_000), true);
  assert.equal(limiter.allow(10_001), false, "the seventh start in the rolling minute is blocked");
  assert.equal(limiter.allow(10_001), false, "a rejected start does not extend the window");
  assert.equal(limiter.allow(60_000), true, "an expired start leaves room after the rolling minute");

  const intervalLimiter = createSearchRateLimiter();
  assert.equal(intervalLimiter.allow(1_000), true);
  assert.equal(intervalLimiter.allow(2_999), false);
  assert.equal(intervalLimiter.allow(3_000), true);
});

test("Commons discovery preserves non-German multilingual search terms", async () => {
  let requested;
  await searchCommons("台灣 夜景", async url => {
    requested = new URL(url);
    return { ok: true, json: async () => ({ query: { pages: [page()] } }) };
  }, { page: 2 });
  assert.equal(requested.searchParams.get("gsrsearch"), "filetype:video 台灣 夜景");
  assert.equal(requested.searchParams.get("gsroffset"), "10", "the second search page starts after one bounded page of results");
  assert.match(requested.searchParams.get("iiprop"), /metadata/);
  assert.match(requested.searchParams.get("iiprop"), /width/);
  assert.equal(requested.searchParams.get("cllimit"), "50");
  assert.match(requested.searchParams.get("prop"), /categories/);
  assert.match(requested.searchParams.get("prop"), /videoinfo/);
  assert.match(requested.searchParams.get("viprop"), /duration/);
});

test("Commons variant lookup requests metadata only and prefers the lowest bitrate", async () => {
  let requested;
  const record = { ...normalizeCommonsPage(page()), size: 10_000_000 };
  const sources = await fetchCommonsSources(record, async url => {
    requested = new URL(url);
    return { ok: true, json: async () => ({ query: { pages: [{
      pageid: record.pageId,
      videoinfo: [{ derivatives: [
        { src: "https://upload.wikimedia.org/wikipedia/commons/transcoded/a/Quiet_720p.webm", type: "video/webm", width: 1280, height: 720, transcodekey: "720p.vp9.webm" },
        { src: "https://upload.wikimedia.org/wikipedia/commons/transcoded/a/Quiet_360p_560kbs.webm", type: "video/webm", width: 640, height: 360, transcodekey: "360p_560kbs.webm" }
      ] }]
    }] } }) };
  });
  assert.equal(requested.searchParams.get("prop"), "videoinfo");
  assert.equal(requested.searchParams.get("viprop"), "derivatives|size|mime");
  assert.equal(sources[0].label, "360p_560kbs.webm");
  assert.equal(sources[0].bitrate, 560_000);
  assert.equal(sources.find(source => source.label === "Original").isOriginal, true);
  assert.equal(sources.some(source => source.url.includes("720p")), true);
});

test("Commons fill mode advances after a short video and keeps unknown rights as a qualified result", async () => {
  let offset = 0;
  const results = await searchCommons("documentary", async url => {
    const request = new URL(url);
    offset = Number(request.searchParams.get("gsroffset") || 0);
    const record = page();
    record.pageid = offset ? 2 : 1;
    record.title = offset ? "File:long-film.mp4" : "File:short-film.mp4";
    record.videoinfo = [{ duration: offset ? 1800 : 400 }];
    record.imageinfo[0].mime = "video/mp4";
    record.imageinfo[0].url = `https://upload.wikimedia.org/wikipedia/commons/${offset ? "l" : "s"}/film.mp4`;
    if (offset) record.imageinfo[0].extmetadata.LicenseUrl.value = "";
    return { ok: true, json: async () => ({ query: { pages: [record] }, continue: offset ? undefined : { gsroffset: 10 } }) };
  }, { limit: 1, passes: 2, fillQualified: true });
  assert.equal(offset, 10);
  assert.equal(results.funnel.pages, 2);
  assert.equal(results.funnel.runtimeAndFormatQualified, 1);
  assert.equal(results.some(result => result.durationSeconds === 1800 && result.rightsSignalEligible === false), true);
});

test("Commons CC restream mode filters queries to commercial CC/CC0 categories and drops unclear licenses", async () => {
  let requestedUrl = null;
  const clear = page();
  const unclear = page({ license: "" });
  unclear.pageid = 99;
  unclear.imageinfo[0].extmetadata.LicenseShortName.value = "";
  const results = await searchCommons("ocean", async url => {
    requestedUrl = new URL(url);
    return { ok: true, json: async () => ({ query: { pages: [clear, unclear] } }) };
  }, { limit: 5, ccRestreamOnly: true });
  assert.match(requestedUrl.searchParams.get("gsrsearch"), /incategory:"CC-BY-4\.0"/);
  assert.match(requestedUrl.searchParams.get("gsrsearch"), /incategory:"CC-Zero"/);
  assert.equal(results.length, 1);
  assert.equal(results[0].pageId, 12);
});
