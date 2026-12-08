const RULES = [
  ["sexuality-nudity", "Sexuelle Inhalte oder Nacktheit", [
    "porn", "pornography", "xxx", "nsfw", "nude", "nudity", "topless", "erotic", "sexual content", "sexuality", "sexually explicit", "sexuelle inhalte", "sexualitat", "sexuelle", "nacktheit", "nackt", "pornografie", "erotik", "desnudo", "desnudez", "pornografia", "nudite", "pornographique", "nudismo", "nudo", "contenu sexuel", "sessuale", "nudita", "色情", "裸體", "裸露", "ポルノ", "ヌード", "裸", "порно", "обнажен", "нагота", "إباحي", "عري"
  ]],
  ["violence-injury", "Explizite Gewalt, Blut oder Verletzungen", [
    "gore", "graphic violence", "violent", "blood", "bloody", "wound", "injury", "mutilation", "beheading", "shooting", "war crime", "gewalt", "blutig", "blut", "verletzung", "verletzungen", "verstummel", "enthaupt", "hinrichtung", "kriegsverbrechen", "violencia", "sangre", "herida", "heridas", "blessure", "sanglant", "violenza", "sangue", "ferita", "暴力", "血腥", "流血", "受傷", "暴力", "流血", "残虐", "насилие", "кровь", "ранение", "وحشية", "دموي", "إصابة"
  ]],
  ["shock", "Schockierendes oder verstörendes Material", [
    "shocking", "disturbing", "graphic", "horrific", "corpse", "dead body", "shock video", "snuff", "schockierend", "verstörend", "verstörend", "leiche", "toter körper", "schockvideo", "impactante", "perturbador", "cadaver", "choquant", "dérangeant", "cadavre", "scioccante", "disturbante", "cadavere", "衝撃", "ショッキング", "遺体", "血生臭", "шокирующий", "труп", "صادم", "جثة"
  ]],
  ["hate-extremism", "Hass- oder Extremismuspropaganda", [
    "hate speech", "hate propaganda", "white supremacy", "neo-nazi", "neo nazi", "nazi propaganda", "terrorist propaganda", "extremist propaganda", "jihadist propaganda", "hasspropaganda", "volksverhetzung", "rechtsextrem", "neonazi", "nazi propaganda", "terrorpropaganda", "extremistische propaganda", "propaganda de odio", "supremacia blanca", "propagande haineuse", "suprémaciste", "propaganda d'odio", "supremazia bianca", "ヘイトスピーチ", "憎悪", "ネオナチ", "過激派プロパガンダ", "экстремистская пропаганда", "нацистская пропаганда", "разжигание ненависти", "دعاية متطرفة", "خطاب كراهية"
  ]]
];

function fold(value) {
  return String(value ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase();
}

function containsTerm(text, term) {
  const haystack = fold(text);
  const needle = fold(term);
  if (/^[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af\u0600-\u06ff]+$/u.test(needle)) return haystack.includes(needle);
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}[\\p{L}\\p{N}]*`, "u").test(haystack);
}

export function assessSafeStreamMetadata(input = {}) {
  const fields = [
    ["Titel", input.title], ["Beschreibung", input.description], ["Commons-Kategorien", input.categories],
    ["Inhaltskennzeichnungen", input.contentLabels]
  ].map(([name, value]) => [name, Array.isArray(value) ? value.join(" · ") : String(value ?? "").trim()]).filter(([, value]) => value);
  const matches = [];
  for (const [key, label, terms] of RULES) {
    for (const term of terms) {
      const field = fields.find(([, value]) => containsTerm(value, term));
      if (field) { matches.push({ category: key, term, field: field[0], explanation: `${label}: „${term}“ in ${field[0]}.` }); break; }
    }
  }
  if (matches.length) return { state: "exclude", label: "ausschließen", reasons: matches.map(match => match.explanation), checkedFields: fields.map(([name]) => name), metadataSources: fields.length };

  // A single title is too little context to call metadata unremarkable.
  const substantiveFields = fields.filter(([name]) => name === "Beschreibung" || name === "Commons-Kategorien" || name === "Inhaltskennzeichnungen");
  const enoughContext = substantiveFields.length >= 2 || (substantiveFields.length >= 1 && fields.length >= 3);
  return enoughContext
    ? { state: "unremarkable", label: "unauffällig nach Metadaten", reasons: ["In den vorhandenen Textmetadaten wurde kein Begriff aus der lokalen Risikoliste gefunden. Das bewertet keine Szenen im Video."], checkedFields: fields.map(([name]) => name), metadataSources: fields.length }
    : { state: "review", label: "Prüfung erforderlich", reasons: [fields.length ? "Zu wenige aussagekräftige Metadaten für eine verlässliche Vorprüfung." : "Keine aussagekräftigen Inhaltsmetadaten vorhanden."], checkedFields: fields.map(([name]) => name), metadataSources: fields.length };
}

export const safeStreamFilterRules = Object.freeze(RULES.map(([key, label]) => ({ key, label })));
