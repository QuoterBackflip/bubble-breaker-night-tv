import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("the source catalog has complete entries and keeps integrations separate from research leads", async () => {
  const catalog = JSON.parse(await readFile(path.join(root, "data", "source-catalog.json"), "utf8"));
  assert.equal(catalog.targetSources, 102);
  assert.equal(catalog.cataloguedCount, 102);
  assert.equal(catalog.sources.length, 102);
  assert.equal(new Set(catalog.sources.map(source => source.id)).size, 102);
  for (const source of catalog.sources) {
    assert.ok(source.name && source.operator && source.contentType && source.region && source.url, source.id);
    assert.ok(source.discovery.method && source.discovery.metadataAndRuntime && source.discovery.directHttpsBrowserPlayback, source.id);
    assert.ok(source.rights.licenseStatus && source.rights.termsStatus, source.id);
    assert.ok(source.safeStreamReview.status && source.safeStreamReview.requirement, source.id);
    assert.ok(source.review.catalogStatus && source.review.adapterStatus, source.id);
    assert.equal(new URL(source.url).protocol, "https:", source.id);
  }
  const active = catalog.sources.filter(source => source.review.adapterStatus.startsWith("active-"));
  assert.equal(active.length, 6);
  assert.deepEqual(active.map(source => source.id), ["SRC-001", "SRC-002", "SRC-003", "SRC-007", "SRC-101", "SRC-102"]);
  assert.equal(active.filter(source => source.review.adapterStatus !== "active-discovery-only").length, 6);
  assert.equal(catalog.verifiedSourceCount, 6);
  assert.equal(catalog.broadcastCandidateAdapterCount, 6);
  const ccc = active.find(source => source.id === "SRC-101");
  assert.match(ccc.rights.licenseStatus, /not a structured API field|No item-level license/);
  assert.equal(ccc.review.adapterStatus, "active-manual-rights-review");
  const prelinger = active.find(source => source.id === "SRC-007");
  assert.match(prelinger.discovery.method, /collection:prelinger/);
  assert.match(prelinger.rights.licenseStatus, /Per-item/);
  assert.equal(prelinger.review.adapterStatus, "active-manual-rate-limited");
  const blender = active.find(source => source.id === "SRC-102");
  assert.equal(blender.review.adapterStatus, "active-manual-rights-review");
  assert.match(blender.rights.licenseStatus, /API says Unknown/);
});

test("the source audit assigns an explicit evidence-backed status to every catalog row", async () => {
  const audit = JSON.parse(await readFile(path.join(root, "data", "source-audit.json"), "utf8"));
  assert.equal(audit.sources.length, 102);
  assert.deepEqual(audit.summary.classificationCounts, { "aktiv verifiziert": 6, "aktiv Discovery-only": 0, integrierbar: 2, ungeeignet: 1, ungeklärt: 93 });
  for (const source of audit.sources) {
    assert.ok(source.classification && source.evidence && source.evidenceUrl, source.id);
    for (const field of ["actualExistence", "apiFeedSearch", "rightsAndLiveRedistribution", "langVideo20to150Min", "directHttpsBrowserCodec", "latestPublication", "reliability", "duplicates"]) assert.ok(source[field], `${source.id} missing ${field}`);
  }
});
