import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("the source catalog has complete entries and keeps integrations separate from research leads", async () => {
  const catalog = JSON.parse(await readFile(path.join(root, "data", "source-catalog.json"), "utf8"));
  assert.equal(catalog.targetSources, 101);
  assert.equal(catalog.cataloguedCount, 101);
  assert.equal(catalog.sources.length, 101);
  assert.equal(new Set(catalog.sources.map(source => source.id)).size, 101);
  for (const source of catalog.sources) {
    assert.ok(source.name && source.operator && source.contentType && source.region && source.url, source.id);
    assert.ok(source.discovery.method && source.discovery.metadataAndRuntime && source.discovery.directHttpsBrowserPlayback, source.id);
    assert.ok(source.rights.licenseStatus && source.rights.termsStatus, source.id);
    assert.ok(source.safeStreamReview.status && source.safeStreamReview.requirement, source.id);
    assert.ok(source.review.catalogStatus && source.review.adapterStatus, source.id);
    assert.equal(new URL(source.url).protocol, "https:", source.id);
  }
  const active = catalog.sources.filter(source => source.review.adapterStatus.startsWith("active-"));
  assert.equal(active.length, 4);
  assert.deepEqual(active.map(source => source.id), ["SRC-001", "SRC-002", "SRC-003", "SRC-101"]);
  assert.equal(active.filter(source => source.review.adapterStatus !== "active-discovery-only").length, 3);
  assert.equal(catalog.verifiedSourceCount, 4);
  assert.equal(catalog.broadcastCandidateAdapterCount, 3);
  const ccc = active.at(-1);
  assert.match(ccc.rights.licenseStatus, /not a structured API field|No item-level license/);
  assert.equal(ccc.review.adapterStatus, "active-manual-rights-review");
});

test("the source audit assigns an explicit evidence-backed status to every catalog row", async () => {
  const audit = JSON.parse(await readFile(path.join(root, "data", "source-audit.json"), "utf8"));
  assert.equal(audit.sources.length, 101);
  assert.deepEqual(audit.summary.classificationCounts, { "aktiv verifiziert": 3, "aktiv Discovery-only": 1, integrierbar: 2, ungeeignet: 1, ungeklärt: 94 });
  for (const source of audit.sources) {
    assert.ok(source.classification && source.evidence && source.evidenceUrl, source.id);
    for (const field of ["actualExistence", "apiFeedSearch", "rightsAndLiveRedistribution", "langVideo20to150Min", "directHttpsBrowserCodec", "latestPublication", "reliability", "duplicates"]) assert.ok(source[field], `${source.id} missing ${field}`);
  }
});
