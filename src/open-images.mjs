import { isNonCommercialLicense } from "./license-policy.mjs";
import { isSafePublicHttpsVideoUrl } from "./url-safety.mjs";

const ALLOWED_OPEN_IMAGES_HOSTS = ["openbeelden.nl", "www.openbeelden.nl", "download.openbeelden.nl"];

export const openImagesAdapterStatus = Object.freeze({
  id: "open-images",
  name: "Open Images (Open Beelden)",
  enabled: false,
  adapterStatus: "prepared-disabled",
  endpoint: "https://www.openbeelden.nl/feeds/oai/",
  reason: "Vorbereiteter Adapter, standardmäßig deaktiviert (OAI-PMH-API zuletzt nicht zuverlässig erreichbar)."
});

export function isSafeOpenImagesMediaUrl(value) {
  return isSafePublicHttpsVideoUrl(value, {
    allowedHosts: ALLOWED_OPEN_IMAGES_HOSTS,
    requireVideoExtension: true
  });
}

export async function searchOpenImages(query, fetchImpl = fetch, options = {}) {
  if (options.allowPreparedPreview !== true) {
    throw new Error(openImagesAdapterStatus.reason);
  }
  const term = String(query || "").trim().slice(0, 120);
  if (!term) throw new Error("Gib einen Suchbegriff ein.");
  const response = await fetchImpl(`${openImagesAdapterStatus.endpoint}?verb=ListRecords&metadataPrefix=oai_dc`, {
    headers: { Accept: "application/xml, application/json" },
    signal: AbortSignal.timeout(15_000)
  });
  if (!response.ok) throw new Error(`Open Images antwortete mit HTTP ${response.status}.`);
  const payload = await response.json();
  const items = Array.isArray(payload?.records) ? payload.records : [];
  return items
    .filter(item => !isNonCommercialLicense({ licenseUrl: item?.licenseUrl, licenseName: item?.licenseName }))
    .filter(item => isSafeOpenImagesMediaUrl(item?.directMediaUrl));
}
