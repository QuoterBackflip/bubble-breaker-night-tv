import test from "node:test";
import assert from "node:assert/strict";
import {
  TUV_SOURCES,
  TUV_STATUS_LABELS,
  assessSourceTuvProbe,
  defaultTuvReport,
  runSourceTuvCheck
} from "../src/source-tuv.mjs";

test("defaultTuvReport lists all 10 sources as untested", () => {
  const report = defaultTuvReport();
  assert.equal(report.sources.length, TUV_SOURCES.length);
  assert.equal(report.sources.length, 10);
  for (const src of report.sources) {
    assert.equal(src.status, "untested");
    assert.equal(src.statusLabel, TUV_STATUS_LABELS.untested);
  }
});

test("assessSourceTuvProbe maps working, partial (CCC/NASA), and failing without deleting sources", () => {
  const iaConfig = TUV_SOURCES.find(s => s.id === "internet-archive");
  const working = assessSourceTuvProbe(iaConfig, [{
    title: "Public Domain Documentary",
    description: "Complete archival film with license metadata.",
    publishedAt: "2024-05-01",
    rightsSignalEligible: true,
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    directMediaUrl: "https://archive.org/download/test_item/test_item.mp4",
    technicallyEligible: true
  }], { checked: true, reachable: true, detail: "Medienlink erreichbar (HTTP 200)" }, "", 120);
  assert.equal(working.status, "working");
  assert.equal(working.statusLabel, "Funktioniert");

  const cccConfig = TUV_SOURCES.find(s => s.id === "ccc-media");
  const cccPartial = assessSourceTuvProbe(cccConfig, [{
    title: "CCC Cryptographic Foundations",
    description: "Talk on foundations",
    publishedAt: "2024-12-28",
    directMediaUrl: "https://cdn.media.ccc.de/congress/2024/h264-hd/talk.mp4",
    technicallyEligible: true
  }], { checked: true, reachable: true, detail: "Medienlink erreichbar (HTTP 206)" }, "", 80);
  assert.equal(cccPartial.status, "partial");
  assert.equal(cccPartial.checks.licenseInfoPresent, false);

  const nasaConfig = TUV_SOURCES.find(s => s.id === "nasa");
  const nasaWorking = assessSourceTuvProbe(nasaConfig, [{
    title: "Apollo 11 EVA",
    description: "NASA footage",
    workDate: "1969-07-20T00:00:00Z",
    licenseUrl: "https://www.nasa.gov/nasa-brand-center/images-and-media/",
    discoveryOnly: false,
    directMediaUrl: "https://images-assets.nasa.gov/video/apollo-11/apollo-11~large.mp4"
  }], { checked: true, reachable: true, detail: "Medienlink erreichbar (HTTP 200)" }, "", 60);
  assert.equal(nasaWorking.status, "working");
  assert.equal(nasaWorking.statusLabel, "Funktioniert");

  const nasaPartial = assessSourceTuvProbe(nasaConfig, [{
    title: "Apollo 11 Metadata Only",
    description: "NASA footage without MP4",
    workDate: "1969-07-20T00:00:00Z",
    licenseUrl: "https://www.nasa.gov/nasa-brand-center/images-and-media/",
    discoveryOnly: true,
    directMediaUrl: ""
  }], { checked: false, reachable: false, detail: "Kein Medienlink zum Prüfen." }, "", 60);
  assert.equal(nasaPartial.status, "failing");

  const failing = assessSourceTuvProbe(iaConfig, [], null, "ECONNREFUSED", 45);
  assert.equal(failing.status, "failing");
  assert.equal(failing.statusLabel, "Fehlerhaft");
  assert.equal(failing.checks.connection, false);
});

test("runSourceTuvCheck checks Blender Open Movies and handles failing adapters gracefully", async () => {
  const bbbUuid = "bf1f3fb5-b119-4f9f-9930-8e20e892b898";
  const mockFetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("video.blender.org/api/v1/search/videos")) {
      return new Response(JSON.stringify({
        data: [{
          uuid: bbbUuid,
          name: "Big Buck Bunny",
          description: "Open movie under CC BY 3.0",
          publishedAt: "2008-05-30T00:00:00Z",
          duration: 596,
          channel: { name: "blender_open_movies" },
          account: { name: "blender", displayName: "Blender Foundation" },
          licence: { id: 1, label: "Attribution" },
          url: `https://video.blender.org/videos/watch/${bbbUuid}`
        }]
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes(`video.blender.org/api/v1/videos/${bbbUuid}`)) {
      return new Response(JSON.stringify({
        uuid: bbbUuid,
        name: "Big Buck Bunny",
        duration: 596,
        channel: { name: "blender_open_movies" },
        account: { name: "blender", displayName: "Blender Foundation" },
        files: [{ fileUrl: `https://video.blender.org/object-storage/web_videos/${bbbUuid}-720.mp4`, resolution: { id: 720 }, size: 120000000 }]
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (init.method === "HEAD") {
      return new Response(null, { status: 200 });
    }
    throw new Error("Simulated offline network");
  };

  const blenderResult = await runSourceTuvCheck("blender-open-movies", mockFetch, { probeMedia: true });
  assert.equal(blenderResult.id, "blender-open-movies");
  assert.equal(blenderResult.checks.connection, true);
  assert.equal(blenderResult.checks.search, true);
  assert.equal(blenderResult.checks.usableResults, true);
  assert.equal(blenderResult.checks.directPlaybackPossible, true);

  const failingFetch = async () => { throw new Error("Network down"); };
  const prelingerOffline = await runSourceTuvCheck("prelinger", failingFetch, { probeMedia: false });
  assert.equal(prelingerOffline.id, "prelinger");
  assert.equal(prelingerOffline.status, "failing");
  assert.match(prelingerOffline.error, /Network down/);
});
