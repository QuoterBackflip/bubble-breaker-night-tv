import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const catalogPath = path.join(root, "data", "source-catalog.json");
const catalog = JSON.parse(await fs.readFile(catalogPath, "utf8"));
const auditedAt = "2026-11-02";
const references = {
  nasaAdapter: { url: "https://images-api.nasa.gov/search", evidence: "Live search via official NASA API returned query hits and asset manifests. A concrete NASA+ documentary was probed from its direct HTTPS asset: HTTP 200 video/mp4, H.264/AAC, duration 4,502.677 s (75m 2.677s). NASA date_created is not an upload timestamp. NASA's official media guidelines reserve third-party material, identifiable-person and endorsement restrictions; the official Planetary Defenders page lists NASA+ / YouTube and download availability but gives no blanket Twitch/Kick or music/third-party license. The adapter remains discovery-only and cannot stage or broadcast." },
  nasaApi: { url: "https://images.nasa.gov/docs/images.nasa.gov_api_docs.pdf", evidence: "Offizielle API-Dokumentation beschreibt Suche über images-api.nasa.gov/search und Video als Inhaltstyp. Discovery technisch plausibel; konkrete Assets, Rechtekette und Browserstreams ungetestet." },
  locApi: { url: "https://www.loc.gov/apis/json-and-yaml/", evidence: "Offizielle LoC-API deckt digitalisierte Videos und JSON-Suche ab, ist öffentlich und rate-limited. Die API ist keine Rechtefreigabe; Screening-Room-Langformate und direkte Player-URLs müssen je Asset geprüft werden." },
  smithsonian: { url: "https://www.si.edu/openaccess/faq", evidence: "Offizielle FAQ sagt, Audio/Video sei teilweise nicht in Open Access enthalten; CC0 gilt nur für entsprechend gekennzeichnete Assets und beseitigt keine Dritt-, Persönlichkeits- oder Musikrechte. Für diesen Video-Feed daher ungeeignet, bis eigener freier Video-Bestand belegt ist." },
  europeana: { url: "https://pro.europeana.eu/page/get-api", evidence: "Offizielle Europeana-API-Dokumentation beschreibt API-Zugang und Suche. API-Key erforderlich; API-Discovery technisch integrierbar. Rechte gelten je Objekt, Medien-URL/Streaming und Langvideo-Format nicht verifiziert." },
  archiveApi: { url: "https://archive.org/advancedsearch.php", evidence: "Vorhandener Adapter und Tests verwenden Advanced Search plus Item-Metadaten. Resultate sind rate-limited, Laufzeit/Dateivarianten werden pro Item geprüft; Lizenz-/Uploaderangaben sind keine Weiterverbreitungsgenehmigung." },
  commonsApi: { url: "https://commons.wikimedia.org/w/api.php", evidence: "Vorhandener MediaWiki-Adapter und Tests prüfen Datei-Metadaten/Video-Varianten. Lizenz ist dateispezifisch und keine pauschale Musik-, Persönlichkeits- oder Plattformfreigabe." },
  cccMedia: { url: "https://api.media.ccc.de/public/events/search?q=climate&page=1", evidence: "Live API search returned actual long-form recordings. A fresh 71m 22.513s video released 2026-11-01 returned HTTP 200 video/mp4 with byte-range support; ffprobe reported H.264/AAC. API provides release_date, not event date, and the license is absent from API metadata. CCC says the license is displayed in the exact video or its metadata; if absent, contact the organizer. Adapter stages only a blocked candidate for individual content, license, music, third-party, Twitch and Kick review." }
};

const researched = new Map([
  ["SRC-001", { classification: "aktiv verifiziert", evidence: references.archiveApi }],
  ["SRC-002", { classification: "aktiv verifiziert", evidence: references.commonsApi }],
  ["SRC-003", { classification: "aktiv Discovery-only", evidence: references.nasaAdapter }],
  ["SRC-007", { classification: "aktiv verifiziert", evidence: references.archiveApi }],
  ["SRC-101", { classification: "aktiv verifiziert", evidence: references.cccMedia }],
  ["SRC-102", { classification: "aktiv verifiziert", evidence: { url: "https://studio.blender.org/films/", evidence: "Blender Open Movies official films checked; film page cites CC BY 3.0 while API returns Unknown." } }],
  ["SRC-004", { classification: "integrierbar", evidence: references.locApi }],
  ["SRC-006", { classification: "ungeeignet", evidence: references.smithsonian }],
  ["SRC-070", { classification: "integrierbar", evidence: references.europeana }]
]);

const rows = catalog.sources.map(source => {
  const investigation = researched.get(source.id);
  const active = source.review?.adapterStatus?.startsWith("active-");
  const discoveryOnly = source.review?.adapterStatus === "active-discovery-only";
  const cccReview = source.id === "SRC-101";
  const classification = investigation?.classification || "ungeklärt";
  const proof = investigation?.evidence || {
    url: source.url,
    evidence: "Nur der vorhandene Katalogeintrag wurde geprüft. Host/Institution, aktueller API-/Feed-Zugang, aktuelle Nutzungsbedingungen, 20–150-Minuten-Assets, direkte HTTPS-URLs/Codec, jüngste Veröffentlichung und konkrete Duplikate sind nicht unabhängig verifiziert. Kein Adaptertest vorhanden."
  };
  const record = {
    id: source.id,
    name: source.name,
    url: source.url,
    classification,
    actualExistence: discoveryOnly ? "Official NASA API search and asset manifest were live-tested; one long-form media asset was independently probed." : cccReview ? "Official public event search and per-event API live-tested; recent long-form direct MP4 independently checked." : active ? "Katalogeintrag und bestehende Integration; zuletzt in Projektprüfung 2026-11-01 als funktionierend dokumentiert; erneuter Live-Hostcheck hier nicht durchgeführt." : investigation ? "Institution/official documentation evidenced at reference URL; not every catalog landing page or asset was live-tested." : "ungeklärt: catalog URL only; no independent live check",
    apiFeedSearch: active ? source.discovery?.method || "Existing adapter" : investigation ? proof.evidence : "ungeklärt; no endpoint documented in this catalog entry",
    rightsAndLiveRedistribution: source.rights?.licenseStatus || "ungeklärt",
    langVideo20to150Min: discoveryOnly ? "one concrete 75m 2.677s asset verified; adapter cannot reliably obtain duration for every search hit and therefore never stages results" : cccReview ? "API duration provided per result; recent sample 71m 22.513s verified by ffprobe. In-app full-file review remains required." : active ? "adapter rejects missing/out-of-range duration; concrete candidate required" : "not verified",
    directHttpsBrowserCodec: discoveryOnly ? "one direct HTTPS video/mp4 item returned HTTP 200 and ffprobe reported H.264/AAC; not verified for every result; broadcast disabled" : cccReview ? "recent direct HTTPS MP4 returned HTTP 200 with byte ranges; ffprobe reported H.264/AAC. Codec and browser playback remain per-file checks." : active ? "only direct HTTPS file variants; per-file MIME/codec and <=5 Mbit/s selection; candidate-level check required" : "not verified",
    latestPublication: discoveryOnly ? "upload date unknown; NASA date_created is not treated as upload date; excluded by the default recent-upload filter" : cccReview ? "CCC API release_date is used as the public release/publication timestamp, distinct from event date; missing release dates are excluded from recent windows." : active ? "search can sort by source publication/upload date; meaning differs per provider; each result carries date kind" : "not verified",
    reliability: active ? "bounded local search limiter; source/asset reliability remains per-request and per-asset" : investigation ? "API documentation is evidence of a technical path only; operational reliability not load-tested" : "not checked",
    duplicates: active ? "provider/page ID and available SHA1 dedupe; cross-provider semantic duplicates are not guaranteed" : "not checked",
    adapterStatus: source.review?.adapterStatus || "inactive",
    evidenceUrl: proof.url,
    evidence: proof.evidence,
    lastReviewed: active ? source.review?.testedAt || "2026-11-01" : auditedAt,
    activationBlockers: discoveryOnly ? ["Reliable per-item duration and codec verification", "A genuine upload timestamp source", "Per-asset and embedded/third-party rights", "Complete content review"] : cccReview ? ["Per-item license must be found in the video/metadata or obtained from its event organizer", "Music, personality and other embedded rights must be checked per recording", "Complete full-length content and browser playback review", "Twitch and Kick permissions must be documented per item"] : active ? ["Rights cleared per exact asset and broadcast platform", "Complete content review", "Direct file/codec verified per exact asset"] : classification === "integrierbar" ? ["Adapter implementation and bounded integration test", "Per-asset rights check", "Duration, direct HTTPS and browser codec validation", "Publication date and deduplication test"] : ["Evidence source existence and current URL", "API/Feed/Search pathway", "Rights/terms for live redistribution", "20–150 minute candidate and direct browser stream", "recency/reliability/deduplication"]
  };
  source.review = { ...(source.review || {}), auditClassification: classification, auditReviewedAt: auditedAt, auditEvidenceUrl: proof.url };
  return record;
});

catalog.updatedAt = auditedAt;
catalog.auditSummary = { auditedAt, classificationCounts: Object.fromEntries(["aktiv verifiziert", "aktiv Discovery-only", "integrierbar", "ungeeignet", "ungeklärt"].map(status => [status, rows.filter(row => row.classification === status).length])), note: "Status bewertet den Belegstand für diese App. Discovery-only-Adapter liefern Suchtreffer, bleiben aber technisch für Kandidatenübernahme und Ausstrahlung gesperrt; CCC-Treffer dürfen nur in den manuellen Prüfworkflow. Jede einzelne Datei braucht Rechte- und Inhaltsprüfung." };
await fs.writeFile(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`);
await fs.writeFile(path.join(root, "data", "source-audit.json"), `${JSON.stringify({ auditedAt, references, summary: catalog.auditSummary, sources: rows }, null, 2)}\n`);

const markdown = [
  "# Quellen-Audit · Ego Placebo Bubble Breaker Night-TV",
  "",
  `Stand: ${auditedAt}. Geprüft wurden alle ${rows.length} Katalogzeilen. Der Status bewertet die Beleglage für diesen konkreten Discovery-/Broadcast-Prototyp. „Aktiv verifiziert“ belegt einen getesteten Adapter, keine Freigabe beliebiger Medien.`,
  "",
  `**Ergebnis:** ${Object.entries(catalog.auditSummary.classificationCounts).map(([key, value]) => `${value} ${key}`).join(" · ")}. 4 funktionale Suchadapter: Wikimedia Commons, Internet Archive und CCC liefern Treffer für den individuellen Prüfworkflow; NASA bleibt Discovery-only und gegen Übernahme/Ausstrahlung gesperrt. Bei CCC ist die Lizenz nicht im API-Datensatz enthalten und muss im konkreten Video oder beim Veranstalter nachgewiesen werden. Keine Quelle wurde pauschal zur Weiterverbreitung freigegeben.`,
  "",
  "Die Statusangaben trennen Existenz, API/Feed, Rechte, Laufzeit 20–150 Minuten, direkte HTTPS-/Browser-/Codec-Eignung, Veröffentlichungsdatum, Zuverlässigkeit und Duplikate. Für die 94 nicht separat dokumentierten Leads ist das vorhandene Katalog-URL-Feld der einzige Beleg; deshalb stehen alle nicht erhobenen Prüffelder ausdrücklich auf „nicht geprüft“ und der Status auf „ungeklärt“. Das ist keine Aussage, dass die Institution nicht existiert.",
  "",
  "## Offizielle Primärquellen, die hier geprüft wurden",
  "",
  `- [Internet Archive Advanced Search](https://archive.org/advancedsearch.php) — bestehender, begrenzter Adapter; Rechte bleiben assetbezogen.`,
  `- [Wikimedia Commons API](https://commons.wikimedia.org/w/api.php) — bestehender Adapter; Lizenz und Drittrechte bleiben assetbezogen.`,
  `- [NASA Image and Video Library API](https://images-api.nasa.gov/search) — Live-Suche und Asset-Manifest geprüft; ein 75m 2.677s HTTPS-MP4 mit H.264/AAC verifiziert. Kein belegter Upload-Zeitstempel oder quellweiter Rechtebeleg; Integration daher Discovery-only.`,
  `- [CCC media.ccc.de öffentliche API](https://api.media.ccc.de/public/events/search?q=climate&page=1) — echte Treffer, Laufzeit und release_date; ein aktuelles 71m 22.513s HTTPS-MP4 mit HTTP 200, Byte-Ranges und H.264 verifiziert. CCC verlangt die Lizenzprüfung im einzelnen Video oder beim Veranstalter; Adapter erlaubt daher nur die individuelle Prüfung, keine automatische Freigabe. [CCC-Lizenzhinweise](https://media.ccc.de/about.html)`,
  `- [Library of Congress API](https://www.loc.gov/apis/json-and-yaml/) — Video-Metadaten/Streaming-Services dokumentiert, öffentlich, rate-limited; kein Rechtebeleg.`,
  `- [Smithsonian Open Access FAQ](https://www.si.edu/openaccess/faq) — Video/Audio nicht generell im Open-Access-Programm.`,
  `- [Europeana API](https://pro.europeana.eu/page/get-api) — API-Zugang dokumentiert; Schlüssel und objektbezogene Rechte nötig.`,
  "",
  "## Einzelprüfung aller Katalogeinträge",
  "",
  "| ID | Quelle | Status | Existenz/API und Beleg | Rechte / Laufzeit / URL / Datum / Verlässlichkeit / Duplikate | Adapter |",
  "|---|---|---|---|---|---|"
];
for (const row of rows) {
  const source = catalog.sources.find(item => item.id === row.id);
  const evidence = `${row.evidence} [Beleg](${row.evidenceUrl})`;
  const checks = `Rechte: ${row.rightsAndLiveRedistribution}; 20–150 Min: ${row.langVideo20to150Min}; HTTPS/Codec: ${row.directHttpsBrowserCodec}; Datum: ${row.latestPublication}; Zuverlässigkeit: ${row.reliability}; Duplikate: ${row.duplicates}`;
  markdown.push(`| ${row.id} | ${source.name.replaceAll("|", "\\|")} | **${row.classification}** | ${evidence.replaceAll("|", "\\|")} | ${checks.replaceAll("|", "\\|")} | ${row.adapterStatus} |`);
}
markdown.push("", "## Nächste Freigabeschritte", "", "Ein Discovery-only-Adapter wird erst nach dokumentiertem API-/Terms-Review, begrenztem erfolgreichen Integrationstest und verlässlichen Daten für Laufzeit, HTTPS, Codec, Upload-Datum und Duplikate zur Kandidatenquelle hochgestuft. Ein grünes technisches Ergebnis ersetzt keine schriftliche oder lizenzbasierte Rechteklärung für genau das Video und die jeweilige Live-Plattform.", "");
await fs.writeFile(path.join(root, "data", "source-audit.md"), markdown.join("\n"));
