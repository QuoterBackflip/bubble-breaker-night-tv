export const VIDEO_TYPES = [
  { id: "documentary", label: "Dokumentation" },
  { id: "film", label: "Film" },
  { id: "music-video", label: "Musikvideo" },
  { id: "reportage", label: "Reportage" },
  { id: "lecture", label: "Vortrag" },
  { id: "animation", label: "Animation" },
  { id: "live-recording", label: "Live-Mitschnitt" },
  { id: "other", label: "Sonstiges" },
  { id: "unknown", label: "Unbekannt" }
];

// Automatically classify only when source metadata contains a strong, explicit
// category label. Titles and free-text keywords alone are deliberately ignored.
const explicitCategory = new Map([
  ["documentary", "documentary"], ["documentaries", "documentary"], ["documentary films", "documentary"],
  ["fiction film", "film"], ["feature films", "film"], ["short films", "film"],
  ["music videos", "music-video"], ["music video", "music-video"],
  ["newsreels", "reportage"], ["reportage", "reportage"], ["interviews", "reportage"],
  ["lectures", "lecture"], ["lecture recordings", "lecture"],
  ["animated films", "animation"], ["animation films", "animation"],
  ["concert recordings", "live-recording"], ["live recordings", "live-recording"],
  ["other videos", "other"], ["miscellaneous videos", "other"], ["miscellaneous films", "other"]
]);

export function classifyVideoType(categories = []) {
  const matches = new Set();
  for (const raw of Array.isArray(categories) ? categories : []) {
    const key = String(raw).trim().toLocaleLowerCase("en").replace(/[_-]+/g, " ").replace(/\s+/g, " ");
    const type = explicitCategory.get(key);
    if (type) matches.add(type);
  }
  return matches.size === 1 ? [...matches][0] : "unknown";
}

export function videoTypeLabel(type) {
  return VIDEO_TYPES.find(entry => entry.id === type)?.label || "Unbekannt";
}
