export function isNonCommercialLicense(value = {}) {
  const evidence = [value.licenseName, value.licenseUrl, value.licenseId].filter(Boolean).join(" ").toLowerCase();
  return /creativecommons\.org\/licenses\/by-nc(?:[-/]|$)/i.test(evidence) ||
    /\bnon[\s-]?commercial\b/i.test(evidence) ||
    /\bcc[\s_-]*by[\s_-]*nc(?:\b|[\s_-])/i.test(evidence) ||
    /\bpeertube\s*:\s*[456]\b/i.test(evidence);
}

export function isNoDerivativesLicense(value = {}) {
  const evidence = [value.licenseName, value.licenseUrl, value.licenseId].filter(Boolean).join(" ").toLowerCase();
  return /creativecommons\.org\/licenses\/by-(?:nc-)?nd(?:[-/]|$)/i.test(evidence) ||
    /\bno[\s-]?derivatives\b/i.test(evidence) ||
    /\bcc[\s_-]*by(?:[\s_-]*nc)?[\s_-]*nd(?:\b|[\s_-])/i.test(evidence);
}
