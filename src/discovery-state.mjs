export const HISTORY_PAGE_LIMIT = 5_000;
export const HISTORY_TOPIC_LIMIT = 80;
export const TOPIC_COOLDOWN = 16;
export const MIN_SHORT_WINDOW_SECONDS = 5 * 60;
export const MIN_STANDARD_SECONDS = 20 * 60;
export const MAX_STANDARD_SECONDS = 150 * 60;
export const MAX_DISCOVERY_PAGE_DEPTH = 5;
export const MAX_DISCOVERY_PER_CLUSTER = 3;
export const MAX_DISCOVERY_PER_REGION = 5;

function listValues(value) {
  if (Array.isArray(value) || value instanceof Set) return [...value];
  return [];
}

function firstList(...values) {
  return values.find(value => Array.isArray(value) || value instanceof Set) ?? [];
}

function normalizePageIds(value) {
  return [...new Set(listValues(value).map(id => String(id).trim()).filter(id =>
    /^\d{1,20}$/.test(id) ||
    /^(?:ia|prelinger|osm|fedflix|ccc|nasa|ia-cursor|eu|loc|commons-cat):[\w .:/()-]{1,160}$/.test(id) ||
    /^pt:[a-z0-9.-]{1,253}:[0-9a-f-]{36}$/i.test(id)
  ))].slice(-HISTORY_PAGE_LIMIT);
}

export function normalizeDiscoveryHistory(value) {
  // Accept the canonical persisted object and the Set/array forms used by older callers.
  // A malformed field is treated as empty without throwing or touching other saved state.
  const pages = normalizePageIds(value instanceof Set || Array.isArray(value) ? value : firstList(value?.pageIds, value?.historyPageIds, value?.seenPageIds));
  const rawTopics = listValues(firstList(value?.topics, value?.recentTopics, value?.topicHistory));
  const topics = rawTopics.filter(topic => topic != null).map(topic => String(topic).trim().slice(0, 100)).filter(Boolean);
  return {
    pageIds: pages,
    topics: [...new Set(topics)].slice(-HISTORY_TOPIC_LIMIT)
  };
}

export function buildChaosTopicDeck(topics, recentTopics = [], random = Math.random) {
  const all = [...new Set(topics.map(topic => String(topic).trim()).filter(Boolean))];
  if (!all.length) return [];
  const recent = new Set(recentTopics.slice(-TOPIC_COOLDOWN));
  const available = all.filter(topic => !recent.has(topic));
  const deck = [...(available.length ? available : all)];
  for (let index = deck.length - 1; index > 0; index -= 1) {
    const selected = Math.max(0, Math.min(index, Math.floor(random() * (index + 1))));
    [deck[index], deck[selected]] = [deck[selected], deck[index]];
  }
  return deck;
}

export function rememberChaosBatch(history, topic, pageIds = []) {
  const normalized = normalizeDiscoveryHistory(history);
  const nextTopics = topic ? [...normalized.topics, String(topic).trim().slice(0, 100)] : normalized.topics;
  const nextPages = normalizePageIds([...normalized.pageIds, ...pageIds.map(String)]);
  return normalizeDiscoveryHistory({ topics: nextTopics, pageIds: nextPages });
}

const CLUSTER_RULES = [
  ["politics", /\b(politic|political|president|government|election|congress|parliament|white house|trump|minister|campaign|diplomacy)\b/i],
  ["conflict", /\b(war|military|army|battle|conflict|weapon|defen[cs]e|veteran|protest|riot)\b/i],
  ["nature", /\b(wildlife|animal|bird|forest|river|waterfall|reef|coral|ocean|underwater|glacier|volcano|wetland|floodplain|kelp|bees|desert|mountain|coast|island|woodland|night sky)\b/i],
  ["transport", /\b(train|railway|locomotive|transport|aviation|aircraft|ship|harbor|fishing vessel)\b/i],
  ["science", /\b(space|astronomy|observatory|solar|science|research|laboratory|technology|engineering)\b/i],
  ["culture", /\b(festival|dance|craft|craftsmanship|market|harvest|farming|food|music|architecture|film|cinema|art|traditional)\b/i],
  ["daily-life", /\b(village|city life|street|rural|public transport|school|work|family|daily life)\b/i]
];

export function classifyDiscoveryCluster(record = {}) {
  const text = [record.title, record.description, ...(Array.isArray(record.categories) ? record.categories : [])].filter(Boolean).join(" ");
  const cluster = CLUSTER_RULES.find(([, pattern]) => pattern.test(text))?.[0];
  if (cluster) return cluster;
  return record.discoveryTopic ? `topic:${String(record.discoveryTopic).trim().toLocaleLowerCase().slice(0, 80)}` : "other";
}

export function classifyDiscoveryRegion(country = "") {
  const value = String(country).trim().toLocaleLowerCase();
  if (!value || /^(nicht angegeben|unknown|n\/a|unspecified)$/.test(value)) return "unknown";
  const groups = [
    ["Africa", /africa|kenya|tanzania|morocco|senegal|botswana|nigeria|ghana|ethiopia|lagos/],
    ["Asia", /asia|japan|india|india|rajasthan|taiwan|vietnam|bangladesh|philippines|indonesia|seoul|korea|mongolia|thailand|uzbekistan|cambodia|china|pakistan/],
    ["Europe", /europe|norway|finland|portugal|iceland|georgia|slovenia|greece|poland|switzerland|estonia|turkey|istanbul/],
    ["Americas", /america|brazil|mexico|chile|patagonia|amazon|canada|united states|usa|argentina|peru/],
    ["Oceania", /oceania|australia|new zealand/]
  ];
  return groups.find(([, pattern]) => pattern.test(value))?.[0] || "other";
}

export function selectDiverseDiscoveryResults(results, existing = [], options = {}) {
  const clusterLimit = options.maxPerCluster ?? MAX_DISCOVERY_PER_CLUSTER;
  const regionLimit = options.maxPerRegion ?? MAX_DISCOVERY_PER_REGION;
  const clusters = new Map(); const regions = new Map();
  for (const record of existing) {
    const cluster = record.discoveryCluster || classifyDiscoveryCluster(record);
    const region = record.discoveryRegion || classifyDiscoveryRegion(record.country);
    clusters.set(cluster, (clusters.get(cluster) || 0) + 1);
    regions.set(region, (regions.get(region) || 0) + 1);
  }
  const selected = []; const rejected = { clusterCap: 0, regionCap: 0 };
  for (const record of results) {
    const cluster = classifyDiscoveryCluster(record);
    const region = classifyDiscoveryRegion(record.country);
    const decorated = { ...record, discoveryCluster: cluster, discoveryRegion: region };
    if ((clusters.get(cluster) || 0) >= clusterLimit) { rejected.clusterCap += 1; continue; }
    if (region !== "unknown" && (regions.get(region) || 0) >= regionLimit) { rejected.regionCap += 1; continue; }
    selected.push(decorated);
    clusters.set(cluster, (clusters.get(cluster) || 0) + 1);
    if (region !== "unknown") regions.set(region, (regions.get(region) || 0) + 1);
  }
  return { selected, rejected };
}

export function classifyDiscoveryDuration(seconds) {
  if (!Number.isFinite(Number(seconds)) || Number(seconds) <= 0) return "unknown";
  if (Number(seconds) < MIN_STANDARD_SECONDS) return "short";
  if (Number(seconds) > MAX_STANDARD_SECONDS) return "long";
  return "standard";
}

export function isWithinDiscoveryDurationWindow(seconds, includeShort5To20 = false) {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return false;
  const minSeconds = includeShort5To20 === true ? MIN_SHORT_WINDOW_SECONDS : MIN_STANDARD_SECONDS;
  return value >= minSeconds && value <= MAX_STANDARD_SECONDS;
}

export function resolveDurationWindow(includeShort5To20 = false) {
  const shortEnabled = includeShort5To20 === true;
  return {
    includeShort5To20: shortEnabled,
    minSeconds: shortEnabled ? MIN_SHORT_WINDOW_SECONDS : MIN_STANDARD_SECONDS,
    maxSeconds: MAX_STANDARD_SECONDS,
    label: shortEnabled ? "5–150 Min. (inkl. 5–20 Min. Kurzvideo-Ausnahme)" : "20–150 Min."
  };
}

export function canStageDiscoveryDuration(seconds, shortException = false) {
  const kind = classifyDiscoveryDuration(seconds);
  return kind === "standard" || (kind === "short" && shortException === true);
}

export function filterUnmanagedDiscoveryResults(results) {
  // A browser-side "seen" history is not a disposition. It can contain a
  // search result that was never staged, and hiding it would make that
  // candidate impossible to recover. Only the persisted server catalog is
  // authoritative for whether a result is already managed.
  return results.filter(item => !item.alreadyAdded);
}

export function filterCurrentSearchResults(results, sessionId) {
  return results.filter(item => !item.searchSessionId || item.searchSessionId === sessionId);
}

const ALLOWED_DISCOVERY_SOURCES = ["commons", "commons-cc", "internet-archive", "opensource-movies", "fedflix", "prelinger", "blender-open-movies", "nasa", "ccc-media", "peertube", "europeana", "loc"];

const SURPRISE_TOPIC_DECK = [
  "documentary", "science", "astronomy", "animation", "computer", "cryptography",
  "archive", "silent film", "feature film", "nature", "railway", "architecture",
  "electronics", "music", "ocean", "history", "retrocomputing", "space",
  "physics", "festival", "observatory", "wildlife", "cinema", "technology",
  "Dokumentation", "Wissenschaft", "Technik", "Weltraum"
];

const COMMONS_SURPRISE_TERMS = [
  "documentary", "nature", "science", "architecture", "history", "railway",
  "wildlife", "observatory", "ocean", "festival", "aviation", "culture",
  "film", "astronomy", "craftsmanship", "music"
];

const COMMONS_CC_SURPRISE_TERMS = [
  "documentary", "nature", "lecture", "science", "animation", "history",
  "architecture", "wildlife", "ocean", "astronomy", "music", "culture"
];

const CCC_SURPRISE_TERMS = [
  "cryptography", "computer", "privacy", "network", "hardware", "science",
  "lecture", "Technik", "security", "linux", "open source", "software",
  "space", "retrocomputing", "Datenschutz", "Chaos"
];

const IA_SURPRISE_TERMS = [
  "documentary", "science", "history", "nature", "film", "animation",
  "space", "technology", "silent film", "feature film", "architecture", "aviation"
];

const NASA_SURPRISE_TERMS = [
  "apollo", "galaxy", "observatory", "mars", "solar", "telescope",
  "iss", "nebula", "artemis", "hubble"
];

const PRELINGER_SURPRISE_TERMS = [
  "industry", "city", "transport", "science", "highway", "school",
  "engineering", "aviation", "architecture"
];

const PEERTUBE_SURPRISE_TERMS = [
  "documentary", "lecture", "science", "linux", "nature", "history",
  "animation", "technology", "music", "astronomy"
];

export function buildChaosBatchPlan(topics, sources = ["commons", "internet-archive"]) {
  // Preserve the old call shape for stored clients. Keep each query to one
  // ordinary term: the public indexes do not share a reliable OR-query syntax.
  const options = arguments[2] || {};
  const sourceList = [...new Set(sources.filter(source => ALLOWED_DISCOVERY_SOURCES.includes(source)))];
  const theme = String(options.theme || "").trim().slice(0, 80);
  const videoType = String(options.videoType || "all");
  const typeTerms = {
    all: ["documentary", "film", "reportage", "lecture", "animation", "concert", "recording", "video"],
    documentary: ["documentary", "documental", "Dokumentation", "documentaire"],
    film: ["film", "movie", "película", "映画"],
    "music-video": ["music video", "videoclip", "Musikvideo", "concert"],
    reportage: ["reportage", "report", "reportaje", "Bericht"],
    lecture: ["lecture", "talk", "Vortrag", "conferencia"],
    animation: ["animation", "animación", "動畫", "アニメーション"],
    "live-recording": ["live recording", "concert", "performance", "Aufzeichnung"],
    other: ["video", "film", "recording"], unknown: ["video", "film", "recording"]
  }[videoType] || ["documentary", "film", "reportage", "lecture", "animation", "concert", "recording", "video"];
  const variants = [...new Set(typeTerms)];
  const defaultBySource = { commons: "documentary", "commons-cc": "documentary", "internet-archive": "film", "opensource-movies": "documentary", fedflix: "documentary", prelinger: "film", "blender-open-movies": "animation", nasa: "video", "ccc-media": "lecture", peertube: "documentary" };
  const tiers = [];
  if (theme) tiers.push({ tier: 0, label: "Themenfeld · enge Suche", queries: sourceList.map(source => ({ source, query: `${theme} ${videoType === "all" ? (defaultBySource[source] || variants[0]) : variants[0]}`.slice(0, 320) })) });

  if (options.surpriseRotation === true && !theme && videoType === "all") {
    const recentTopics = Array.isArray(options.recentTopics) ? options.recentTopics : [];
    const deck = buildChaosTopicDeck(SURPRISE_TOPIC_DECK, recentTopics);
    const maxPageDepth = Math.max(1, Math.min(MAX_DISCOVERY_PAGE_DEPTH, Math.floor(Number(options.maxPageDepth) || MAX_DISCOVERY_PAGE_DEPTH)));
    const runOffset = recentTopics.length;
    const sourceTopicFor = (source, idx) => {
      const pos = idx + runOffset;
      if (source === "blender-open-movies") return ["Big Buck Bunny", "Sintel", "Tears of Steel"][pos % 3];
      if (source === "ccc-media") return CCC_SURPRISE_TERMS[pos % CCC_SURPRISE_TERMS.length];
      if (source === "commons") return COMMONS_SURPRISE_TERMS[pos % COMMONS_SURPRISE_TERMS.length];
      if (source === "commons-cc") return COMMONS_CC_SURPRISE_TERMS[pos % COMMONS_CC_SURPRISE_TERMS.length];
      if (source === "nasa") return NASA_SURPRISE_TERMS[pos % NASA_SURPRISE_TERMS.length];
      if (source === "prelinger") return PRELINGER_SURPRISE_TERMS[pos % PRELINGER_SURPRISE_TERMS.length];
      if (source === "peertube") return PEERTUBE_SURPRISE_TERMS[pos % PEERTUBE_SURPRISE_TERMS.length];
      if (["internet-archive", "opensource-movies", "fedflix"].includes(source)) return IA_SURPRISE_TERMS[pos % IA_SURPRISE_TERMS.length];
      return deck[pos % deck.length] || variants[pos % variants.length];
    };
    const clampPage = page => Math.max(1, Math.min(maxPageDepth, page));
    tiers.push({
      tier: 1,
      label: "Überraschung · Themenrotation (Seite 1)",
      queries: sourceList.map((source, index) => ({ source, query: sourceTopicFor(source, index), page: 1 }))
    });
    tiers.push({
      tier: 2,
      label: "Quellenkategorien · Vielfalt (Seiten 2–3)",
      queries: sourceList.flatMap((source, index) => {
        const altQuery = source === "commons" ? COMMONS_SURPRISE_TERMS[(index + runOffset + 3) % COMMONS_SURPRISE_TERMS.length]
          : source === "commons-cc" ? COMMONS_CC_SURPRISE_TERMS[(index + runOffset + 3) % COMMONS_CC_SURPRISE_TERMS.length]
            : source === "internet-archive" ? ["collection:opensource_movies", "collection:feature_films"][(index + runOffset) % 2]
              : source === "opensource-movies" ? "animation"
                : source === "fedflix" ? "science"
                  : source === "prelinger" ? "documentary"
                    : source === "blender-open-movies" ? "Sintel"
                      : source === "ccc-media" ? CCC_SURPRISE_TERMS[(index + runOffset + 4) % CCC_SURPRISE_TERMS.length]
                        : source === "peertube" ? PEERTUBE_SURPRISE_TERMS[(index + runOffset + 3) % PEERTUBE_SURPRISE_TERMS.length]
                          : NASA_SURPRISE_TERMS[(index + runOffset + 2) % NASA_SURPRISE_TERMS.length];
        return [
          { source, query: altQuery, page: clampPage(2) },
          { source, query: sourceTopicFor(source, index + sourceList.length + 1), page: clampPage(3) }
        ];
      })
    });
    tiers.push({
      tier: 3,
      label: "Tiefe Archivseiten (Seiten 4–5)",
      queries: sourceList.flatMap((source, index) => {
        const deepQueries = [
          { source, query: sourceTopicFor(source, index + 5), page: clampPage(4) }
        ];
        if (maxPageDepth >= 5) {
          deepQueries.push({ source, query: sourceTopicFor(source, index + 9), page: clampPage(5) });
        }
        return deepQueries;
      })
    });
    const rawPlan = tiers.flatMap(entry => entry.queries.map(({ source, query, page = 1 }) => ({
      topic: query || "Überrasch mich", query, source, page, tier: entry.tier, tierLabel: entry.label, videoType
    })));
    return options.knownPages instanceof Set ? filterUnseenDiscoveryPlan(rawPlan, options.knownPages) : rawPlan;
  }

  const rotatedTerms = sourceList.map((source, index) => ({ source, query: variants[index % variants.length] }));
  tiers.push({ tier: 1, label: "Videoarten · Einzelbegriffe", queries: rotatedTerms });
  if (variants.length > sourceList.length) tiers.push({ tier: 1, label: "Videoarten · Rotation", queries: sourceList.map((source, index) => ({ source, query: variants[(index + sourceList.length) % variants.length] })) });
  tiers.push({ tier: 2, label: "Quellenkategorien · gezielte Suche", queries: sourceList.flatMap(source => {
    const terms = source === "commons" ? ["documentary film", 'incategory:"Documentary films"']
      : source === "commons-cc" ? ["documentary", "nature"]
        : source === "internet-archive" ? ["collection:opensource_movies", "collection:feature_films"]
          : source === "opensource-movies" ? ["documentary", "animation"]
            : source === "fedflix" ? ["documentary", "science"]
              : source === "prelinger" ? ["documentary", "industry"]
                : source === "blender-open-movies" ? ["Big Buck Bunny"]
                  : source === "ccc-media" ? ["recording", "conference talk"]
                    : source === "peertube" ? ["documentary", "lecture"] : ["video"];
    return terms.map(query => ({ source, query }));
  }) });
  tiers.push({ tier: 3, label: "Weitere Ergebnisseiten", queries: sourceList.map(source => ({ source, query: source === "ccc-media" ? "recording" : ["peertube", "commons-cc", "opensource-movies", "fedflix"].includes(source) ? "documentary" : "video", page: 2 })) });
  return tiers.flatMap(entry => entry.queries.map(({ source, query, page = 1 }) => ({ topic: theme || "Überrasch mich", query, source, page, tier: entry.tier, tierLabel: entry.label, videoType })));
}

export function normalizeChaosSession(value) {
  if (!value || typeof value !== "object" || !Array.isArray(value.plan) || !Number.isInteger(value.index)) return null;
  const plan = value.plan.filter(item => item && typeof item.topic === "string" && item.topic.trim() &&
    ALLOWED_DISCOVERY_SOURCES.includes(item.source)).map(item => ({ topic: item.topic.trim().slice(0, 100), query: typeof item.query === "string" ? item.query.slice(0, 320) : item.topic.trim().slice(0, 100), source: item.source, page: Math.max(1, Math.min(20, Math.floor(Number(item.page) || 1))), tier: Math.max(0, Math.min(3, Math.floor(Number(item.tier) || 0))), tierLabel: typeof item.tierLabel === "string" ? item.tierLabel.slice(0, 80) : "Themenfeld", videoType: typeof item.videoType === "string" ? item.videoType : "all" }));
  const pageIds = normalizePageIds(value.pageIds);
  const qualifiedIds = normalizePageIds(value.qualifiedIds);
  const rawStats = value.stats && typeof value.stats === "object" ? value.stats : {};
  const statKeys = ["unknown", "outside", "excluded", "noRightsSignal", "unsupported", "duplicate", "failures", "staged", "irrelevant", "clusterCap", "regionCap"];
  const stats = Object.fromEntries(statKeys.map(key => [key, Number.isFinite(Number(rawStats[key])) ? Math.max(0, Math.floor(Number(rawStats[key]))) : 0]));
  const runLog = Array.isArray(value.runLog) ? value.runLog.slice(-500).filter(row => row && typeof row === "object" && typeof row.topic === "string" && ALLOWED_DISCOVERY_SOURCES.includes(row.source)).map(row => ({
    topic: row.topic.trim().slice(0, 100), query: typeof row.query === "string" ? row.query.slice(0, 320) : row.topic.trim().slice(0, 100), source: row.source, page: Math.max(1, Math.min(20, Math.floor(Number(row.page) || 1))), tier: Math.max(0, Math.min(2, Math.floor(Number(row.tier) || 0))), tierLabel: typeof row.tierLabel === "string" ? row.tierLabel.slice(0, 80) : "Themenfeld",
    received: Math.max(0, Math.floor(Number(row.received) || 0)), relevant: Math.max(0, Math.floor(Number(row.relevant) || 0)),
    apiPages: Math.max(0, Math.floor(Number(row.apiPages) || 0)), qualifiedBeforeDate: Math.max(0, Math.floor(Number(row.qualifiedBeforeDate) || 0)),
    staged: Math.max(0, Math.floor(Number(row.staged) || 0)), rejectedIrrelevant: Math.max(0, Math.floor(Number(row.rejectedIrrelevant) || 0)),
    clusterCap: Math.max(0, Math.floor(Number(row.clusterCap) || 0)), regionCap: Math.max(0, Math.floor(Number(row.regionCap) || 0)),
    dateFiltered: Math.max(0, Math.floor(Number(row.dateFiltered) || 0)), unknownDate: Math.max(0, Math.floor(Number(row.unknownDate) || 0)),
    unknownDuration: Math.max(0, Math.floor(Number(row.unknownDuration) || 0)), outsideDuration: Math.max(0, Math.floor(Number(row.outsideDuration) || 0)),
    unsafeMetadata: Math.max(0, Math.floor(Number(row.unsafeMetadata) || 0)), unsupportedFormat: Math.max(0, Math.floor(Number(row.unsupportedFormat) || 0)),
    missingLicenseSignal: Math.max(0, Math.floor(Number(row.missingLicenseSignal) || 0)), dateMode: typeof row.dateMode === "string" ? row.dateMode.slice(0, 100) : "",
    skipped: row.skipped === true,
    error: typeof row.error === "string" ? row.error.slice(0, 240) : ""
  })) : [];
  return { active: value.active === true, paused: value.paused === true, plan, index: Math.max(0, Math.min(value.index, plan.length)), pageIds, qualifiedIds,
    stats, batches: Number.isFinite(Number(value.batches)) ? Math.max(0, Math.floor(Number(value.batches))) : 0,
    lastError: typeof value.lastError === "string" ? value.lastError.slice(0, 300) : "", runId: typeof value.runId === "string" ? value.runId.slice(0, 80) : "",
    searchSessionId: typeof value.searchSessionId === "string" ? value.searchSessionId.slice(0, 80) : "", runLog };
}

export function discoveryPageQueryKey(source, query, page = 1) {
  const safeSource = String(source || "").trim().toLowerCase();
  const safeQuery = String(query || "").trim().toLowerCase().slice(0, 160);
  const safePage = Math.max(1, Math.min(20, Math.floor(Number(page) || 1)));
  return `query:${safeSource}:p${safePage}:${safeQuery}`;
}

export function isKnownDiscoveryPage(known, pageId, sha1 = "") {
  if (!(known instanceof Set)) return false;
  const id = String(pageId || "").trim();
  if (id && known.has(id)) return true;
  const checksum = String(sha1 || "").trim().toLowerCase();
  return Boolean(checksum && known.has(`sha1:${checksum}`));
}

export function filterUnseenDiscoveryPlan(plan, known) {
  if (!(known instanceof Set)) return Array.isArray(plan) ? [...plan] : [];
  return (Array.isArray(plan) ? plan : []).filter(item => {
    const key = discoveryPageQueryKey(item?.source, item?.query, item?.page || 1);
    return !known.has(key);
  });
}

export function rememberKnownDiscoveryPage(known, pageId, sha1 = "") {
  if (!(known instanceof Set)) throw new TypeError("Known discovery IDs must be stored in a Set.");
  const id = String(pageId || "").trim();
  if (id) known.add(id);
  const checksum = String(sha1 || "").trim().toLowerCase();
  if (checksum) known.add(`sha1:${checksum}`);
  return known;
}

