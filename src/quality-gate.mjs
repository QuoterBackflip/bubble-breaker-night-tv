import { isNonCommercialLicense } from "./license-policy.mjs";
import { canPlay } from "./stream-logic.mjs";

const UNRESOLVED_LANG = /^(|nicht angegeben|unbekannt|unknown|n\/a|unspecified|none|-)$/i;
const UNRESOLVED_LICENSE = /^(|nicht angegeben|unbekannt|unknown|keine maschinenlesbare freigabe|lizenz unbekannt|lizenz im video oder beim veranstalter einzeln pr[uü]fen|nasa-herkunft ist keine rechtefreigabe; rechte pro asset pr[uü]fen)$/i;

const TIMELESS_FOUNDATION_RE = /\b(krypto|cryptograph\w*|kryptograf\w*|mathe\w*|privacy|datenschutz|geschichte|history|philosoph\w*|gesellschaft|society|ethics|ethik|netzpolitik|hardware|architektur|architecture|elektronik|electronics|physik|physics|biolog\w*|retrocomputing|amateurfunk|amateur\s+radio|algorithm\w*|theor(?:y|ie)|grundlagen|fundamentals|open\s+source|free\s+software|culture|kultur|astronomy|astronomie|space|science|wissenschaft|musik|music|art|kunst)\b/i;
const TIME_SENSITIVE_TECH_RE = /\b(version\s+\d+|v\d+\.\d+|kernel\s+\d|firefox\s+\d|chrome\s+\d|chromium|android\s+\d|ios\s+\d|windows\s+(?:xp|7|8|10|11)|ubuntu\s+\d|debian\s+\d|docker|kubernetes|cve-\d{4}|0-?day|exploit|vulnerability|jahresr[uü]ckblick|annual\s+review|state\s+of\s+the|release\s+notes|update\s+20\d{2}|framework|react|angular|webpack|node\.js|browser\s+engine|security\s+update)\b/i;

function normalizeLanguageLabel(raw) {
  const value = String(raw || "").trim();
  if (UNRESOLVED_LANG.test(value)) return "";
  const lower = value.toLowerCase();
  if (lower === "de" || lower === "deu" || lower === "ger" || lower === "german" || lower === "deutsch") return "Deutsch";
  if (lower === "en" || lower === "eng" || lower === "english" || lower === "englisch") return "Englisch";
  if (lower === "fr" || lower === "fra" || lower === "fre" || lower === "french") return "Französisch";
  if (lower === "es" || lower === "spa" || lower === "spanish") return "Spanisch";
  if (lower === "ja" || lower === "jpn" || lower === "japanese") return "Japanisch";
  if (lower === "zh" || lower === "zho" || lower === "chi" || lower === "chinese") return "Chinesisch";
  if (lower === "ko" || lower === "kor" || lower === "korean") return "Koreanisch";
  return value;
}

function extractReleaseYear(record = {}) {
  for (const candidate of [record.publishedAt, record.releaseDate, record.archivePublishedAt, record.workDate]) {
    const text = String(candidate || "").trim();
    if (!text) continue;
    const yearMatch = text.match(/\b(19\d{2}|20\d{2})\b/);
    if (yearMatch) return Number(yearMatch[1]);
    const ts = Date.parse(text);
    if (Number.isFinite(ts)) return new Date(ts).getUTCFullYear();
  }
  return null;
}

export function assessCccTimeliness(record = {}, referenceYear = new Date().getUTCFullYear()) {
  const isCcc = record?.provider === "ccc-media" || Boolean(record?.cccGuid) || String(record?.source || "").toLowerCase().includes("ccc");
  if (!isCcc) return null;

  const releaseYear = extractReleaseYear(record);
  const ageYears = releaseYear && releaseYear <= referenceYear ? referenceYear - releaseYear : null;
  let ageBucket = "unknown";
  let ageLabel = "Veröffentlichungsjahr unbekannt";
  if (ageYears !== null) {
    if (ageYears <= 2) {
      ageBucket = "recent";
      ageLabel = `Aktuell (${releaseYear} · vor ${ageYears} ${ageYears === 1 ? "Jahr" : "Jahren"})`;
    } else if (ageYears <= 5) {
      ageBucket = "mid";
      ageLabel = `Mittleres Alter (${releaseYear} · vor ${ageYears} Jahren)`;
    } else {
      ageBucket = "historic";
      ageLabel = `Älterer Beitrag (${releaseYear} · vor ${ageYears} Jahren)`;
    }
  }

  const text = [
    record.title,
    record.description,
    ...(Array.isArray(record.categories) ? record.categories : [])
  ].filter(Boolean).join(" ");

  const hasTimeSensitive = TIME_SENSITIVE_TECH_RE.test(text);
  const hasTimeless = TIMELESS_FOUNDATION_RE.test(text);

  let topicNature = "general";
  let topicLabel = "Allgemeines Vortragsthema";
  if (hasTimeSensitive && (!hasTimeless || /\b(version\s+\d+|v\d+\.\d+|cve-\d{4}|windows\s+(?:xp|7|8|10|11)|jahresr[uü]ckblick)\b/i.test(text))) {
    topicNature = "time-sensitive-tech";
    topicLabel = ageBucket === "historic"
      ? "Zeitgebundenes Software-/Technikthema (historischer Stand)"
      : "Zeitabhängiges Software-/Technikthema";
  } else if (hasTimeless) {
    topicNature = "timeless-foundation";
    topicLabel = "Zeitlose Grundlagen / gesellschaftlich relevant";
  }

  const languageLabel = normalizeLanguageLabel(record.language || record.descriptionLanguage) || "Sprache unbekannt";
  const durationSeconds = Number(record.durationSeconds ?? record.browserTechnicalMetadata?.durationSeconds ?? record.technicalMetadata?.durationSeconds);
  const durationMinutes = Number.isFinite(durationSeconds) && durationSeconds > 0 ? Math.round(durationSeconds / 60) : null;

  return {
    isCcc: true,
    releaseYear,
    ageYears,
    ageBucket,
    ageLabel,
    topicNature,
    topicLabel,
    languageLabel,
    durationMinutes,
    isHistoricSoftwareWarning: ageBucket === "historic" && topicNature === "time-sensitive-tech",
    neverAutoDiscard: true,
    badgeText: [
      releaseYear ? String(releaseYear) : "Jahr ?",
      topicNature === "timeless-foundation" ? "Zeitlose Grundlagen" : topicNature === "time-sensitive-tech" ? (ageBucket === "historic" ? "Historischer Tech-Stand" : "Zeitgebundenes Tech-Thema") : "CCC-Vortrag",
      languageLabel
    ].join(" · "),
    summary: `${ageLabel} · ${topicLabel} · Sprache: ${languageLabel}${durationMinutes ? ` · ca. ${durationMinutes} Min.` : ""}`
  };
}

export function evaluateVideoQuality(record = {}) {
  const duration = Number(record?.durationSeconds ?? record?.browserTechnicalMetadata?.durationSeconds ?? record?.technicalMetadata?.durationSeconds);
  const hasLocalFile = Boolean(record?.hasLocalFile || (typeof record?.file === "string" && record.file.trim()));
  const mediaUrl = String(record?.directMediaUrl || record?.fileUrl || record?.selectedDirectSourceUrl || "").trim();
  const hasHttpsMedia = /^https:\/\//i.test(mediaUrl);
  const discoveryOnly = record?.discoveryOnly === true || (record?.provider === "nasa" && !hasHttpsMedia);

  const reachableOk = Boolean((hasLocalFile || hasHttpsMedia) && !discoveryOnly && record?.reachabilityCheck?.reachable !== false);
  const playbackFailed = Boolean(record?.playbackErrorAt) || (record?.status === "blocked" && String(record?.blockedReason || "").includes("konnte die Datei nicht wiedergeben"));
  const excludedSafety = record?.contentSafety?.state === "exclude";
  const nonCommercial = isNonCommercialLicense(record);

  const playableTechnicalOk = Boolean(
    reachableOk &&
    !playbackFailed &&
    !excludedSafety &&
    (record?.technicallyEligible !== false || hasLocalFile || canPlay(record))
  );

  const titleText = String(record?.title || "").trim();
  const descriptionText = String(record?.description || "").trim();
  const titleAndDescriptionOk = titleText.length >= 3 && descriptionText.length >= 12;

  const durationKnownOk = Number.isFinite(duration) && duration > 0;
  const inStandardRange = durationKnownOk && ((duration >= 20 * 60 && duration <= 150 * 60) || record?.shortDurationException === true);

  const publishedRaw = String(record?.publishedAt || record?.archivePublishedAt || record?.workDate || "").trim();
  const publishedDateKnownOk = Boolean(publishedRaw && (Number.isFinite(Date.parse(publishedRaw)) || /\b(19\d{2}|20\d{2})\b/.test(publishedRaw)));

  const languageLabel = normalizeLanguageLabel(record?.language || record?.descriptionLanguage);
  const languageRecognizableOk = Boolean(languageLabel);

  const licenseUrl = String(record?.rightsEvidenceUrl || record?.licenseEvidenceUrl || record?.licenseUrl || "").trim();
  const licenseName = String(record?.licenseName || "").trim();
  const licenseId = String(record?.licenseId || "").trim();
  const hasVerifiedRightsText = Boolean(licenseName && !UNRESOLVED_LICENSE.test(licenseName)) || Boolean(licenseId && !UNRESOLVED_LICENSE.test(licenseId));
  const rightsTraceableOk = Boolean(
    !nonCommercial &&
    (record?.rightsSignalEligible === true || /^https:\/\//i.test(licenseUrl) || record?.rightsReview?.userRightsAttested === true) &&
    (hasVerifiedRightsText || /^https:\/\//i.test(licenseUrl) || record?.rightsReview?.userRightsAttested === true)
  );

  const categories = Array.isArray(record?.categories) ? record.categories.filter(Boolean) : [];
  const thematicInterestOk = Boolean(
    !excludedSafety &&
    (categories.length > 0 || (record?.videoType && record.videoType !== "unknown") || descriptionText.length >= 25 || Boolean(record?.discoveryTopic))
  );

  const criteria = [
    { key: "reachable", label: "Video erreichbar", ok: reachableOk, detail: reachableOk ? "HTTPS-Quelle oder lokale Datei vorhanden" : discoveryOnly ? "Nur Discovery-Hinweis ohne direkten Videostream" : "Keine erreichbare Video-URL" },
    { key: "playableTechnical", label: "Wiedergabe technisch prüfbar", ok: playableTechnicalOk, detail: playbackFailed ? "Wiedergabe bereits einmal fehlgeschlagen" : excludedSafety ? "Durch Metadaten-Risikofilter ausgeschlossen" : playableTechnicalOk ? "Unterstütztes Browser-Videoformat" : "Technisches Videoformat ungeprüft oder nicht abspielbar" },
    { key: "titleAndDescription", label: "Titel & Beschreibung vorhanden", ok: titleAndDescriptionOk, detail: titleAndDescriptionOk ? "Titel und Beschreibung vollständig" : "Beschreibung fehlt oder zu kurz" },
    { key: "durationKnown", label: "Videolänge bekannt", ok: durationKnownOk, detail: durationKnownOk ? `${Math.round(duration / 60)} Min.${inStandardRange ? " (im Zielbereich)" : " (Kurz-/Überlänge)"}` : "Laufzeit unbekannt" },
    { key: "publishedDateKnown", label: "Veröffentlichungsdatum bekannt", ok: publishedDateKnownOk, detail: publishedDateKnownOk ? publishedRaw.slice(0, 10) : "Kein Datum in den Metadaten" },
    { key: "languageRecognizable", label: "Sprache erkennbar", ok: languageRecognizableOk, detail: languageRecognizableOk ? languageLabel : "Keine Sprachangabe" },
    { key: "rightsTraceable", label: "Nutzungsrechte nachvollziehbar", ok: rightsTraceableOk, detail: nonCommercial ? "Nichtkommerzielle Lizenz (NC) ausgeschlossen" : rightsTraceableOk ? (licenseName || licenseId || "Beleg/Lizenzhinweis vorhanden") : "Lizenzangabe fehlt oder muss manuell geprüft werden" },
    { key: "thematicInterest", label: "Thematisch einordbar & interessant", ok: thematicInterestOk, detail: thematicInterestOk ? "Thema, Kategorien oder Inhalt dokumentiert" : "Kaum thematische Metadaten" }
  ];

  const score = criteria.filter(entry => entry.ok).length;
  const missingItems = criteria.filter(entry => !entry.ok).map(entry => entry.label);

  let level = "yellow";
  if (nonCommercial || excludedSafety || !reachableOk || !playableTechnicalOk || playbackFailed || record?.discoveryDisposition === "rejected") {
    level = "red";
  } else if (score === 8 && inStandardRange) {
    level = "green";
  }

  const labelMap = {
    green: "Grün · Technisch & inhaltlich vollständig",
    yellow: "Gelb · Interessant, Angaben teilweise offen",
    red: "Rot · Nicht abspielbar oder unklar"
  };
  const shortMap = {
    green: "Qualität Grün",
    yellow: "Qualität Gelb",
    red: "Qualität Rot"
  };

  const cccTimeliness = assessCccTimeliness(record);
  const legallyCleared = Boolean(canPlay(record));

  return {
    level,
    label: labelMap[level],
    shortLabel: shortMap[level],
    score,
    maxScore: criteria.length,
    criteria,
    missingItems,
    inStandardRange,
    legallyCleared,
    cccTimeliness,
    legalSeparationNote: "Qualitätsampel bewertet nur Technik & Metadaten und ersetzt niemals die rechtliche Freigabe.",
    summary: level === "green"
      ? "Alle 8 Qualitätskriterien erfüllt (Rechtefreigabe bleibt separater Prüfschritt)."
      : level === "yellow"
        ? `Fehlende/unsichere Angaben: ${missingItems.join(", ") || "Laufzeit außerhalb Standardbereich"}.`
        : `Ausgeschlossen oder technisch ungeeignet: ${missingItems.join(", ") || "Sperr- oder Fehlermerkmal"}.`
  };
}
