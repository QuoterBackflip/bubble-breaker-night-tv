import test from "node:test";
import assert from "node:assert/strict";
import { buildChaosBatchPlan, buildChaosTopicDeck, canStageDiscoveryDuration, classifyDiscoveryCluster, classifyDiscoveryRegion, classifyDiscoveryDuration, discoveryPageQueryKey, filterCurrentSearchResults, filterUnseenDiscoveryPlan, filterUnmanagedDiscoveryResults, isKnownDiscoveryPage, isWithinDiscoveryDurationWindow, normalizeChaosSession, normalizeDiscoveryHistory, rememberChaosBatch, rememberKnownDiscoveryPage, resolveDurationWindow, selectDiverseDiscoveryResults } from "../src/discovery-state.mjs";
import { durationFitsDiscovery } from "../src/commons.mjs";

const topics = ["Japan rail", "Kenya waterfall", "Taiwan craft", "Brazil market", "India textile"];

test("Chaos topic deck avoids recent topics and remains unique within a rotation", () => {
  const deck = buildChaosTopicDeck(topics, ["Japan rail", "Kenya waterfall"], () => 0);
  assert.equal(deck.includes("Japan rail"), false);
  assert.equal(deck.includes("Kenya waterfall"), false);
  assert.equal(new Set(deck).size, deck.length);
  assert.deepEqual(deck.sort(), ["Brazil market", "India textile", "Taiwan craft"]);
});

test("history survives new runs, deduplicates page ids, and caps stored values", () => {
  const first = rememberChaosBatch({}, "Japan rail", ["123", "123", "456"]);
  const second = rememberChaosBatch(first, "Taiwan craft", ["789", "ia:sample-item"]);
  assert.deepEqual(second.topics, ["Japan rail", "Taiwan craft"]);
  assert.deepEqual(second.pageIds, ["123", "456", "789", "ia:sample-item"]);
  assert.deepEqual(normalizeDiscoveryHistory({ topics: ["a", "a"], pageIds: ["01", "bad"] }), { topics: ["a"], pageIds: ["01"] });
});

test("legacy and malformed history shapes normalize without dropping valid history", () => {
  assert.deepEqual(normalizeDiscoveryHistory({ historyPageIds: new Set(["101", "102", "bad"]), recentTopics: ["Japan rail", " Japan rail ", null] }), {
    pageIds: ["101", "102"], topics: ["Japan rail"]
  });
  assert.deepEqual(normalizeDiscoveryHistory(["201", "bad", 202]), { pageIds: ["201", "202"], topics: [] });
  assert.deepEqual(normalizeDiscoveryHistory({ pageIds: ["ccc:event-1", "nasa:Planetary Defenders", "bad/id"] }), { pageIds: ["ccc:event-1", "nasa:Planetary Defenders"], topics: [] });
  assert.deepEqual(normalizeDiscoveryHistory({ pageIds: "not-a-list", topics: null }), { pageIds: [], topics: [] });
  assert.deepEqual(normalizeDiscoveryHistory({ pageIds: "broken", historyPageIds: ["303"], topics: false, recentTopics: ["Taiwan craft"] }), {
    pageIds: ["303"], topics: ["Taiwan craft"]
  });
});

test("search results hide managed candidates but keep previously seen unstaged pages recoverable", () => {
  const found = filterUnmanagedDiscoveryResults([
    { pageId: 1 }, { pageId: "2", alreadyAdded: true }, { pageId: 3 }, { pageId: 4, alreadyAdded: false }
  ], ["1", "4"]);
  assert.deepEqual(found.map(item => String(item.pageId)), ["1", "3", "4"]);
});

test("repeated chaos runs keep earlier unstaged hits visible and hide only staged hits", () => {
  const history = rememberChaosBatch({ pageIds: ["10"], topics: ["Japan rail"] }, "rice farming Vietnam", ["11", "12"]);
  const firstRender = filterUnmanagedDiscoveryResults([{ pageId: "11" }, { pageId: "12" }], new Set(history.pageIds), ["11", "12"]);
  assert.deepEqual(firstRender.map(item => String(item.pageId)), ["11", "12"]);

  const repeatedRun = filterUnmanagedDiscoveryResults([{ pageId: "10" }, { pageId: "11" }, { pageId: "12", alreadyAdded: true }, { pageId: "13" }], new Set(history.pageIds));
  assert.deepEqual(repeatedRun.map(item => String(item.pageId)), ["10", "11", "13"]);
});

test("a new search session shows only its own results and keeps old review records separate", () => {
  const records = [
    { pageId: "old-1", searchSessionId: "session-a" },
    { pageId: "new-1", searchSessionId: "session-b" },
    { pageId: "legacy" }
  ];
  assert.deepEqual(filterCurrentSearchResults(records, "session-b").map(item => item.pageId), ["new-1", "legacy"]);
  assert.deepEqual(filterCurrentSearchResults(records, "session-c").map(item => item.pageId), ["legacy"]);
  assert.equal(records.length, 3, "switching the visible session does not delete stored review records");
});

test("Chaos plans rotate individual search terms and result pages fairly across active adapters", () => {
  const broad = buildChaosBatchPlan([], ["commons", "internet-archive", "nasa", "ccc-media"]);
  assert.equal(broad.length, 19);
  assert.deepEqual([...new Set(broad.map(item => item.tier))], [1, 2, 3]);
  assert.deepEqual([...new Set(broad.map(item => item.source))], ["commons", "internet-archive", "nasa", "ccc-media"]);
  assert.equal(broad[0].query, "documentary");
  assert.equal(broad[1].query, "film");
  assert.equal(broad[2].query, "reportage");
  assert.equal(broad[3].query, "lecture");
  assert.ok(broad.every(item => !/\bOR\b/.test(item.query)));
  assert.ok(broad.every(item => item.query.length <= 320));
  assert.ok(broad.slice(-4).every(item => item.page === 2));
  assert.deepEqual(broad.slice(-4).map(item => item.query), ["video", "video", "video", "recording"]);
  const themed = buildChaosBatchPlan([], ["commons"], { theme: "Japan", videoType: "lecture" });
  assert.equal(themed[0].tier, 0);
  assert.equal(themed[0].query, "Japan lecture");
  assert.equal(themed[0].videoType, "lecture");
});

test("saved Chaos diagnostics retain fallback stages skipped after a sufficient earlier yield", () => {
  const session = normalizeChaosSession({ plan: [{ topic: "Überrasch mich", query: "video", source: "commons", tier: 2 }], index: 1,
    runLog: [{ topic: "Überrasch mich", query: "video", source: "commons", tier: 2, tierLabel: "Breite Videoformate", skipped: true, relevant: 7 }] });
  assert.equal(session.runLog[0].skipped, true);
  assert.equal(session.runLog[0].relevant, 7);
});

test("discovery cluster and region caps prevent single-theme dominance", () => {
  const politics = { title: "Trump at the White House", country: "United States", categories: ["Politics"] };
  assert.equal(classifyDiscoveryCluster(politics), "politics");
  assert.equal(classifyDiscoveryRegion("Kenya"), "Africa");
  const { selected, rejected } = selectDiverseDiscoveryResults([
    ...Array.from({ length: 5 }, (_, index) => ({ ...politics, title: `Political report ${index}`, pageId: String(index) })),
    { title: "Japanese waterfall", country: "Japan", categories: ["Waterfalls"], pageId: "nature" },
    { title: "Kenyan harvest", country: "Kenya", categories: ["Agriculture"], pageId: "africa" }
  ]);
  assert.equal(selected.filter(item => item.discoveryCluster === "politics").length, 3);
  assert.equal(rejected.clusterCap, 2);
  assert.equal(selected.length, 5);
  const broad = selectDiverseDiscoveryResults(
    Array.from({ length: 10 }, (_, index) => ({ ...politics, title: `Political report ${index}`, pageId: `broad-${index}` })),
    [],
    { maxPerCluster: 50, maxPerRegion: 50 }
  );
  assert.equal(broad.selected.length, 10, "broad surprise search keeps eligible finds until its session-wide result cap");
  assert.deepEqual(broad.rejected, { clusterCap: 0, regionCap: 0 });
});

test("saved Chaos session keeps its cursor, counters, and valid IDs across reloads", () => {
  assert.deepEqual(normalizeChaosSession({ active: true, paused: true, plan: [{ topic: "Japan", source: "commons" }, { topic: "Kenya", source: "internet-archive" }, { topic: "Bad", source: "other" }], index: 1,
    pageIds: ["1", "bad"], qualifiedIds: ["2"], stats: { staged: 3, failures: -4 }, batches: 1 }), {
    active: true, paused: true, plan: [{ topic: "Japan", query: "Japan", source: "commons", page: 1, tier: 0, tierLabel: "Themenfeld", videoType: "all" }, { topic: "Kenya", query: "Kenya", source: "internet-archive", page: 1, tier: 0, tierLabel: "Themenfeld", videoType: "all" }], index: 1,
    pageIds: ["1"], qualifiedIds: ["2"], stats: { unknown: 0, outside: 0, excluded: 0, noRightsSignal: 0, unsupported: 0, duplicate: 0, failures: 0, staged: 3, irrelevant: 0, clusterCap: 0, regionCap: 0 }, batches: 1, lastError: "", runId: "", searchSessionId: "", runLog: []
  });
  assert.equal(normalizeChaosSession({ active: true, paused: false, plan: [{ topic: "Japan", source: "commons" }], index: 0, searchSessionId: "kept-session" }).searchSessionId, "kept-session");
  assert.equal(normalizeChaosSession({ plan: [], index: "broken" }), null);
});

test("staging records page IDs and normalized checksums in the known-ID Set", () => {
  const known = rememberKnownDiscoveryPage(new Set(), "ia:sample-item", "AbCdEf");
  assert.equal(known.has("ia:sample-item"), true);
  assert.equal(known.has("sha1:abcdef"), true);
  assert.equal(rememberKnownDiscoveryPage(known, "12").has("12"), true);
  assert.throws(() => rememberKnownDiscoveryPage(new Map(), "13"), /must be stored in a Set/);
});

test("standard duration is 20 to 150 minutes inclusive; short clips require an explicit exception", () => {
  assert.equal(classifyDiscoveryDuration(1_199), "short");
  assert.equal(classifyDiscoveryDuration(1_200), "standard");
  assert.equal(classifyDiscoveryDuration(9_000), "standard");
  assert.equal(classifyDiscoveryDuration(9_001), "long");
  assert.equal(classifyDiscoveryDuration(null), "unknown");
  assert.equal(canStageDiscoveryDuration(1_199), false);
  assert.equal(canStageDiscoveryDuration(1_199, true), true);
  assert.equal(canStageDiscoveryDuration(1_200), true);
  assert.equal(canStageDiscoveryDuration(9_001, true), false);
  assert.equal(canStageDiscoveryDuration(null, true), false);
});

test("Chaos batch plan and history support CC-focused restream sources", () => {
  const ccPlan = buildChaosBatchPlan([], ["commons-cc", "opensource-movies", "fedflix", "peertube"]);
  assert.deepEqual([...new Set(ccPlan.map(item => item.source))], ["commons-cc", "opensource-movies", "fedflix", "peertube"]);
  assert.equal(normalizeDiscoveryHistory({ pageIds: ["osm:item-1", "fedflix:item-2", "prelinger:item-3"] }).pageIds.length, 3);
});

test("surpriseRotation reaches pages 1 to 5 and rotates broader search terms for Commons and CCC", () => {
  const plan = buildChaosBatchPlan([], ["commons", "commons-cc", "ccc-media", "internet-archive"], {
    surpriseRotation: true,
    maxPageDepth: 5,
    recentTopics: []
  });
  const pages = [...new Set(plan.map(entry => entry.page))].sort((a, b) => a - b);
  assert.deepEqual(pages, [1, 2, 3, 4, 5]);

  const commonsQueries = new Set(plan.filter(entry => entry.source === "commons").map(entry => entry.query));
  const cccQueries = new Set(plan.filter(entry => entry.source === "ccc-media").map(entry => entry.query));
  assert.ok(commonsQueries.size >= 4, "Commons should rotate multiple distinct search terms across pages");
  assert.ok(cccQueries.size >= 4, "CCC should rotate multiple distinct search terms across pages");

  const nextRun = buildChaosBatchPlan([], ["commons", "ccc-media"], {
    surpriseRotation: true,
    maxPageDepth: 5,
    recentTopics: ["documentary", "cryptography", "nature"]
  });
  assert.notEqual(nextRun[0].query, plan[0].query, "subsequent runs advance term rotation");
});

test("rememberKnownDiscoveryPage prevents double-querying known pages and filters duplicate SHA1s", () => {
  const known = rememberKnownDiscoveryPage(new Set(), "ccc:talk-1", "DeadBeef01");
  assert.equal(isKnownDiscoveryPage(known, "ccc:talk-1"), true);
  assert.equal(isKnownDiscoveryPage(known, "other-id", "deadbeef01"), true);
  assert.equal(isKnownDiscoveryPage(known, "fresh-id", "cafe1234"), false);

  const initialPlan = buildChaosBatchPlan([], ["commons", "ccc-media"], { surpriseRotation: true, maxPageDepth: 5 });
  const seenKey = discoveryPageQueryKey(initialPlan[0].source, initialPlan[0].query, initialPlan[0].page);
  rememberKnownDiscoveryPage(known, seenKey);

  const filtered = buildChaosBatchPlan([], ["commons", "ccc-media"], {
    surpriseRotation: true,
    maxPageDepth: 5,
    knownPages: known
  });
  assert.equal(filtered.length, initialPlan.length - 1);
  assert.equal(filterUnseenDiscoveryPlan(initialPlan, known).length, initialPlan.length - 1);
});

test("adjustable duration window keeps 20-150 min default and allows 5-20 min only when enabled", () => {
  const standard = resolveDurationWindow(false);
  assert.equal(standard.minSeconds, 1_200);
  assert.equal(standard.maxSeconds, 9_000);
  assert.equal(isWithinDiscoveryDurationWindow(600, false), false);
  assert.equal(isWithinDiscoveryDurationWindow(1_200, false), true);
  assert.equal(durationFitsDiscovery(600), false);

  const withShort = resolveDurationWindow(true);
  assert.equal(withShort.minSeconds, 300);
  assert.equal(withShort.maxSeconds, 9_000);
  assert.equal(isWithinDiscoveryDurationWindow(600, true), true);
  assert.equal(isWithinDiscoveryDurationWindow(300, true), true);
  assert.equal(isWithinDiscoveryDurationWindow(299, true), false);
  assert.equal(isWithinDiscoveryDurationWindow(9_001, true), false);
  assert.equal(durationFitsDiscovery(600, 300), true);
  assert.equal(durationFitsDiscovery(299, 300), false);
});

