export function toWebVtt(input, format = "") {
  const source = String(input || "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (!source) throw new Error("Untertiteldatei ist leer.");
  if (String(format).toLowerCase() === ".vtt" || /^WEBVTT(?:\s|$)/i.test(source)) {
    if (!/^WEBVTT(?:\s|$)/i.test(source)) throw new Error("Ungültige WebVTT-Datei.");
    return `${source.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")}\n`;
  }
  const blocks = source.split(/\n{2,}/).map(block => {
    const lines = block.split("\n");
    const timingIndex = lines.findIndex(line => line.includes("-->"));
    if (timingIndex < 0) return "";
    const timing = lines[timingIndex].replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
    if (!/^\d{2}:\d{2}:\d{2}\.\d{3}\s+-->\s+\d{2}:\d{2}:\d{2}\.\d{3}(?:\s+.*)?$/.test(timing)) return "";
    const text = lines.slice(timingIndex + 1).join("\n").replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "");
    return `${timing}\n${text}`;
  }).filter(Boolean);
  if (!blocks.length) throw new Error("Keine gültigen Untertitelzeilen gefunden.");
  return `WEBVTT\n\n${blocks.join("\n\n")}\n`;
}
