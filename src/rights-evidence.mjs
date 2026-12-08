function parseHttps(value) {
  try {
    const url = new URL(String(value || ""));
    if (url.protocol === "http:" && url.hostname === "creativecommons.org") url.protocol = "https:";
    return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
  } catch { return ""; }
}

function hasClearMachineReadableLicense(item) {
  const urlValue = String(item?.licenseUrl || item?.licenseEvidenceUrl || item?.rightsEvidenceUrl || "").toLowerCase();
  const label = String(item?.licenseName || "").toLowerCase();
  if (/by-nc|noncommercial|non-commercial/.test(`${urlValue} ${label}`)) return false;
  const knownUrl = /creativecommons\.org\/(?:licenses\/(?:by|by-sa|by-nd)\/(?:3\.0|4\.0)|licenses\/publicdomain|publicdomain\/(?:zero|mark)\/1\.0)/.test(urlValue);
  const knownLabel = /\bcc0\s*1\.0\b|\bcc by(?:-sa|-nd)?\s*(?:3\.0|4\.0)\b|public domain(?: mark 1\.0| \(internet archive declaration\))?/i.test(label);
  return knownUrl || knownLabel;
}

// A source-provided rights URL can remove duplicate typing, but never replaces
// the separate content, embedded-rights, platform and human review attestations.
export function getAutoRightsEvidence(item) {
  if (item?.rightsSignalEligible === false || (item?.rightsSignalEligible !== true && !hasClearMachineReadableLicense(item))) return "";
  const sourcePage = [item.originalPageUrl, item.archivePageUrl, item.commonsPageUrl].find(Boolean) || "";
  for (const candidate of [item.rightsEvidenceUrl, item.licenseEvidenceUrl, item.licenseUrl, item.rightsEvidence]) {
    const url = parseHttps(candidate);
    if (!url) continue;
    let source = "";
    try { source = new URL(sourcePage).href; } catch {}
    if (url !== source) return url;
  }
  return "";
}
